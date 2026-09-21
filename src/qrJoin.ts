/** Extract a Sun-Share LAN URL from a scanned QR payload. */
export function parsePairUrl(raw: string): string | null {
  const text = String(raw || "").trim();
  if (!text) return null;
  const match = text.match(/https?:\/\/[^\s]+/i);
  if (!match) return null;
  try {
    const url = new URL(match[0]);
    if (!url.hostname) return null;
    const port = url.port || (url.protocol === "https:" ? "443" : "80");
    const host = url.hostname;
    const sharePort = port === "80" || port === "443" ? "8787" : port;
    return `http://${host}:${sharePort}`.replace(/\/$/, "");
  } catch {
    return null;
  }
}
