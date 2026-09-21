export const SHARE_PORT = 8787;

/** Fast LAN pass: gateways, common DHCP (.100–.180 includes .111), a few extras. */
export function dhcpFastOctets(): number[] {
  const set = new Set<number>();
  for (let i = 1; i <= 40; i++) set.add(i);
  for (let i = 100; i <= 180; i++) set.add(i);
  for (const n of [50, 60, 70, 80, 90, 200, 254]) set.add(n);
  return [...set].sort((a, b) => a - b);
}

export function normalizeBaseUrl(raw: string): string {
  let u = String(raw || "").trim().replace(/\/$/, "");
  if (!u) return "";
  if (!/^https?:\/\//i.test(u)) u = `http://${u}`;
  if (!/:\d+$/.test(u)) u = `${u}:${SHARE_PORT}`;
  return u;
}

export function seedProbeUrls(opts: {
  apiBase?: string;
  manual?: string[];
  cached?: string[];
}): string[] {
  const out: string[] = [];
  const add = (u?: string) => {
    const n = u ? normalizeBaseUrl(u) : "";
    if (n && !out.includes(n)) out.push(n);
  };
  add(opts.apiBase);
  for (const u of opts.manual || []) add(u);
  for (const u of opts.cached || []) add(u);
  add(`http://127.0.0.1:${SHARE_PORT}`);
  add(`http://localhost:${SHARE_PORT}`);
  return out;
}

export function probeTimeouts(isLanClient: boolean): {
  seed: number;
  fast: number;
  full: number;
} {
  if (isLanClient) return { seed: 1600, fast: 900, full: 750 };
  return { seed: 600, fast: 280, full: 220 };
}

export function isLanClientLocation(port: string): boolean {
  return port !== String(SHARE_PORT);
}

export function pickNetworkHost(opts: {
  locationPort: string;
  locationProtocol: string;
  locationHostname: string;
  apiBase: string;
  cached: string[];
}): string | null {
  if (opts.locationPort === String(SHARE_PORT)) {
    return `${opts.locationProtocol}//${opts.locationHostname}:${SHARE_PORT}`;
  }
  const saved = normalizeBaseUrl(opts.apiBase);
  if (saved) return saved;
  const cached = normalizeBaseUrl(opts.cached[0] || "");
  if (cached) return cached;
  return null;
}
