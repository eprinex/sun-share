import { pinHeaders } from "./shareApi";
import { normalizePasteText, type PasteOffer } from "./pasteInbox";

export type { PasteOffer };

function withBase(baseUrl: string, path: string): string {
  const base = baseUrl.replace(/\/$/, "");
  if (!path.startsWith("/")) path = `/${path}`;
  return `${base}${path}`;
}

export async function sendPaste(
  baseUrl: string,
  opts: { text: string; toDeviceId: string; fromName: string; fromId: string },
): Promise<{ id: string }> {
  const text = normalizePasteText(opts.text);
  if (!text) throw new Error("Boş metin");
  const res = await fetch(withBase(baseUrl, "/api/inbox"), {
    method: "POST",
    headers: { "Content-Type": "application/json", ...pinHeaders() },
    body: JSON.stringify({
      kind: "paste",
      text,
      toDeviceId: opts.toDeviceId || "host",
      fromName: opts.fromName,
      fromId: opts.fromId,
    }),
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(err?.error || `Yapıştırma gönderilemedi HTTP ${res.status}`);
  }
  return (await res.json()) as { id: string };
}

export async function listInbox(baseUrl: string): Promise<{ items: PasteOffer[]; hostId: string }> {
  const res = await fetch(withBase(baseUrl, "/api/inbox"));
  if (!res.ok) return { items: [], hostId: "" };
  const data = (await res.json()) as { items?: PasteOffer[]; hostId?: string };
  return { items: data.items || [], hostId: data.hostId || "" };
}

export async function resolveInbox(
  baseUrl: string,
  id: string,
  action: "accept" | "reject",
): Promise<PasteOffer | null> {
  const res = await fetch(withBase(baseUrl, `/api/inbox/${encodeURIComponent(id)}`), {
    method: "POST",
    headers: { "Content-Type": "application/json", ...pinHeaders() },
    body: JSON.stringify({ action }),
  });
  if (!res.ok) return null;
  const data = (await res.json()) as { item?: PasteOffer };
  return data.item || null;
}
