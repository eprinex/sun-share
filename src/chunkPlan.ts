/** Upload chunk sizing. Android CapacitorHttp still base64-bound; prefer native URI upload. */
export const UPLOAD_CHUNK_ANDROID = 2 * 1024 * 1024;
export const UPLOAD_CHUNK_DESKTOP = 16 * 1024 * 1024;
/** @deprecated use uploadChunkSize() */
export const UPLOAD_CHUNK = UPLOAD_CHUNK_ANDROID;

export type ChunkPlan = {
  start: number;
  end: number;
  append: boolean;
};

export function uploadChunkSize(nativeAndroid: boolean): number {
  return nativeAndroid ? UPLOAD_CHUNK_ANDROID : UPLOAD_CHUNK_DESKTOP;
}

export function sliceForUpload(
  file: Blob,
  start: number,
  end: number,
  fileName: string,
  mime: string,
): File {
  const type = mime || file.type || "application/octet-stream";
  const name = String(fileName || "file").split("/").pop() || "file";
  // CapacitorHttp only treats File as binary; raw Blob slices become JSON garbage.
  return new File([file.slice(start, end)], name, { type });
}

export function planChunks(size: number, chunkSize = UPLOAD_CHUNK): ChunkPlan[] {
  const total = Math.max(0, Number(size) || 0);
  const cap = Math.max(64 * 1024, Number(chunkSize) || UPLOAD_CHUNK);
  if (total === 0) return [{ start: 0, end: 0, append: false }];
  const out: ChunkPlan[] = [];
  let start = 0;
  while (start < total) {
    const end = Math.min(start + cap, total);
    out.push({ start, end, append: start > 0 });
    start = end;
  }
  return out;
}

export function chunkPutUrl(
  filesUrl: string,
  relativePath: string,
  chunk: ChunkPlan,
  totalSize: number,
): string {
  const u = new URL(filesUrl, "http://sunshare.local");
  u.searchParams.set("path", relativePath);
  u.searchParams.set("offset", String(chunk.start));
  u.searchParams.set("total", String(totalSize));
  if (chunk.append) u.searchParams.set("append", "1");
  if (/^https?:/i.test(filesUrl)) return u.toString();
  return `${u.pathname}${u.search}`;
}
