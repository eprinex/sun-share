export type PasteOffer = {
  id: string;
  toDeviceId: string;
  text: string;
  fromName: string;
  fromId: string;
  created: number;
};

const MAX_CHARS = 20_000;

export function normalizePasteText(raw: string): string | null {
  const text = String(raw || "").trim();
  if (!text) return null;
  return text.length > MAX_CHARS ? text.slice(0, MAX_CHARS) : text;
}

/** Host sees offers addressed to "host" or its own id. A client sees only its id. */
export function offersForMe(
  offers: PasteOffer[],
  myId: string,
  hostId: string,
): PasteOffer[] {
  const iAmHost = Boolean(myId) && myId === hostId;
  return offers.filter((o) => {
    if (o.toDeviceId === myId) return true;
    if (iAmHost && (o.toDeviceId === "host" || o.toDeviceId === hostId)) return true;
    return false;
  });
}
