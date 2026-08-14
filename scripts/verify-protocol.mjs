import { webcrypto } from "node:crypto";
import { gzip, ungzip } from "pako";

if (!globalThis.crypto) globalThis.crypto = webcrypto;

const CHUNK = 180;
const GRID = 2;
const FPS = 4;

function b64(bytes) {
  return Buffer.from(bytes).toString("base64");
}
function unb64(s) {
  return new Uint8Array(Buffer.from(s, "base64"));
}
function crc16(data) {
  let crc = 0xffff;
  for (let i = 0; i < data.length; i++) {
    crc ^= data[i];
    for (let b = 0; b < 8; b++) crc = crc & 1 ? (crc >>> 1) ^ 0xa001 : crc >>> 1;
  }
  return (crc & 0xffff).toString(16).padStart(4, "0");
}
async function sha256Hex(data) {
  const digest = await crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function roundtrip(label, raw, useGzip) {
  const payload = useGzip ? gzip(raw) : raw;
  const sha = await sha256Hex(raw);
  const chunks = [];
  for (let i = 0; i < payload.length; i += CHUNK) chunks.push(payload.subarray(i, i + CHUNK));
  if (!chunks.length) chunks.push(new Uint8Array(0));

  const header = ["OQR4", "H", "abcd12", chunks.length, raw.length, useGzip ? "1" : "0", "turbo", sha, encodeURIComponent(label), encodeURIComponent("bin")].join("|");
  const frames = [header];
  for (let i = 0; i < chunks.length; i++) {
    frames.push(["OQR4", "D", "abcd12", i, chunks.length, crc16(chunks[i]), b64(chunks[i])].join("|"));
  }
  const map = new Map();
  for (const f of frames) {
    const p = f.split("|");
    if (p[1] === "D") {
      const data = unb64(p[6]);
      if (crc16(data) !== p[5]) throw new Error("crc fail");
      map.set(Number(p[3]), data);
    }
  }
  const merged = new Uint8Array(payload.length);
  let off = 0;
  for (let i = 0; i < chunks.length; i++) {
    merged.set(map.get(i), off);
    off += map.get(i).length;
  }
  const out = useGzip ? ungzip(merged) : merged;
  if ((await sha256Hex(out)) !== sha) throw new Error("hash");
  const maxLen = Math.max(...frames.map((x) => x.length));
  const bps = CHUNK * GRID * GRID * FPS * 0.55;
  console.log(`OK ${label}: maxQR ${maxLen}ch, ~${(bps / 1024).toFixed(1)}KB/s`);
  if (maxLen > 450) throw new Error("still too dense: " + maxLen);
}

await roundtrip("t", new TextEncoder().encode("x".repeat(5000)), true);
const bin = new Uint8Array(32 * 1024);
for (let i = 0; i < bin.length; i += 65536) crypto.getRandomValues(bin.subarray(i, Math.min(i + 65536, bin.length)));
await roundtrip("bin32k", bin, false);
console.log("All checks passed.");
