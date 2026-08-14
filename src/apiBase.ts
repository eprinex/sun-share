const KEY = "kodkopru.apiBase";

/** True when UI is already served by KodKöprü transfer server. */
export function isHostedOnTransferServer(): boolean {
  const { port, protocol, hostname } = window.location;
  if (port === "8787") return true;
  // Capacitor / file / vite-dev are NOT the transfer server
  if (protocol === "capacitor:" || protocol === "file:") return false;
  if (hostname === "localhost" && port === "5173") return false;
  return false;
}

export function getApiBase(): string {
  const saved = localStorage.getItem(KEY)?.trim().replace(/\/$/, "") || "";
  if (saved) return saved;
  if (isHostedOnTransferServer()) return "";
  return "";
}

export function setApiBase(url: string): void {
  const clean = url.trim().replace(/\/$/, "");
  if (!clean) localStorage.removeItem(KEY);
  else localStorage.setItem(KEY, clean);
}

export function apiUrl(path: string): string {
  const base = getApiBase();
  if (!path.startsWith("/")) path = `/${path}`;
  return `${base}${path}`;
}

export function needsServerConfig(): boolean {
  if (isHostedOnTransferServer()) return false;
  return !getApiBase();
}
