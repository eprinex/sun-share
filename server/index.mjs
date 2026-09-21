import http from "node:http";
import os from "node:os";
import path from "node:path";
import dgram from "node:dgram";
import { createReadStream, existsSync, readFileSync, writeFileSync } from "node:fs";
import { mkdir, stat } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { randomBytes } from "node:crypto";
import { createShareStore } from "./shares.mjs";
import { crc32, writeZip } from "./zipstore.mjs";

const APP_VERSION = "1.3.7";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(process.env.KODKOPRU_ROOT || path.join(__dirname, ".."));
const DIST = path.resolve(process.env.KODKOPRU_DIST || path.join(ROOT, "dist"));
const TMP = path.resolve(
  process.env.KODKOPRU_TMP || path.join(ROOT, ".transfer-tmp"),
);
const PORT = Number(process.env.PORT || 8787);
const TTL_MS = Number(process.env.SHARE_TTL_MS || 24 * 60 * 60 * 1000);
const MAX_BYTES = Number(process.env.MAX_BYTES || 2 * 1024 * 1024 * 1024);

await mkdir(TMP, { recursive: true });

function loadDeviceId() {
  const file = path.join(TMP, "device-id.txt");
  try {
    if (existsSync(file)) return readFileSync(file, "utf8").trim();
  } catch {
    /* ignore */
  }
  const id = randomBytes(6).toString("hex");
  try {
    writeFileSync(file, id, "utf8");
  } catch {
    /* ignore */
  }
  return id;
}

const DEVICE_ID = loadDeviceId();
const DEVICE_NAME =
  process.env.KODKOPRU_DEVICE_NAME || os.hostname() || "Sun-Share";

/** @type {Map<string, { deviceId: string, deviceName: string, role: string, baseUrl: string, lastSeen: number }>} */
const presence = new Map();
const PRESENCE_TTL_MS = 120_000;

function prunePresence() {
  const now = Date.now();
  for (const [id, p] of presence) {
    if (now - p.lastSeen > PRESENCE_TTL_MS) presence.delete(id);
  }
}

function selfPresence() {
  return {
    deviceId: DEVICE_ID,
    deviceName: DEVICE_NAME,
    role: "host",
    baseUrl: `http://127.0.0.1:${PORT}`,
    urls: lanIPs().map((ip) => `http://${ip}:${PORT}`),
    ips: lanIPs(),
    activeShares: store.list().length,
    lastSeen: Date.now(),
  };
}

function listPresence() {
  prunePresence();
  const self = selfPresence();
  const others = [...presence.values()].filter((p) => p.deviceId !== DEVICE_ID);
  return { self, peers: [self, ...others] };
}

const store = createShareStore(TMP, TTL_MS);
await store.loadExisting();
setInterval(() => void store.cleanupExpired(), 60_000).unref();

// ---- App settings (PIN) ----
const SETTINGS_FILE = path.join(TMP, "settings.json");

function loadServerSettings() {
  try {
    if (existsSync(SETTINGS_FILE)) {
      const raw = JSON.parse(readFileSync(SETTINGS_FILE, "utf8"));
      return { pin: String(raw.pin || "").slice(0, 12) };
    }
  } catch {
    /* ignore */
  }
  return { pin: "" };
}

let serverSettings = loadServerSettings();

function saveServerSettings() {
  try {
    writeFileSync(SETTINGS_FILE, JSON.stringify(serverSettings), "utf8");
  } catch {
    /* ignore */
  }
}

function pinOk(req) {
  if (!serverSettings.pin) return true;
  return String(req.headers["x-pin"] || "") === serverSettings.pin;
}

// ---- Inbox: doğrudan yapıştırma teklifleri ----
/** @type {Map<string, { id: string, toDeviceId: string, text: string, fromName: string, fromId: string, created: number }>} */
const inbox = new Map();
const INBOX_TTL_MS = 5 * 60 * 1000;

function pruneInbox() {
  const now = Date.now();
  for (const [id, item] of inbox) {
    if (now - item.created > INBOX_TTL_MS) inbox.delete(id);
  }
}

function inboxList() {
  pruneInbox();
  return [...inbox.values()].sort((a, b) => b.created - a.created);
}

// ---- LAN beacon (UDP broadcast so other Sun-Share cihazları bizi görsün) ----
function startBeacon() {
  try {
    const sock = dgram.createSocket({ type: "udp4", reuseAddr: true });
    sock.on("error", () => undefined);
    sock.bind(() => {
      try {
        sock.setBroadcast(true);
      } catch {
        /* ignore */
      }
    });
    const tick = () => {
      try {
        const msg = Buffer.from(
          JSON.stringify({
            app: "sunshare",
            deviceId: DEVICE_ID,
            deviceName: DEVICE_NAME,
            port: PORT,
            ips: lanIPs(),
            version: APP_VERSION,
          }),
        );
        sock.send(msg, 8788, "255.255.255.255", () => undefined);
      } catch {
        /* ignore */
      }
    };
    tick();
    setInterval(tick, 5000).unref();
  } catch {
    /* beacon opsiyonel */
  }
}

function lanIPs() {
  const out = [];
  const ifaces = os.networkInterfaces();
  for (const list of Object.values(ifaces)) {
    for (const item of list || []) {
      if (item.family === "IPv4" && !item.internal) out.push(item.address);
    }
  }
  return out;
}

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "Content-Type, X-File-Name, X-File-Type, X-File-Size, X-Relative-Path, X-Share-Title, X-Offset, X-Append, X-PIN",
  "Access-Control-Allow-Methods": "GET,POST,PUT,DELETE,OPTIONS",
};

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "Cache-Control": "no-store",
    ...CORS_HEADERS,
  });
  res.end(body);
}

function contentType(filePath) {
  if (filePath.endsWith(".html")) return "text/html; charset=utf-8";
  if (filePath.endsWith(".js")) return "text/javascript; charset=utf-8";
  if (filePath.endsWith(".css")) return "text/css; charset=utf-8";
  if (filePath.endsWith(".svg")) return "image/svg+xml";
  if (filePath.endsWith(".json")) return "application/json";
  if (filePath.endsWith(".png")) return "image/png";
  return "application/octet-stream";
}

async function serveStatic(req, res, urlPath) {
  let rel = decodeURIComponent(urlPath.split("?")[0] || "/");
  if (rel === "/") rel = "/index.html";
  const filePath = path.normalize(path.join(DIST, rel));
  if (!filePath.startsWith(DIST)) {
    res.writeHead(403).end("Forbidden");
    return;
  }
  try {
    const st = await stat(filePath);
    if (!st.isFile()) throw new Error("not file");
    res.writeHead(200, {
      "Content-Type": contentType(filePath),
      "Content-Length": st.size,
      "Cache-Control": rel === "/index.html" ? "no-store" : "public, max-age=60",
    });
    createReadStream(filePath).pipe(res);
  } catch {
    try {
      const index = path.join(DIST, "index.html");
      const st = await stat(index);
      res.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Content-Length": st.size,
        "Cache-Control": "no-store",
      });
      createReadStream(index).pipe(res);
    } catch {
      res.writeHead(503, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Arayüz yok. npm run build && npm run wifi");
    }
  }
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

const server = http.createServer(async (req, res) => {
  const method = req.method || "GET";
  const host = req.headers.host || `localhost:${PORT}`;
  const url = new URL(req.url || "/", `http://${host}`);

  if (method === "OPTIONS") {
    res.writeHead(204, CORS_HEADERS);
    res.end();
    return;
  }

  try {
    if (method === "GET" && url.pathname === "/api/info") {
      sendJson(res, 200, {
        name: "Sun-Share",
        version: APP_VERSION,
        deviceId: DEVICE_ID,
        deviceName: DEVICE_NAME,
        port: PORT,
        ips: lanIPs(),
        urls: lanIPs().map((ip) => `http://${ip}:${PORT}`),
        maxBytes: MAX_BYTES,
        shareTtlSec: TTL_MS / 1000,
        activeShares: store.list().length,
        pinRequired: Boolean(serverSettings.pin),
      });
      return;
    }

    if (method === "GET" && url.pathname === "/api/settings") {
      sendJson(res, 200, {
        version: APP_VERSION,
        pinRequired: Boolean(serverSettings.pin),
      });
      return;
    }

    if (method === "POST" && url.pathname === "/api/settings") {
      const raw = await readBody(req);
      let body = {};
      try {
        body = JSON.parse(raw.toString("utf8") || "{}");
      } catch {
        body = {};
      }
      if (serverSettings.pin && String(body.currentPin || "") !== serverSettings.pin) {
        sendJson(res, 401, { error: "Mevcut PIN yanlış" });
        return;
      }
      serverSettings = { pin: String(body.pin || "").slice(0, 12) };
      saveServerSettings();
      sendJson(res, 200, { ok: true, pinRequired: Boolean(serverSettings.pin) });
      return;
    }

    if (method === "GET" && url.pathname === "/api/presence") {
      sendJson(res, 200, listPresence());
      return;
    }

    if (method === "POST" && url.pathname === "/api/presence") {
      const raw = await readBody(req);
      let body = {};
      try {
        body = JSON.parse(raw.toString("utf8") || "{}");
      } catch {
        body = {};
      }
      const deviceId = String(body.deviceId || "").slice(0, 64) || randomBytes(4).toString("hex");
      const deviceName = String(body.deviceName || "Cihaz").slice(0, 80);
      const role = String(body.role || "client").slice(0, 24);
      const baseUrl = String(body.baseUrl || "").slice(0, 180);
      presence.set(deviceId, {
        deviceId,
        deviceName,
        role,
        baseUrl,
        lastSeen: Date.now(),
      });
      sendJson(res, 200, { ok: true, ...listPresence() });
      return;
    }

    if (method === "GET" && url.pathname === "/api/inbox") {
      sendJson(res, 200, { items: inboxList(), hostId: DEVICE_ID });
      return;
    }

    if (method === "POST" && url.pathname === "/api/inbox") {
      if (!pinOk(req)) {
        sendJson(res, 401, { error: "PIN gerekli" });
        return;
      }
      const raw = await readBody(req);
      let body = {};
      try {
        body = JSON.parse(raw.toString("utf8") || "{}");
      } catch {
        body = {};
      }
      const text = String(body.text || "").trim().slice(0, 20000);
      if (!text) {
        sendJson(res, 400, { error: "Boş metin" });
        return;
      }
      const id = randomBytes(6).toString("hex");
      const item = {
        id,
        toDeviceId: String(body.toDeviceId || "host").slice(0, 64),
        text,
        fromName: String(body.fromName || "Cihaz").slice(0, 80),
        fromId: String(body.fromId || "").slice(0, 64),
        created: Date.now(),
      };
      inbox.set(id, item);
      sendJson(res, 201, { id, item });
      return;
    }

    const inboxMatch = url.pathname.match(/^\/api\/inbox\/([^/]+)$/);
    if (inboxMatch && method === "POST") {
      pruneInbox();
      const id = decodeURIComponent(inboxMatch[1] || "");
      const item = inbox.get(id);
      if (!item) {
        sendJson(res, 404, { error: "Teklif yok veya süresi doldu" });
        return;
      }
      const raw = await readBody(req);
      let body = {};
      try {
        body = JSON.parse(raw.toString("utf8") || "{}");
      } catch {
        body = {};
      }
      inbox.delete(id);
      sendJson(res, 200, { ok: true, action: body.action || "reject", item });
      return;
    }

    // ---- Shares API ----
    if (method === "GET" && url.pathname === "/api/shares") {
      sendJson(res, 200, {
        deviceId: DEVICE_ID,
        deviceName: DEVICE_NAME,
        shares: store.list().map((s) => ({
          ...s,
          deviceId: DEVICE_ID,
          deviceName: DEVICE_NAME,
        })),
      });
      return;
    }

    if (method === "POST" && url.pathname === "/api/shares") {
      if (!pinOk(req)) {
        sendJson(res, 401, { error: "PIN gerekli" });
        return;
      }
      const raw = await readBody(req);
      let title = "Paylaşım";
      let ttl = TTL_MS;
      try {
        const parsed = JSON.parse(raw.toString("utf8") || "{}");
        if (parsed.title) title = String(parsed.title);
        if (parsed.ttlSec !== undefined) {
          const sec = Number(parsed.ttlSec);
          ttl = sec > 0 ? Math.min(sec, 30 * 24 * 3600) * 1000 : 0;
        }
      } catch {
        /* empty body ok */
      }
      const share = await store.createShare(title, ttl);
      sendJson(res, 201, {
        ...store.publicShare(share),
        urls: lanIPs().map((ip) => `http://${ip}:${PORT}`),
      });
      return;
    }

    const shareMatch = url.pathname.match(
      /^\/api\/shares\/([^/]+)(?:\/(files|tree|file|finalize|zip))?$/,
    );
    if (shareMatch) {
      const share = store.get(decodeURIComponent(shareMatch[1] || ""));
      if (!share) {
        sendJson(res, 404, { error: "Paylaşım bulunamadı veya süresi doldu" });
        return;
      }
      const action = shareMatch[2];

      if (method === "GET" && !action) {
        sendJson(res, 200, store.publicShare(share));
        return;
      }

      if (method === "GET" && action === "tree") {
        const dir = url.searchParams.get("path") || "";
        sendJson(res, 200, {
          path: dir,
          entries: store.buildTree(share, dir),
        });
        return;
      }

      if (method === "PUT" && action === "files") {
        if (!pinOk(req)) {
          sendJson(res, 401, { error: "PIN gerekli" });
          return;
        }
        const rel =
          req.headers["x-relative-path"] || url.searchParams.get("path");
        if (!rel) {
          sendJson(res, 400, { error: "X-Relative-Path gerekli" });
          return;
        }
        const size = Number(req.headers["content-length"] || 0);
        if (size > MAX_BYTES) {
          sendJson(res, 413, { error: "Dosya çok büyük" });
          return;
        }
        const mime = String(
          req.headers["x-file-type"] || "application/octet-stream",
        );
        const offset =
          Number(url.searchParams.get("offset") || req.headers["x-offset"] || 0) ||
          0;
        const append =
          url.searchParams.get("append") === "1" ||
          String(req.headers["x-append"] || "") === "1" ||
          offset > 0;
        try {
          const saved = await store.addFile(share, String(rel), req, mime, {
            append,
            offset,
            size,
            maxBytes: MAX_BYTES,
          });
          sendJson(res, 200, saved);
        } catch (err) {
          if (err && err.statusCode === 413) {
            sendJson(res, 413, { error: "Dosya çok büyük" });
            return;
          }
          throw err;
        }
        return;
      }

      if (method === "POST" && action === "finalize") {
        if (!pinOk(req)) {
          sendJson(res, 401, { error: "PIN gerekli" });
          return;
        }
        await store.finalize(share);
        sendJson(res, 200, store.publicShare(share));
        return;
      }

      if (method === "GET" && action === "zip") {
        const pathsParam = url.searchParams.get("paths");
        const wanted = pathsParam
          ? new Set(pathsParam.split("\n").filter(Boolean))
          : null;
        const entries = [];
        for (const [rel, meta] of share.files) {
          if (wanted && !wanted.has(rel)) continue;
          try {
            const { full } = store.openFile(share, rel);
            const buf = readFileSync(full);
            entries.push({
              name: rel,
              size: meta.size,
              crc: crc32(buf),
              open: () => createReadStream(full),
            });
          } catch {
            /* skip */
          }
        }
        if (!entries.length) {
          sendJson(res, 404, { error: "Dosya yok" });
          return;
        }
        res.writeHead(200, {
          "Content-Type": "application/zip",
          "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(share.code)}.zip`,
          "Cache-Control": "no-store",
          "Access-Control-Allow-Origin": "*",
        });
        await writeZip(res, entries);
        return;
      }

      if (method === "GET" && action === "file") {
        const rel = url.searchParams.get("path");
        if (!rel) {
          sendJson(res, 400, { error: "path gerekli" });
          return;
        }
        try {
          const { meta, normalized, stream } = store.openFile(share, rel);
          const name = normalized.split("/").pop() || "dosya";
          res.writeHead(200, {
            "Content-Type": meta.mime,
            "Content-Length": meta.size,
            "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(name)}`,
            "Cache-Control": "no-store",
            "Access-Control-Allow-Origin": "*",
          });
          stream.pipe(res);
        } catch (err) {
          sendJson(res, 404, {
            error: err instanceof Error ? err.message : "Dosya yok",
          });
        }
        return;
      }

      if (method === "DELETE" && !action) {
        if (!pinOk(req)) {
          sendJson(res, 401, { error: "PIN gerekli" });
          return;
        }
        await store.removeShare(share);
        sendJson(res, 200, { ok: true });
        return;
      }
    }

    // Legacy single-file room → create 1-file share
    if (method === "POST" && url.pathname === "/api/rooms") {
      const fileName = decodeURIComponent(
        String(req.headers["x-file-name"] || "dosya"),
      ).slice(0, 180);
      const mime = String(req.headers["x-file-type"] || "application/octet-stream");
      const share = await store.createShare(fileName);
      await store.addFile(share, fileName, req, mime);
      await store.finalize(share);
      sendJson(res, 201, {
        code: share.code,
        fileName,
        size: store.publicShare(share).totalSize,
        mime,
        expiresInSec: TTL_MS / 1000,
        urls: lanIPs().map((ip) => `http://${ip}:${PORT}`),
      });
      return;
    }

    if (method === "GET" && url.pathname === "/api/rooms") {
      sendJson(res, 200, {
        rooms: store.list().map((s) => ({
          code: s.code,
          fileName: s.title,
          size: s.totalSize,
          mime: "application/octet-stream",
          created: s.created,
          ageSec: s.ageSec,
        })),
      });
      return;
    }

    const roomMatch = url.pathname.match(/^\/api\/rooms\/([^/]+)(?:\/(file))?$/);
    if (roomMatch) {
      const share = store.get(decodeURIComponent(roomMatch[1] || ""));
      if (!share) {
        sendJson(res, 404, { error: "Oda bulunamadı veya süresi doldu" });
        return;
      }
      if (method === "GET" && !roomMatch[2]) {
        const pub = store.publicShare(share);
        sendJson(res, 200, {
          code: pub.code,
          fileName: pub.title,
          size: pub.totalSize,
          mime: "application/octet-stream",
          created: pub.created,
          ageSec: pub.ageSec,
        });
        return;
      }
      if (method === "GET" && roomMatch[2] === "file") {
        const entries = store.buildTree(share, "");
        const firstFile = entries.find((e) => e.type === "file");
        if (!firstFile) {
          sendJson(res, 404, { error: "Dosya yok" });
          return;
        }
        const { meta, normalized, stream } = store.openFile(share, firstFile.path);
        res.writeHead(200, {
          "Content-Type": meta.mime,
          "Content-Length": meta.size,
          "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(normalized.split("/").pop() || "dosya")}`,
          "Cache-Control": "no-store",
          "Access-Control-Allow-Origin": "*",
          "X-Room-Code": share.code,
          "X-File-Name": encodeURIComponent(normalized.split("/").pop() || "dosya"),
        });
        stream.pipe(res);
        return;
      }
      if (method === "DELETE") {
        await store.removeShare(share);
        sendJson(res, 200, { ok: true });
        return;
      }
    }

    if (method === "GET") {
      await serveStatic(req, res, url.pathname);
      return;
    }

    sendJson(res, 404, { error: "Not found" });
  } catch (err) {
    sendJson(res, 500, {
      error: err instanceof Error ? err.message : "Sunucu hatası",
    });
  }
});

server.listen(PORT, "0.0.0.0", () => {
  const ips = lanIPs();
  console.log("\n=== Sun-Share · Ortak alan ===");
  console.log(`Yerel:  http://127.0.0.1:${PORT}`);
  for (const ip of ips) console.log(`Ağ:    http://${ip}:${PORT}`);
  console.log("Gezgin → seç → Paylaş → toka kodu / Paylaşılan Klasörler\n");
  startBeacon();
});
