import { apiUrl, getApiBase } from "./apiBase";
import { discoverDevices, loadCachedDevices, type LanDevice } from "./discovery";

export type ServerInfo = {
  name: string;
  deviceId?: string;
  deviceName?: string;
  port: number;
  ips: string[];
  urls: string[];
  maxBytes: number;
  shareTtlSec: number;
  activeShares: number;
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
  if (!peers.length || opts?.rescan) {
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
): Promise<ShareSummary> {
  const url = baseUrl
    ? withBase(baseUrl, "/api/shares")
    : apiUrl("/api/shares");
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title }),
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(err?.error || "Paylaşım açılamadı");
  }
  return (await res.json()) as ShareSummary;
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
  await new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    xhr.setRequestHeader("X-Relative-Path", relativePath);
    xhr.setRequestHeader("X-File-Type", mime || "application/octet-stream");
    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable && onProgress) onProgress(ev.loaded / ev.total);
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve();
      else reject(new Error(`Yükleme hatası HTTP ${xhr.status}`));
    };
    xhr.onerror = () => reject(new Error("Yükleme ağı hatası"));
    xhr.send(file);
  });
}

export async function finalizeShare(
  shareId: string,
  baseUrl = getApiBase(),
): Promise<ShareSummary> {
  const url = baseUrl
    ? withBase(baseUrl, `/api/shares/${encodeURIComponent(shareId)}/finalize`)
    : apiUrl(`/api/shares/${encodeURIComponent(shareId)}/finalize`);
  const res = await fetch(url, { method: "POST" });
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
    { method: "DELETE" },
  );
  if (!res.ok) throw new Error("Paylaşım silinemedi");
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
