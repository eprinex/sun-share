import pako from "pako";
import { sha256HexSync } from "./sha256";

export const PROTOCOL_VERSION = 3;
export const LARGE_FILE_BYTES = 5 * 1024 * 1024;
export const HUGE_FILE_BYTES = 100 * 1024 * 1024;

export type SpeedMode = "safe" | "turbo" | "max";

export type SpeedProfile = {
  id: SpeedMode;
  label: string;
  chunkSize: number;
  grid: number;
  fps: number;
  ecc: "H" | "M" | "L";
  headerEvery: number;
};

/**
 * Phone cameras fail on dense QR (read prefix, drop payload → "paket değil").
 * Keep payloads small enough that a full code fits cleanly on-screen.
 */
export const SPEED_PROFILES: Record<SpeedMode, SpeedProfile> = {
  safe: {
    id: "safe",
    label: "Güvenli",
    chunkSize: 140,
    grid: 1,
    fps: 2,
    ecc: "H",
    headerEvery: 3,
  },
  turbo: {
    id: "turbo",
    label: "Turbo",
    chunkSize: 180,
    grid: 2,
    fps: 4,
    ecc: "H",
    headerEvery: 6,
  },
  max: {
    id: "max",
    label: "MAX",
    chunkSize: 160,
    grid: 2, // 3×3 was too small/dense for phones
    fps: 6,
    ecc: "M",
    headerEvery: 6,
  },
};

export type TransferMeta = {
  sessionId: string;
  fileName: string;
  fileSize: number;
  mime: string;
  sha256: string;
  gzip: boolean;
  total: number;
  mode: SpeedMode;
};

export type DecodedFrame =
  | { kind: "header"; meta: TransferMeta }
  | {
      kind: "data";
      sessionId: string;
      index: number;
      total: number;
      payload: Uint8Array;
    };

export function createSessionId(): string {
  try {
    const bytes = globalThis.crypto.getRandomValues(new Uint8Array(6));
    return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  } catch {
    return `s${Date.now().toString(16)}${Math.random().toString(16).slice(2, 8)}`;
  }
}

export async function sha256Hex(data: Uint8Array): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (subtle) {
    try {
      const digest = await subtle.digest("SHA-256", data.slice());
      return Array.from(new Uint8Array(digest), (b) =>
        b.toString(16).padStart(2, "0"),
      ).join("");
    } catch {
      /* fall through */
    }
  }
  return sha256HexSync(data);
}

export function shouldGzip(mime: string, raw: Uint8Array): boolean {
  const compressible =
    mime.startsWith("text/") ||
    mime.includes("json") ||
    mime.includes("xml") ||
    mime.includes("javascript") ||
    mime === "application/csv" ||
    mime === "";
  if (!compressible || raw.byteLength < 256) return false;
  const compressed = pako.gzip(raw);
  return compressed.byteLength < raw.byteLength * 0.9;
}

export type PreparedFile = {
  meta: TransferMeta;
  chunks: Uint8Array[];
  transferBytes: number;
  profile: SpeedProfile;
};

export async function prepareFile(
  file: File,
  mode: SpeedMode = "max",
): Promise<PreparedFile> {
  const profile = SPEED_PROFILES[mode];
  const raw = new Uint8Array(await file.arrayBuffer());
  const gzip = shouldGzip(file.type, raw);
  const payload = gzip ? pako.gzip(raw) : raw;
  const sha256 = await sha256Hex(raw);
  const chunks: Uint8Array[] = [];
  for (let offset = 0; offset < payload.byteLength; offset += profile.chunkSize) {
    chunks.push(payload.subarray(offset, offset + profile.chunkSize));
  }
  if (chunks.length === 0) chunks.push(new Uint8Array(0));

  const meta: TransferMeta = {
    sessionId: createSessionId(),
    fileName: file.name || "dosya",
    fileSize: raw.byteLength,
    mime: file.type || "application/octet-stream",
    sha256,
    gzip,
    total: chunks.length,
    mode,
  };

  return { meta, chunks, transferBytes: payload.byteLength, profile };
}

function bytesToB64(bytes: Uint8Array): string {
  let binary = "";
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(binary);
}

function b64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

/** CRC-16/IBM (CRC-16-ANSI) for packet integrity. */
export function crc16(data: Uint8Array): number {
  let crc = 0xffff;
  for (let i = 0; i < data.length; i++) {
    crc ^= data[i]!;
    for (let b = 0; b < 8; b++) {
      crc = crc & 1 ? (crc >>> 1) ^ 0xa001 : crc >>> 1;
    }
  }
  return crc & 0xffff;
}

function crcHex(data: Uint8Array): string {
  return crc16(data).toString(16).padStart(4, "0");
}

export type DecodeStatus =
  | { ok: true; frame: DecodedFrame }
  | { ok: false; reason: "foreign" | "truncated" | "corrupt" | "bad-b64" | "bad-crc" };

export function encodeHeader(meta: TransferMeta): string {
  return [
    "OQR4",
    "H",
    meta.sessionId,
    String(meta.total),
    String(meta.fileSize),
    meta.gzip ? "1" : "0",
    meta.mode,
    meta.sha256,
    encodeURIComponent(meta.fileName),
    encodeURIComponent(meta.mime),
  ].join("|");
}

export function encodeData(
  meta: TransferMeta,
  index: number,
  data: Uint8Array,
): string {
  const b64 = bytesToB64(data);
  return [
    "OQR4",
    "D",
    meta.sessionId,
    String(index),
    String(meta.total),
    crcHex(data),
    b64,
  ].join("|");
}

/** Fisher–Yates shuffle copy. */
export function shuffledIndices(n: number, rng = Math.random): number[] {
  const arr = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = arr[i]!;
    arr[i] = arr[j]!;
    arr[j] = tmp;
  }
  return arr;
}

/**
 * Build one loop of frames: header + shuffled data (+ periodic headers).
 * Reshuffling each loop acts like a light fountain (missing blocks fill faster).
 */
export function buildShuffledLoop(
  meta: TransferMeta,
  chunks: Uint8Array[],
  profile: SpeedProfile,
): string[] {
  const header = encodeHeader(meta);
  const order = shuffledIndices(chunks.length);
  const frames: string[] = [header];
  for (let n = 0; n < order.length; n++) {
    const idx = order[n]!;
    frames.push(encodeData(meta, idx, chunks[idx]!));
    if ((n + 1) % profile.headerEvery === 0) frames.push(header);
  }
  return frames;
}

export function decodeFrame(text: string): DecodedFrame | null {
  const result = parseFrame(text);
  return result.ok ? result.frame : null;
}

export function parseFrame(text: string): DecodeStatus {
  const trimmed = text.trim();
  if (
    !trimmed.startsWith("OQR4|") &&
    !trimmed.startsWith("OQR3|") &&
    !trimmed.startsWith("OQR2|")
  ) {
    return { ok: false, reason: "foreign" };
  }

  const parts = trimmed.split("|");
  const ver = parts[0]!;
  const kind = parts[1];

  if (kind === "H") {
    if ((ver === "OQR4" || ver === "OQR3") && parts.length >= 10) {
      const total = Number(parts[3]);
      const fileSize = Number(parts[4]);
      if (!Number.isFinite(total) || !Number.isFinite(fileSize)) {
        return { ok: false, reason: "corrupt" };
      }
      const mode = (parts[6] as SpeedMode) || "turbo";
      return {
        ok: true,
        frame: {
          kind: "header",
          meta: {
            sessionId: parts[2]!,
            total,
            fileSize,
            gzip: parts[5] === "1",
            mode: SPEED_PROFILES[mode] ? mode : "turbo",
            sha256: parts[7]!,
            fileName: decodeURIComponent(parts[8]!),
            mime: decodeURIComponent(parts[9]!),
          },
        },
      };
    }
    if (ver === "OQR2" && parts.length >= 9) {
      const total = Number(parts[3]);
      const fileSize = Number(parts[4]);
      if (!Number.isFinite(total) || !Number.isFinite(fileSize)) {
        return { ok: false, reason: "corrupt" };
      }
      return {
        ok: true,
        frame: {
          kind: "header",
          meta: {
            sessionId: parts[2]!,
            total,
            fileSize,
            gzip: parts[5] === "1",
            mode: "safe",
            sha256: parts[6]!,
            fileName: decodeURIComponent(parts[7]!),
            mime: decodeURIComponent(parts[8]!),
          },
        },
      };
    }
    return { ok: false, reason: "truncated" };
  }

  if (kind === "D") {
    // OQR4: D|sid|idx|total|crc|b64
    if (ver === "OQR4") {
      if (parts.length < 7) return { ok: false, reason: "truncated" };
      const index = Number(parts[3]);
      const total = Number(parts[4]);
      const expectCrc = parts[5]!;
      if (!Number.isFinite(index) || !Number.isFinite(total)) {
        return { ok: false, reason: "corrupt" };
      }
      try {
        const payload = b64ToBytes(parts[6]!);
        if (crcHex(payload) !== expectCrc.toLowerCase()) {
          return { ok: false, reason: "bad-crc" };
        }
        return {
          ok: true,
          frame: {
            kind: "data",
            sessionId: parts[2]!,
            index,
            total,
            payload,
          },
        };
      } catch {
        return { ok: false, reason: "bad-b64" };
      }
    }

    // Legacy OQR3/OQR2 without CRC
    if (parts.length < 6) return { ok: false, reason: "truncated" };
    const index = Number(parts[3]);
    const total = Number(parts[4]);
    if (!Number.isFinite(index) || !Number.isFinite(total)) {
      return { ok: false, reason: "corrupt" };
    }
    try {
      return {
        ok: true,
        frame: {
          kind: "data",
          sessionId: parts[2]!,
          index,
          total,
          payload: b64ToBytes(parts[5]!),
        },
      };
    } catch {
      return { ok: false, reason: "bad-b64" };
    }
  }

  return { ok: false, reason: "foreign" };
}

export function assembleFile(
  meta: TransferMeta,
  chunks: Map<number, Uint8Array>,
): Uint8Array {
  const parts: Uint8Array[] = [];
  let total = 0;
  for (let i = 0; i < meta.total; i++) {
    const part = chunks.get(i);
    if (!part) throw new Error(`Eksik parça: ${i}`);
    parts.push(part);
    total += part.byteLength;
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    merged.set(part, offset);
    offset += part.byteLength;
  }
  return meta.gzip ? pako.ungzip(merged) : merged;
}

export function estimateThroughputBps(profile: SpeedProfile): number {
  // Empirical: ~55% of theoretical after misses / decode gaps
  const perFrame = profile.chunkSize * profile.grid * profile.grid;
  return perFrame * profile.fps * 0.55;
}

export function estimateSecondsForBytes(
  bytes: number,
  profile: SpeedProfile,
): number {
  const bps = Math.max(1, estimateThroughputBps(profile));
  return Math.ceil(bytes / bps);
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "—";
  if (seconds < 60) return `${Math.ceil(seconds)} sn`;
  const mins = Math.floor(seconds / 60);
  const secs = Math.ceil(seconds % 60);
  if (mins < 60) return secs ? `${mins} dk ${secs} sn` : `${mins} dk`;
  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  return remMins ? `${hours} sa ${remMins} dk` : `${hours} sa`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
