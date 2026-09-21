import { apiUrl, getApiBase } from "./apiBase";
import {
  planChunks,
  sliceForUpload,
  chunkPutUrl,
  uploadChunkSize,
} from "./chunkPlan";
import {
  loadCachedDevices,
  probeKnownHosts,
  type LanDevice,
} from "./discovery";
import { describeFetchFail } from "./netError";
import { isAndroidNative } from "./native";

export type ServerInfo = {
  name: string;
  version?: string;
  deviceId?: string;
  deviceName?: string;
  port: number;
  ips: string[];
  urls: string[];
  maxBytes: number;
  shareTtlSec: number;
  activeShares: number;
  pinRequired?: boolean;
};

export type ShareSummary = {
  id: string;
  code: string;
  title: string;
  created: number;
  expiresAt: number | null;
  fileCount: number;
  totalSize: number;
  finalized: boolean;
  ageSec: number;
  deviceId?: string;
  deviceName?: string;
  urls?: string[];
};

export type RemoteShare = ShareSummary & {
  deviceId: string;
  deviceName: string;
  baseUrl: string;
};

export type TreeEntry = {
  name: string;
  path: string;
  type: "file" | "dir";
  size?: number;
  mime?: string;
};

function withBase(baseUrl: string, path: string): string {
  const base = baseUrl.replace(/\/$/, "");
  if (!path.startsWith("/")) path = `/${path}`;
  return `${base}${path}`;
}

export function pinHeaders(): Record<string, string> {
  try {
    const raw = JSON.parse(localStorage.getItem("sunshare.settings") || "{}");
    const pin = String(raw.pin || "");
    return pin ? { "X-PIN": pin } : {};
  } catch {
    return {};
  }
}

export type ServerSettings = { version: string; pinRequired: boolean };

export async function getServerSettings(baseUrl: string): Promise<ServerSettings> {
  const res = await fetch(withBase(baseUrl, "/api/settings"));
  if (!res.ok) throw new Error("Ayarlar alınamadı");
  return (await res.json()) as ServerSettings;
}

export async function setServerPin(
  baseUrl: string,
  pin: string,
  currentPin: string,
): Promise<void> {
  const res = await fetch(withBase(baseUrl, "/api/settings"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ pin, currentPin }),
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(err?.error || "PIN kaydedilemedi");
  }
}

export async function fetchInfo(baseUrl = getApiBase()): Promise<ServerInfo> {
  const res = await fetch(baseUrl ? withBase(baseUrl, "/api/info") : apiUrl("/api/info"));
  if (!res.ok) throw new Error("Sunucuya bağlanılamadı");
  return (await res.json()) as ServerInfo;
}

export async function listSharesFrom(baseUrl: string): Promise<RemoteShare[]> {
  const res = await fetch(withBase(baseUrl, "/api/shares"));
  if (!res.ok) throw new Error("Paylaşım listesi alınamadı");
  const data = (await res.json()) as {
    deviceId?: string;
    deviceName?: string;
    shares: ShareSummary[];
  };
  return (data.shares || []).map((s) => ({
    ...s,
    deviceId: s.deviceId || data.deviceId || baseUrl,
    deviceName: s.deviceName || data.deviceName || "Cihaz",
    baseUrl,
  }));
}

/** Aggregate shares from all known/discovered LAN devices. */
export async function listAllRemoteShares(
  devices?: LanDevice[],
  opts?: { rescan?: boolean },
): Promise<{ devices: LanDevice[]; shares: RemoteShare[] }> {
  let peers = devices && devices.length ? devices : loadCachedDevices();
  if (!peers.length) {
    peers = await probeKnownHosts();
  }
  if (opts?.rescan) {
    const { discoverDevices } = await import("./discovery");
    peers = await discoverDevices();
  }

  const bases = new Set(peers.map((d) => d.baseUrl));
  const localBase = getApiBase() || "";
  if (localBase) bases.add(localBase.replace(/\/$/, ""));
  if (window.location.port === "8787") {
    bases.add(
      `${window.location.protocol}//${window.location.hostname}:${window.location.port}`,
    );
  }
  bases.add("http://127.0.0.1:8787");

  const shares: RemoteShare[] = [];
  await Promise.all(
    [...bases].map(async (base) => {
      try {
        shares.push(...(await listSharesFrom(base)));
      } catch {
        /* offline peer */
      }
    }),
  );

  // Same host can appear under multiple URLs — one card per share code
  const uniq = new Map<string, RemoteShare>();
  for (const s of shares) {
    const key = s.code.toUpperCase();
    const prev = uniq.get(key);
    if (!prev) {
      uniq.set(key, s);
      continue;
    }
    const prevLocal = /127\.0\.0\.1|localhost/i.test(prev.baseUrl);
    const nextLocal = /127\.0\.0\.1|localhost/i.test(s.baseUrl);
    if (prevLocal && !nextLocal) uniq.set(key, s);
  }

  const list = [...uniq.values()].sort((a, b) => b.created - a.created);
  return { devices: peers, shares: list };
}

export async function createShare(
  title: string,
  baseUrl = getApiBase(),
  ttlSec?: number,
): Promise<ShareSummary> {
  const url = baseUrl
    ? withBase(baseUrl, "/api/shares")
    : apiUrl("/api/shares");
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...pinHeaders() },
      body: JSON.stringify(ttlSec === undefined ? { title } : { title, ttlSec }),
    });
    if (!res.ok) {
      const err = (await res.json().catch(() => null)) as { error?: string } | null;
      throw new Error(err?.error || `Paylaşım açılamadı HTTP ${res.status}`);
    }
    return (await res.json()) as ShareSummary;
  } catch (err) {
    if (err instanceof Error && /Paylaşım|HTTP/.test(err.message)) throw err;
    throw new Error(describeFetchFail(url, err));
  }
}

async function putFileSlice(
  url: string,
  relativePath: string,
  mime: string,
  slice: Blob,
  chunk: { start: number; append: boolean },
  totalSize: number,
): Promise<void> {
  const target = chunkPutUrl(url, relativePath, { ...chunk, end: chunk.start + slice.size }, totalSize);
  const res = await fetch(target, {
    method: "PUT",
    headers: {
      "Content-Type": "application/octet-stream",
      "X-Relative-Path": relativePath,
      "X-File-Type": mime || "application/octet-stream",
      "X-Offset": String(chunk.start),
      ...(chunk.append ? { "X-Append": "1" } : {}),
      ...pinHeaders(),
    },
    body: slice,
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(err?.error || `Yükleme hatası HTTP ${res.status}`);
  }
  await res.arrayBuffer().catch(() => undefined);
}

export async function uploadShareFile(
  shareId: string,
  relativePath: string,
  file: Blob,
  mime: string,
  onProgress?: (ratio: number) => void,
  baseUrl = getApiBase(),
): Promise<void> {
  const url = baseUrl
    ? withBase(baseUrl, `/api/shares/${encodeURIComponent(shareId)}/files`)
    : apiUrl(`/api/shares/${encodeURIComponent(shareId)}/files`);
  const total = file.size || 1;
  const android = await isAndroidNative();
  try {
    // Desktop / Electron: one binary PUT — Wi‑Fi’nin verdiği gerçek tavan.
    if (!android) {
      const whole = sliceForUpload(file, 0, file.size, relativePath, mime);
      await putFileSlice(
        url,
        relativePath,
        mime,
        whole,
        { start: 0, append: false },
        file.size,
      );
      onProgress?.(1);
      return;
    }

    // Android fallback (input File / no content URI): chunked CapacitorHttp.
    // Hâlâ base64 köprüsü var; büyük videolar için native URI yolu tercih edilmeli.
    const chunks = planChunks(file.size, uploadChunkSize(true));
    for (const chunk of chunks) {
      const slice = sliceForUpload(file, chunk.start, chunk.end, relativePath, mime);
      let lastErr: unknown;
      for (let attempt = 1; attempt <= 3; attempt++) {
        try {
          await putFileSlice(
            url,
            relativePath,
            mime,
            slice,
            { start: chunk.start, append: chunk.append },
            file.size,
          );
          lastErr = null;
          break;
        } catch (err) {
          lastErr = err;
          if (attempt >= 3) throw err;
          await new Promise((r) => setTimeout(r, 400 * attempt));
        }
      }
      if (lastErr) throw lastErr;
      onProgress?.(chunk.end / total);
    }
    onProgress?.(1);
  } catch (err) {
    if (err instanceof Error && /Yükleme hatası HTTP/.test(err.message)) throw err;
    throw new Error(describeFetchFail(url, err));
  }
}

/** Android native content:// stream — skips CapacitorHttp base64. */
export function shareFilesPutUrl(
  shareId: string,
  relativePath: string,
  totalSize: number,
  baseUrl = getApiBase(),
): string {
  const filesUrl = baseUrl
    ? withBase(baseUrl, `/api/shares/${encodeURIComponent(shareId)}/files`)
    : apiUrl(`/api/shares/${encodeURIComponent(shareId)}/files`);
  return chunkPutUrl(
    filesUrl,
    relativePath,
    { start: 0, end: totalSize, append: false },
    totalSize,
  );
}

export async function finalizeShare(
  shareId: string,
  baseUrl = getApiBase(),
): Promise<ShareSummary> {
  const url = baseUrl
    ? withBase(baseUrl, `/api/shares/${encodeURIComponent(shareId)}/finalize`)
    : apiUrl(`/api/shares/${encodeURIComponent(shareId)}/finalize`);
  const res = await fetch(url, { method: "POST", headers: pinHeaders() });
  if (!res.ok) throw new Error("Paylaşım tamamlanamadı");
  return (await res.json()) as ShareSummary;
}

export async function getShareTree(
  codeOrId: string,
  dir = "",
  baseUrl: string,
): Promise<TreeEntry[]> {
  const q = dir ? `?path=${encodeURIComponent(dir)}` : "";
  const res = await fetch(
    withBase(baseUrl, `/api/shares/${encodeURIComponent(codeOrId)}/tree${q}`),
  );
  if (!res.ok) throw new Error("Ağaç alınamadı");
  const data = (await res.json()) as { entries: TreeEntry[] };
  return data.entries;
}

export async function removeShare(
  codeOrId: string,
  baseUrl: string,
): Promise<void> {
  const res = await fetch(
    withBase(baseUrl, `/api/shares/${encodeURIComponent(codeOrId)}`),
    { method: "DELETE", headers: pinHeaders() },
  );
  if (!res.ok) throw new Error("Paylaşım silinemedi");
}

export function shareZipUrl(
  codeOrId: string,
  baseUrl: string,
  paths?: string[],
): string {
  const q = paths?.length ? `?paths=${encodeURIComponent(paths.join("\n"))}` : "";
  return withBase(
    baseUrl,
    `/api/shares/${encodeURIComponent(codeOrId)}/zip${q}`,
  );
}

export function shareFileUrl(
  codeOrId: string,
  filePath: string,
  baseUrl: string,
): string {
  return withBase(
    baseUrl,
    `/api/shares/${encodeURIComponent(codeOrId)}/file?path=${encodeURIComponent(filePath)}`,
  );
}

export async function downloadShareFile(
  codeOrId: string,
  filePath: string,
  baseUrl: string,
  onProgress?: (ratio: number, loaded: number, total: number) => void,
): Promise<{ blob: Blob; fileName: string }> {
  const res = await fetch(shareFileUrl(codeOrId, filePath, baseUrl));
  if (!res.ok) throw new Error("İndirme başarısız");
  const total = Number(res.headers.get("Content-Length") || 0);
  const fileName = filePath.split("/").pop() || "dosya";
  if (!res.body) {
    const blob = await res.blob();
    onProgress?.(1, blob.size, blob.size);
    return { blob, fileName };
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      loaded += value.byteLength;
      if (total) onProgress?.(loaded / total, loaded, total);
    }
  }
  return { blob: new Blob(chunks as BlobPart[]), fileName };
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function formatSpeed(bytesPerSec: number): string {
  if (!Number.isFinite(bytesPerSec) || bytesPerSec <= 0) return "—";
  if (bytesPerSec < 1024 * 1024) {
    return `${(bytesPerSec / 1024).toFixed(1)} KB/sn`;
  }
  return `${(bytesPerSec / (1024 * 1024)).toFixed(2)} MB/sn`;
}
