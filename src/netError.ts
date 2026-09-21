export function describeFetchFail(
  url: string,
  err: unknown,
  status?: number,
): string {
  const host = String(url || "").replace(/^https?:\/\//, "").replace(/\/$/, "");
  if (status && status >= 400) {
    return `${host} HTTP ${status}`;
  }
  const raw = err instanceof Error ? err.message : String(err || "");
  if (/abort|timeout/i.test(raw)) {
    return `${host} zaman aşımı — PC uygulaması açık mı?`;
  }
  return `${host} bağlanılamadı (ağ). Aynı Wi‑Fi’de olun, misafir ağını kapatın.`;
}
