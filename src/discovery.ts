export type LanDevice = {
  deviceId: string;
  deviceName: string;
  baseUrl: string;
  port: number;
  ips: string[];
  activeShares: number;
  lastSeen: number;
};

const DEVICES_KEY = "kodkopru.devices";
const MANUAL_KEY = "sunshare.manualHosts";
const PORT = 8787;

function saveDevices(devices: LanDevice[]): void {
  localStorage.setItem(DEVICES_KEY, JSON.stringify(devices));
}

export function loadCachedDevices(): LanDevice[] {
  try {
    const raw = localStorage.getItem(DEVICES_KEY);
    if (!raw) return [];
    return JSON.parse(raw) as LanDevice[];
  } catch {
    return [];
  }
}

export function loadManualHosts(): string[] {
  try {
    const raw = localStorage.getItem(MANUAL_KEY);
    if (!raw) return [];
    return JSON.parse(raw) as string[];
  } catch {
    return [];
  }
}

export function rememberManualHost(baseUrl: string): void {
  const clean = baseUrl.trim().replace(/\/$/, "");
  if (!clean) return;
  const list = loadManualHosts().filter((u) => u !== clean);
  list.unshift(clean);
  localStorage.setItem(MANUAL_KEY, JSON.stringify(list.slice(0, 12)));
}

export async function probeDevice(
  baseUrl: string,
  timeoutMs = 700,
): Promise<LanDevice | null> {
  const ctrl = new AbortController();
  const t = window.setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`${baseUrl.replace(/\/$/, "")}/api/info`, {
      signal: ctrl.signal,
    });
    if (!res.ok) return null;
    const info = (await res.json()) as {
      deviceId?: string;
      deviceName?: string;
      name?: string;
      port?: number;
      ips?: string[];
      urls?: string[];
      activeShares?: number;
    };
    const preferred =
      (info.urls || []).find((u) => !/127\.0\.0\.1|localhost/i.test(u)) ||
      baseUrl.replace(/\/$/, "");
    return {
      deviceId: info.deviceId || preferred,
      deviceName: info.deviceName || info.name || "Cihaz",
      baseUrl: preferred,
      port: info.port || PORT,
      ips: info.ips || [],
      activeShares: info.activeShares || 0,
      lastSeen: Date.now(),
    };
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}

export async function guessLocalIpv4(): Promise<string[]> {
  const ips = new Set<string>();
  try {
    const pc = new RTCPeerConnection({ iceServers: [] });
    pc.createDataChannel("sunshare");
    await new Promise<void>((resolve) => {
      pc.onicecandidate = (ev) => {
        if (!ev.candidate) {
          resolve();
          return;
        }
        const m = /([0-9]{1,3}(?:\.[0-9]{1,3}){3})/.exec(
          ev.candidate.candidate,
        );
        if (m?.[1] && !m[1].startsWith("127.")) ips.add(m[1]);
      };
      void pc.createOffer().then((offer) => pc.setLocalDescription(offer));
      window.setTimeout(() => resolve(), 700);
    });
    pc.close();
  } catch {
    /* ignore */
  }
  return [...ips];
}

function hostsForPrefix(prefix: string, octets: number[]): string[] {
  return octets.map((i) => `http://${prefix}.${i}:${PORT}`);
}

async function scanTargets(
  targets: string[],
  timeoutMs: number,
  concurrency: number,
  found: Map<string, LanDevice>,
  onProgress?: (done: number, total: number, found: number) => void,
  doneOffset = 0,
  totalAll = 0,
): Promise<number> {
  let idx = 0;
  let done = 0;
  async function worker(): Promise<void> {
    while (idx < targets.length) {
      const my = idx++;
      const base = targets[my]!;
      const d = await probeDevice(base, timeoutMs);
      if (d) found.set(d.deviceId, d);
      done += 1;
      onProgress?.(doneOffset + done, totalAll || targets.length, found.size);
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(concurrency, targets.length || 1) }, () =>
      worker(),
    ),
  );
  return done;
}

/**
 * Fast then full LAN discovery for Sun-Share hosts on :8787.
 */
export async function discoverDevices(
  onProgress?: (done: number, total: number, found: number) => void,
): Promise<LanDevice[]> {
  const found = new Map<string, LanDevice>();

  const seeds = [
    `http://127.0.0.1:${PORT}`,
    `http://localhost:${PORT}`,
    ...loadManualHosts(),
    ...loadCachedDevices().map((d) => d.baseUrl),
  ];
  for (const url of [...new Set(seeds)]) {
    const d = await probeDevice(url, 600);
    if (d) {
      found.set(d.deviceId, d);
      // Also register alternate IPs from info
      for (const ip of d.ips) {
        const alt = await probeDevice(`http://${ip}:${PORT}`, 400);
        if (alt) found.set(alt.deviceId, alt);
      }
    }
  }
  onProgress?.(1, 10, found.size);

  const localIps = await guessLocalIpv4();
  const ranges = localIps.length
    ? localIps
    : ["192.168.1.1", "192.168.0.1", "192.168.1.100", "10.0.0.1"];

  const prefixes = new Set<string>();
  for (const ip of ranges) {
    const parts = ip.split(".");
    if (parts.length === 4) prefixes.add(`${parts[0]}.${parts[1]}.${parts[2]}`);
  }

  // Pass 1: common gateway/phone/DHCP range
  const fastOctets = [
    ...Array.from({ length: 40 }, (_, i) => i + 1),
    50, 60, 70, 80, 90, 100, 101, 102, 110, 120, 150, 200, 254,
  ];
  const fastTargets: string[] = [];
  for (const prefix of prefixes) {
    fastTargets.push(...hostsForPrefix(prefix, [...new Set(fastOctets)]));
  }

  const fullTargets: string[] = [];
  for (const prefix of prefixes) {
    for (let i = 1; i <= 254; i++) {
      fullTargets.push(`http://${prefix}.${i}:${PORT}`);
    }
  }

  const totalAll = fastTargets.length + fullTargets.length;
  await scanTargets(fastTargets, 280, 48, found, onProgress, 0, totalAll);

  // Pass 2: remainder
  const remaining = fullTargets.filter((t) => !fastTargets.includes(t));
  await scanTargets(
    remaining,
    220,
    64,
    found,
    onProgress,
    fastTargets.length,
    totalAll,
  );

  const devices = [...found.values()].sort((a, b) =>
    a.deviceName.localeCompare(b.deviceName, "tr"),
  );
  saveDevices(devices);
  return devices;
}
