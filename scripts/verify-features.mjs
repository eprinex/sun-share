import { readFileSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { THEMES, applyThemeName, defaultSettings, mergeSettings } from "../src/theme.ts";
import { orderDevices } from "../src/devicePrefs.ts";
import { etaLabel, speedLabel } from "../src/transferStats.ts";
import { crc32, zipCentralSize } from "../server/zipstore.mjs";
import { createShareStore } from "../server/shares.mjs";
import { offersForMe, normalizePasteText } from "../src/pasteInbox.ts";
import { parsePairUrl } from "../src/qrJoin.ts";
import { pickRecorderMime } from "../src/voiceRecord.ts";
import { planChunks, sliceForUpload, chunkPutUrl, UPLOAD_CHUNK } from "../src/chunkPlan.ts";

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

// Theme registry
assert(Object.keys(THEMES).length >= 4, "4 palettes");
assert(THEMES.gunes && THEMES.gece, "gunes + gece exist");
for (const t of Object.values(THEMES)) {
  for (const k of ["bg", "card", "ink", "primary", "onPrimary", "muted", "line"]) {
    assert(t.vars[k], `theme ${t.name} missing ${k}`);
  }
}
assert(applyThemeName("yok") === "gunes", "unknown theme falls back to gunes");
assert(applyThemeName("gece") === "gece", "known theme passes");

// Settings merge
const d = defaultSettings();
assert(d.theme === "gunes" && d.ttlSec === 86400 && d.autoOpen === false, "defaults");
const m = mergeSettings(d, { theme: "gece", ttlSec: 3600 });
assert(m.theme === "gece" && m.ttlSec === 3600 && m.autoOpen === false, "merge keeps rest");
assert(mergeSettings(d, { ttlSec: -5 }).ttlSec === 86400, "invalid ttl rejected");

// Device ordering: pinned first, then alias/name tr
const devs = [
  { deviceId: "b", deviceName: "Zeta", baseUrl: "http://b" },
  { deviceId: "a", deviceName: "Alpha", baseUrl: "http://a" },
];
const ordered = orderDevices(devs, { pinned: "b", aliases: { b: "Salon" } });
assert(ordered[0].deviceId === "b", "pinned first");
assert(ordered[0].displayName === "Salon", "alias applied");
assert(ordered[1].displayName === "Alpha", "name fallback");

// Transfer stats
assert(speedLabel(0) === "—", "zero speed");
assert(/MB\/sn/.test(speedLabel(5 * 1024 * 1024)), "MB/sn");
assert(etaLabel(10 * 1024 * 1024, 1024 * 1024) === "10 sn", "eta seconds");
assert(etaLabel(0, 0) === "—", "eta unknown");

// ZIP: crc32 known vector ("123456789" → 0xCBF43926)
assert(crc32(Buffer.from("123456789")) === 0xcbf43926, "crc32 vector");
assert(zipCentralSize(3) > 0, "central dir size");

// Paste inbox: host receives "host" + own id; phone only own id
const offers = [
  { id: "1", toDeviceId: "host", text: "a", fromName: "Tel", fromId: "m1", created: 1 },
  { id: "2", toDeviceId: "pc-abc", text: "b", fromName: "Tel", fromId: "m1", created: 2 },
  { id: "3", toDeviceId: "m-phone", text: "c", fromName: "PC", fromId: "pc-abc", created: 3 },
];
assert(offersForMe(offers, "pc-abc", "pc-abc").map((o) => o.id).join() === "1,2", "host sees host+self");
assert(offersForMe(offers, "m-phone", "pc-abc").map((o) => o.id).join() === "3", "phone sees only self");
assert(normalizePasteText("  hi\n") === "hi", "trim paste");
assert(normalizePasteText("") === null, "empty rejected");
assert(normalizePasteText("x".repeat(20001)).length === 20000, "capped");

// QR pairing payload
assert(parsePairUrl("http://192.168.1.111:8787") === "http://192.168.1.111:8787", "plain url");
assert(parsePairUrl("https://192.168.1.8:8787/") === "http://192.168.1.8:8787", "https→http lan + strip slash");
assert(parsePairUrl("sunshare:http://10.0.0.5:8787") === "http://10.0.0.5:8787", "prefixed");
assert(parsePairUrl("not a url") === null, "junk rejected");

// Voice recorder mime: first supported
assert(pickRecorderMime((t) => t === "audio/mp4") === "audio/mp4", "picks mp4");
assert(pickRecorderMime(() => false) === "", "empty fallback");

const css = readFileSync(new URL("../src/style.css", import.meta.url), "utf8");
assert(/\.hidden\s*\{[^}]*display:\s*none\s*!important/.test(css), "hidden CSS must hide inactive screens");
assert(/\.share-actions\s*\{/.test(css) && /grid-template-columns:\s*1fr 1fr/.test(css), "share actions are a 2x2 grid");
assert(/grid-template-areas:[\s\S]*pull pull/.test(css), "file row stacks Çek under the name");

// Chunked upload: Android CapacitorHttp fallback stays bounded; desktop is one-shot.
assert(UPLOAD_CHUNK <= 4 * 1024 * 1024, "Android fallback chunk stays memory-safe");
const tiny = planChunks(800);
assert(tiny.length === 1 && tiny[0].append === false && tiny[0].end === 800, "small file one shot");
const big = planChunks(38 * 1024 * 1024, UPLOAD_CHUNK);
assert(big.length >= 10, "38MB splits into chunks on Android fallback");
assert(big[0].append === false && big[1].append === true, "first write, rest append");
assert(big[big.length - 1].end === 38 * 1024 * 1024, "covers full size");
assert(big.every((c) => c.end - c.start <= UPLOAD_CHUNK), "no chunk exceeds cap");

// CapacitorHttp convertBody only treats `File` as binary; Blob slices become JSON garbage.
const srcVid = new File([new Uint8Array([10, 20, 30, 40, 50])], "clip.mp4", {
  type: "video/mp4",
});
assert(srcVid.slice(1, 4).constructor.name === "Blob", "raw slice is Blob (Android drops it)");
const part = sliceForUpload(srcVid, 1, 4, "folder/clip.mp4", "video/mp4");
assert(part.constructor.name === "File", "wrapped slice must be File so CapacitorHttp sends bytes");
assert(part.size === 3 && part.type === "video/mp4", "slice size + mime");
const partBytes = new Uint8Array(await part.arrayBuffer());
assert(partBytes[0] === 20 && partBytes[2] === 40, "slice bytes stay intact");

const shareApiSrc = readFileSync(new URL("../src/shareApi.ts", import.meta.url), "utf8");
assert(shareApiSrc.includes("isAndroidNative"), "desktop uses single PUT when not Android");
assert(shareApiSrc.includes("shareFilesPutUrl"), "native URI upload builds PUT URL");
assert(shareApiSrc.includes("planChunks"), "uploadShareFile uses planChunks on Android");
assert(shareApiSrc.includes("sliceForUpload"), "upload wraps slices as File");
assert(shareApiSrc.includes("chunkPutUrl"), "offset lives in the URL so CapacitorHttp cannot drop it");
assert(!shareApiSrc.includes("CapacitorWebFetch"), "Android WebView cannot PUT to LAN; keep CapacitorHttp fetch");

const nativeSrc = readFileSync(new URL("../src/native.ts", import.meta.url), "utf8");
assert(nativeSrc.includes("uploadUri"), "native binary uploadUri bridge exists");
assert(nativeSrc.includes("pickFiles"), "native picker bridge exists");

const nativeJava = readFileSync(
  new URL("../android/app/src/main/java/com/kodkopru/app/SunShareNativePlugin.java", import.meta.url),
  "utf8",
);
assert(nativeJava.includes("uploadUri"), "Java streams content URI without base64");
assert(nativeJava.includes("setFixedLengthStreamingMode"), "Java uses streaming PUT");
assert(nativeJava.includes("pickFiles"), "Java document picker");

const putUrl = chunkPutUrl(
  "http://192.168.1.8:8787/api/shares/abc/files",
  "clip.mp4",
  { start: 1048576, end: 2097152, append: true },
  80 * 1000 * 1000,
);
assert(/offset=1048576/.test(putUrl), "later chunk offset is in the query");
assert(/append=1/.test(putUrl), "append flag is in the query");
assert(/path=clip/.test(putUrl), "path is in the query");

const serverSrc = readFileSync(new URL("../server/index.mjs", import.meta.url), "utf8");
assert(/searchParams\.get\(["']offset["']\)/.test(serverSrc), "PUT reads offset from query");
assert(/searchParams\.get\(["']append["']\)/.test(serverSrc), "PUT reads append from query");
const storeSrc = readFileSync(new URL("../server/shares.mjs", import.meta.url), "utf8");
assert(/append/.test(storeSrc) && /createWriteStream/.test(storeSrc), "store can append chunks");

const chunkTmp = await mkdtemp(path.join(os.tmpdir(), "sunshare-chunk-"));
try {
  const store = createShareStore(chunkTmp, 60_000);
  const share = await store.createShare("video");
  await store.addFile(share, "clip.mp4", Readable.from(Buffer.from("AAAA")), "video/mp4", {
    append: false,
    offset: 0,
    size: 4,
    maxBytes: 100,
  });
  await store.addFile(share, "clip.mp4", Readable.from(Buffer.from("BBBB")), "video/mp4", {
    append: true,
    offset: 4,
    size: 4,
    maxBytes: 100,
  });
  const assembled = await readFile(path.join(share.rootDir, "clip.mp4"), "utf8");
  assert(assembled === "AAAABBBB", "server concatenates upload chunks");
} finally {
  await rm(chunkTmp, { recursive: true, force: true });
}

console.log("Feature checks passed.");
