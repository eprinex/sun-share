const CANDIDATES = [
  "audio/webm;codecs=opus",
  "audio/webm",
  "audio/mp4",
  "audio/ogg;codecs=opus",
  "audio/aac",
];

export function pickRecorderMime(
  isTypeSupported: (mime: string) => boolean,
): string {
  for (const mime of CANDIDATES) {
    try {
      if (isTypeSupported(mime)) return mime;
    } catch {
      /* ignore */
    }
  }
  return "";
}

export function recorderExtension(mime: string): string {
  if (mime.includes("mp4") || mime.includes("aac")) return "m4a";
  if (mime.includes("ogg")) return "ogg";
  return "webm";
}
