import path from "node:path";
import { createReadStream, createWriteStream } from "node:fs";
import {
  mkdir,
  unlink,
  stat,
  rm,
  readdir,
  readFile,
  writeFile,
} from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import { randomBytes } from "node:crypto";

const WORDS = [
  "MAVI",
  "KULE",
  "ATES",
  "DALGA",
  "METEOR",
  "HIZLI",
  "KOD",
  "KALE",
  "RUZGAR",
  "YILDIZ",
  "NEHIR",
  "BULUT",
  "TITAN",
  "ORBIT",
  "PULSE",
  "NOVA",
];

/**
 * @typedef {{
 *  size: number,
 *  mime: string,
 * }} FileMeta
 *
 * @typedef {{
 *  id: string,
 *  code: string,
 *  title: string,
 *  created: number,
 *  expiresAt: number | null,
 *  rootDir: string,
 *  files: Map<string, FileMeta>,
 *  finalized: boolean,
 * }} Share
 */

export function createShareStore(tmpRoot, ttlMs) {
  /** @type {Map<string, Share>} */
  const byCode = new Map();
  /** @type {Map<string, Share>} */
  const byId = new Map();

  function makeCode() {
    for (let i = 0; i < 30; i++) {
      const word = WORDS[randomBytes(1)[0] % WORDS.length];
      const num = (randomBytes(1)[0] % 90) + 10;
      const code = `${word}${num}`;
      if (!byCode.has(code)) return code;
    }
    return randomBytes(3).toString("hex").toUpperCase();
  }

  function makeId() {
    return randomBytes(8).toString("hex");
  }

  function normalizeRel(rel) {
    const clean = String(rel || "")
      .replaceAll("\\", "/")
      .replace(/^\/+/, "");
    if (!clean || clean.includes("\0")) throw new Error("Geçersiz yol");
    const parts = clean.split("/").filter(Boolean);
    if (parts.some((p) => p === ".." || p === ".")) {
      throw new Error("Path traversal engellendi");
    }
    return parts.join("/");
  }

  function safeJoin(root, rel) {
    const normalized = normalizeRel(rel);
    const full = path.normalize(path.join(root, normalized));
    if (!full.startsWith(path.normalize(root + path.sep)) && full !== path.normalize(root)) {
      throw new Error("Path traversal engellendi");
    }
    return { full, normalized };
  }

  function publicShare(share) {
    let totalSize = 0;
    for (const f of share.files.values()) totalSize += f.size;
    return {
      id: share.id,
      code: share.code,
      title: share.title,
      created: share.created,
      expiresAt: share.expiresAt,
      fileCount: share.files.size,
      totalSize,
      finalized: share.finalized,
      ageSec: Math.round((Date.now() - share.created) / 1000),
    };
  }

  function get(codeOrId) {
    const key = String(codeOrId || "").toUpperCase();
    return byCode.get(key) || byId.get(String(codeOrId || "")) || null;
  }

  async function createShare(title, ttl = ttlMs) {
    const id = makeId();
    const code = makeCode();
    const rootDir = path.join(tmpRoot, "shares", id);
    await mkdir(rootDir, { recursive: true });
    /** @type {Share} */
    const share = {
      id,
      code,
      title: String(title || "Paylaşım").slice(0, 120),
      created: Date.now(),
      expiresAt: ttl ? Date.now() + ttl : null,
      rootDir,
      files: new Map(),
      finalized: false,
    };
    byId.set(id, share);
    byCode.set(code, share);
    await persistMeta(share);
    return share;
  }

  async function persistMeta(share) {
    const meta = {
      id: share.id,
      code: share.code,
      title: share.title,
      created: share.created,
      expiresAt: share.expiresAt,
      finalized: share.finalized,
      files: Object.fromEntries(share.files),
    };
    await writeFile(
      path.join(share.rootDir, "share.json"),
      JSON.stringify(meta, null, 2),
      "utf8",
    );
  }

  async function addFile(share, relativePath, req, mime, opts = {}) {
    const append = Boolean(opts.append);
    const offset = Number(opts.offset) || 0;
    const incoming = Number(opts.size) || 0;
    const maxBytes = Number(opts.maxBytes) || 0;
    const { full, normalized } = safeJoin(share.rootDir, relativePath);
    await mkdir(path.dirname(full), { recursive: true });

    let existing = 0;
    try {
      existing = (await stat(full)).size;
    } catch {
      existing = 0;
    }

    const writeAt = append || offset > 0 ? offset || existing : 0;
    const projected = Math.max(existing, writeAt + incoming);
    if (maxBytes && incoming && projected > maxBytes) {
      const err = new Error("Dosya çok büyük");
      err.statusCode = 413;
      throw err;
    }

    const flags = writeAt > 0 ? "r+" : "w";
    if (flags === "r+" && existing === 0) {
      await writeFile(full, "");
    }
    await pipeline(req, createWriteStream(full, { flags, start: writeAt }));
    const st = await stat(full);
    share.files.set(normalized, {
      size: st.size,
      mime: mime || "application/octet-stream",
    });
    await persistMeta(share);
    return { path: normalized, size: st.size };
  }

  async function finalize(share) {
    share.finalized = true;
    await persistMeta(share);
  }

  async function removeShare(share) {
    byCode.delete(share.code);
    byId.delete(share.id);
    await rm(share.rootDir, { recursive: true, force: true });
  }

  function buildTree(share, dir = "") {
    const prefix = dir ? dir.replace(/\/$/, "") + "/" : "";
    /** @type {Map<string, any>} */
    const dirs = new Map();
    /** @type {any[]} */
    const files = [];

    for (const [rel, meta] of share.files) {
      if (prefix && !rel.startsWith(prefix)) continue;
      const rest = prefix ? rel.slice(prefix.length) : rel;
      if (!rest) continue;
      const slash = rest.indexOf("/");
      if (slash === -1) {
        files.push({
          name: rest,
          path: rel,
          type: "file",
          size: meta.size,
          mime: meta.mime,
        });
      } else {
        const name = rest.slice(0, slash);
        if (!dirs.has(name)) {
          dirs.set(name, {
            name,
            path: prefix + name,
            type: "dir",
          });
        }
      }
    }

    return [...dirs.values(), ...files].sort((a, b) => {
      if (a.type !== b.type) return a.type === "dir" ? -1 : 1;
      return a.name.localeCompare(b.name, "tr");
    });
  }

  function openFile(share, relativePath) {
    const { full, normalized } = safeJoin(share.rootDir, relativePath);
    const meta = share.files.get(normalized);
    if (!meta) throw new Error("Dosya bulunamadı");
    return { full, normalized, meta, stream: createReadStream(full) };
  }

  async function cleanupExpired() {
    const now = Date.now();
    for (const share of [...byCode.values()]) {
      if (share.expiresAt && now > share.expiresAt) {
        await removeShare(share).catch(() => undefined);
      }
    }
  }

  async function loadExisting() {
    const sharesRoot = path.join(tmpRoot, "shares");
    await mkdir(sharesRoot, { recursive: true });
    let ids = [];
    try {
      ids = await readdir(sharesRoot);
    } catch {
      return;
    }
    for (const id of ids) {
      try {
        const metaPath = path.join(sharesRoot, id, "share.json");
        const raw = JSON.parse(await readFile(metaPath, "utf8"));
        if (raw.expiresAt && Date.now() > raw.expiresAt) {
          await rm(path.join(sharesRoot, id), { recursive: true, force: true });
          continue;
        }
        /** @type {Share} */
        const share = {
          id: raw.id,
          code: raw.code,
          title: raw.title,
          created: raw.created,
          expiresAt: raw.expiresAt,
          rootDir: path.join(sharesRoot, id),
          files: new Map(Object.entries(raw.files || {})),
          finalized: Boolean(raw.finalized),
        };
        byId.set(share.id, share);
        byCode.set(share.code, share);
      } catch {
        /* skip broken */
      }
    }
  }

  return {
    createShare,
    addFile,
    finalize,
    removeShare,
    get,
    publicShare,
    buildTree,
    openFile,
    cleanupExpired,
    loadExisting,
    list: () =>
      [...byCode.values()]
        .filter((s) => s.finalized)
        .sort((a, b) => b.created - a.created)
        .map(publicShare),
  };
}
