import { getApiBase } from "./apiBase";
import { describeFetchFail } from "./netError";
import {
  SHARE_PORT,
  dhcpFastOctets,
  isLanClientLocation,
  probeTimeouts,
  seedProbeUrls,
} from "./scanPlan";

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
const PORT = SHARE_PORT;

export function saveDevices(devices: LanDevice[]): void {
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

function timeouts() {
  return probeTimeouts(isLanClientLocation(window.location.port));
}

export async function probeDeviceResult(
  baseUrl: string,
  timeoutMs = 700,
): Promise<{ device: LanDevice | null; error: string | null }> {
  const url = `${baseUrl.replace(/\/$/, "")}/api/info`;
  const ctrl = new AbortController();
  const t = window.setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) {
      return { device: null, error: describeFetchFail(baseUrl, null, res.status) };
    }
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
      device: {
        deviceId: info.deviceId || preferred,
        deviceName: info.deviceName || info.name || "Cihaz",
        baseUrl: preferred,
        port: info.port || PORT,
        ips: info.ips || [],
        activeShares: info.activeShares || 0,
        lastSeen: Date.now(),
      },
      error: null,
    };
  } catch (err) {
    return { device: null, error: describeFetchFail(baseUrl, err) };
  } finally {
    clearTimeout(t);
  }
}

export async function probeDevice(
  baseUrl: string,
  timeoutMs = 700,
): Promise<LanDevice | null> {
  const { device } = await probeDeviceResult(baseUrl, timeoutMs);
  return device;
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
      window.setTimeout(() => resolve(), 900);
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
      if (found.size && [...found.values()].some((d) => d.baseUrl === base)) {
        done += 1;
        onProgress?.(doneOffset + done, totalAll || targets.length, found.size);
        continue;
      }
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

export function knownSeedUrls(): string[] {
  return seedProbeUrls({
    apiBase: getApiBase(),
    manual: loadManualHosts(),
    cached: loadCachedDevices().map((d) => d.baseUrl),
  });
}

/** Probe saved PC / cache / localhost only — fast path for phone. */
export async function probeKnownHosts(): Promise<LanDevice[]> {
  const found = new Map<string, LanDevice>();
  const t = timeouts().seed;
  for (const url of knownSeedUrls()) {
    const d = await probeDevice(url, t);
    if (d) found.set(d.deviceId, d);
  }
  return [...found.values()];
}

/**
 * Fast then full LAN discovery for Sun-Share hosts on :8787.
 */
export async function discoverDevices(
  onProgress?: (done: number, total: number, found: number) => void,
): Promise<LanDevice[]> {
  const found = new Map<string, LanDevice>();
  const t = timeouts();

  for (const url of knownSeedUrls()) {
    const d = await probeDevice(url, t.seed);
    if (d) {
      found.set(d.deviceId, d);
      for (const ip of d.ips) {
        const alt = await probeDevice(`http://${ip}:${PORT}`, t.seed);
        if (alt) found.set(alt.deviceId, alt);
      }
    }
  }
  onProgress?.(1, 10, found.size);

  const localIps = await guessLocalIpv4();
  const fromFound = [...found.values()].flatMap((d) => d.ips);
  const ranges = localIps.length
    ? localIps
    : fromFound.length
      ? fromFound
      : ["192.168.1.1", "192.168.0.1", "192.168.1.100", "10.0.0.1"];

  const prefixes = new Set<string>();
  for (const ip of ranges) {
    const parts = ip.split(".");
    if (parts.length === 4) prefixes.add(`${parts[0]}.${parts[1]}.${parts[2]}`);
  }
  for (const url of knownSeedUrls()) {
    const m = /https?:\/\/(\d+\.\d+\.\d+)\.\d+/.exec(url);
    if (m?.[1]) prefixes.add(m[1]);
  }

  const fastOctets = dhcpFastOctets();
  const fastTargets: string[] = [];
  for (const prefix of prefixes) {
    fastTargets.push(...hostsForPrefix(prefix, fastOctets));
  }

  const fullTargets: string[] = [];
  for (const prefix of prefixes) {
    for (let i = 1; i <= 254; i++) {
      fullTargets.push(`http://${prefix}.${i}:${PORT}`);
    }
  }

  const totalAll = fastTargets.length + fullTargets.length;
  await scanTargets(fastTargets, t.fast, 32, found, onProgress, 0, totalAll);

  const remaining = fullTargets.filter((u) => !fastTargets.includes(u));
  await scanTargets(
    remaining,
    t.full,
    48,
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
