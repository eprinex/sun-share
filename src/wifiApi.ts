export type ServerInfo = {
  name: string;
  port: number;
  ips: string[];
  urls: string[];
  maxBytes: number;
  roomTtlSec: number;
  activeRooms: number;
};

export type RoomInfo = {
  code: string;
  fileName: string;
  size: number;
  mime: string;
  created: number;
  ageSec: number;
};

export type CreateRoomResult = {
  code: string;
  fileName: string;
  size: number;
  mime: string;
  expiresInSec: number;
  urls: string[];
};

export async function fetchInfo(): Promise<ServerInfo> {
  const res = await fetch("/api/info");
  if (!res.ok) throw new Error("Wi‑Fi sunucusuna bağlanılamadı. npm run wifi ile açın.");
  return (await res.json()) as ServerInfo;
}

export async function listRooms(): Promise<RoomInfo[]> {
  const res = await fetch("/api/rooms");
  if (!res.ok) throw new Error("Oda listesi alınamadı");
  const data = (await res.json()) as { rooms: RoomInfo[] };
  return data.rooms;
}

export async function createRoom(
  file: File,
  onProgress?: (ratio: number) => void,
): Promise<CreateRoomResult> {
  // XMLHttpRequest gives upload progress; fetch does not for uploads reliably.
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/rooms");
    xhr.setRequestHeader("X-File-Name", encodeURIComponent(file.name || "dosya"));
    xhr.setRequestHeader("X-File-Type", file.type || "application/octet-stream");
    xhr.setRequestHeader("X-File-Size", String(file.size));
    xhr.responseType = "json";
    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable && onProgress) onProgress(ev.loaded / ev.total);
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve(xhr.response as CreateRoomResult);
      } else {
        const err = (xhr.response && xhr.response.error) || `HTTP ${xhr.status}`;
        reject(new Error(String(err)));
      }
    };
    xhr.onerror = () => reject(new Error("Yükleme ağı hatası"));
    xhr.send(file);
  });
}

export async function getRoom(code: string): Promise<RoomInfo> {
  const res = await fetch(`/api/rooms/${encodeURIComponent(code.toUpperCase())}`);
  if (!res.ok) {
    const data = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(data?.error || "Oda bulunamadı");
  }
  return (await res.json()) as RoomInfo;
}

export async function downloadRoom(
  code: string,
  onProgress?: (ratio: number, loaded: number, total: number) => void,
): Promise<{ blob: Blob; fileName: string; mime: string }> {
  const res = await fetch(`/api/rooms/${encodeURIComponent(code.toUpperCase())}/file`);
  if (!res.ok) {
    const data = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(data?.error || "İndirme başarısız");
  }
  const total = Number(res.headers.get("Content-Length") || 0);
  const fileName = decodeURIComponent(
    res.headers.get("X-File-Name") || "indirilen",
  );
  const mime = res.headers.get("Content-Type") || "application/octet-stream";

  if (!res.body) {
    const blob = await res.blob();
    onProgress?.(1, blob.size, blob.size);
    return { blob, fileName, mime };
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
  const blob = new Blob(chunks as BlobPart[], { type: mime });
  onProgress?.(1, loaded, total || loaded);
  return { blob, fileName, mime };
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatSpeed(bytesPerSec: number): string {
  if (!Number.isFinite(bytesPerSec) || bytesPerSec <= 0) return "—";
  if (bytesPerSec < 1024) return `${bytesPerSec.toFixed(0)} B/sn`;
  if (bytesPerSec < 1024 * 1024) return `${(bytesPerSec / 1024).toFixed(1)} KB/sn`;
  return `${(bytesPerSec / (1024 * 1024)).toFixed(2)} MB/sn`;
}
