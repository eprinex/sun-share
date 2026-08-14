import { getApiBase, setApiBase } from "./apiBase";
import {
  discoverDevices,
  guessLocalIpv4,
  loadCachedDevices,
  probeDevice,
  rememberManualHost,
  type LanDevice,
} from "./discovery";

const CLIENT_ID_KEY = "sunshare.clientId";
const CLIENT_NAME_KEY = "sunshare.clientName";

export function getClientId(): string {
  let id = localStorage.getItem(CLIENT_ID_KEY);
  if (!id) {
    id = `m-${Math.random().toString(16).slice(2, 10)}`;
    localStorage.setItem(CLIENT_ID_KEY, id);
  }
  return id;
}

export function getClientName(): string {
  let name = localStorage.getItem(CLIENT_NAME_KEY);
  if (!name) {
    const ua = navigator.userAgent;
    if (/Android/i.test(ua)) name = "Android";
    else if (/iPhone|iPad/i.test(ua)) name = "iPhone";
    else name = "Cihaz";
    localStorage.setItem(CLIENT_NAME_KEY, name);
  }
  return name;
}

export async function announcePresence(baseUrl: string): Promise<LanDevice[]> {
  const base = baseUrl.replace(/\/$/, "");
  try {
    const res = await fetch(`${base}/api/presence`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        deviceId: getClientId(),
        deviceName: getClientName(),
        role: "client",
        baseUrl: "",
      }),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as {
      peers?: Array<{
        deviceId: string;
        deviceName: string;
        baseUrl?: string;
        urls?: string[];
        activeShares?: number;
        lastSeen?: number;
      }>;
    };
    return (data.peers || []).map((p) => ({
      deviceId: p.deviceId,
      deviceName: p.deviceName,
      baseUrl: (p.urls && p.urls[0]) || p.baseUrl || base,
      port: 8787,
      ips: [],
      activeShares: p.activeShares || 0,
      lastSeen: p.lastSeen || Date.now(),
    }));
  } catch {
    return [];
  }
}

export async function enrichFromPresence(
  devices: LanDevice[],
): Promise<LanDevice[]> {
  const map = new Map(devices.map((d) => [d.deviceId, d]));
  for (const d of devices) {
    const peers = await announcePresence(d.baseUrl);
    for (const p of peers) {
      if (!map.has(p.deviceId)) map.set(p.deviceId, p);
    }
  }
  // Also try configured / localhost hosts
  const extras = [
    getApiBase(),
    "http://127.0.0.1:8787",
    ...loadCachedDevices().map((d) => d.baseUrl),
  ].filter(Boolean);
  for (const base of extras) {
    const peers = await announcePresence(base);
    for (const p of peers) {
      if (!map.has(p.deviceId)) map.set(p.deviceId, p);
    }
  }
  return [...map.values()];
}

export async function pingMs(baseUrl: string): Promise<number | null> {
  const t0 = performance.now();
  const d = await probeDevice(baseUrl, 900);
  if (!d) return null;
  return Math.round(performance.now() - t0);
}

export async function fullDeviceRefresh(
  onProgress?: (done: number, total: number, found: number) => void,
): Promise<LanDevice[]> {
  const scanned = await discoverDevices(onProgress);
  const merged = await enrichFromPresence(scanned);
  // Prefer LAN urls over 127.0.0.1 when duplicates
  const byId = new Map<string, LanDevice>();
  for (const d of merged) {
    const prev = byId.get(d.deviceId);
    if (!prev) {
      byId.set(d.deviceId, d);
      continue;
    }
    const prevLocal = /127\.0\.0\.1|localhost/i.test(prev.baseUrl);
    const nextLocal = /127\.0\.0\.1|localhost/i.test(d.baseUrl);
    if (prevLocal && !nextLocal) byId.set(d.deviceId, d);
  }
  const list = [...byId.values()].sort((a, b) =>
    a.deviceName.localeCompare(b.deviceName, "tr"),
  );
  localStorage.setItem("kodkopru.devices", JSON.stringify(list));
  return list;
}

export { rememberManualHost, guessLocalIpv4, setApiBase };
