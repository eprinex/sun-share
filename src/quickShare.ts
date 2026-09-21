import {
  createShare,
  finalizeShare,
  formatBytes,
  pinHeaders,
  shareFilesPutUrl,
  uploadShareFile,
} from "./shareApi";
import { resolveShareHost, type ShareTarget } from "./shareHost";
import { TransferMeter } from "./transferStats";
import {
  isAndroidNative,
  pickNativeFiles,
  uploadNativeUri,
  type NativePickedFile,
} from "./native";

export type UploadItem = {
  path: string;
  file: File;
  mime: string;
  size: number;
};

export type PublishOpts = {
  ttlSec?: number;
  signal?: AbortSignal;
};

export async function publishFiles(
  items: UploadItem[],
  title: string,
  target: ShareTarget,
  onProgress?: (ratio: number, label: string) => void,
  opts: PublishOpts = {},
): Promise<{ code: string; title: string; fileCount: number; totalSize: number }> {
  if (!items.length) throw new Error("Gönderilecek dosya yok");

  onProgress?.(0.02, "PC’ye bağlanılıyor…");
  const host = await resolveShareHost(target);
  onProgress?.(0.05, "Paylaşım açılıyor…");
  const share = await createShare(title, host, opts.ttlSec);

  const totalBytes = items.reduce((s, i) => s + i.size, 0);
  const meter = new TransferMeter();
  meter.begin();
  let uploaded = 0;
  let done = 0;

  for (const item of items) {
    if (opts.signal?.aborted) throw new Error("İptal edildi");
    let attempt = 0;
    for (;;) {
      attempt += 1;
      try {
        await uploadShareFile(
          share.id,
          item.path,
          item.file,
          item.mime,
          (r) => {
            const current = uploaded + item.size * r;
            meter.update(current);
            const ratio = 0.05 + 0.9 * (totalBytes ? current / totalBytes : 0);
            onProgress?.(
              ratio,
              `Gönderiliyor ${done + 1}/${items.length} · %${Math.round(ratio * 100)} · ${meter.label(totalBytes)}`,
            );
          },
          host,
        );
        break;
      } catch (err) {
        if (opts.signal?.aborted) throw new Error("İptal edildi");
        if (attempt >= 3) throw err;
        onProgress?.(0.05 + 0.9 * (uploaded / (totalBytes || 1)), `Bağlantı koptu, yeniden deneniyor (${attempt}/3)…`);
        await new Promise((r) => setTimeout(r, 800 * attempt));
      }
    }
    uploaded += item.size;
    done += 1;
  }

  const finalized = await finalizeShare(share.id, host);
  onProgress?.(1, "Gönderildi");
  return {
    code: finalized.code,
    title: finalized.title,
    fileCount: finalized.fileCount,
    totalSize: finalized.totalSize,
  };
}

/** Android: native picker + binary stream upload (Wi‑Fi tavanına yakın). */
export async function publishNativePicked(
  files: NativePickedFile[],
  title: string,
  target: ShareTarget,
  onProgress?: (ratio: number, label: string) => void,
  opts: PublishOpts = {},
): Promise<{ code: string; title: string; fileCount: number; totalSize: number }> {
  if (!files.length) throw new Error("Gönderilecek dosya yok");
  onProgress?.(0.02, "PC’ye bağlanılıyor…");
  const host = await resolveShareHost(target);
  onProgress?.(0.05, "Paylaşım açılıyor…");
  const share = await createShare(title, host, opts.ttlSec);

  const totalBytes = files.reduce((s, f) => s + Math.max(0, Number(f.size) || 0), 0);
  const meter = new TransferMeter();
  meter.begin();
  let uploaded = 0;
  let done = 0;

  for (const file of files) {
    if (opts.signal?.aborted) throw new Error("İptal edildi");
    const path = file.name || `dosya-${done + 1}`;
    const size = Math.max(0, Number(file.size) || 0);
    const putUrl = shareFilesPutUrl(share.id, path, size || 1, host);
    const headers: Record<string, string> = {
      "X-Relative-Path": path,
      "X-File-Type": file.mime || "application/octet-stream",
      "X-Offset": "0",
      ...pinHeaders(),
    };
    let attempt = 0;
    for (;;) {
      attempt += 1;
      try {
        await uploadNativeUri(
          {
            uri: file.uri,
            url: putUrl,
            mime: file.mime,
            size: size > 0 ? size : undefined,
            headers,
          },
          (sent, total) => {
            const fileTotal = total > 0 ? total : size;
            const current = uploaded + sent;
            meter.update(current);
            const ratio =
              0.05 +
              0.9 *
                (totalBytes
                  ? Math.min(current, totalBytes) / totalBytes
                  : sent / Math.max(fileTotal, 1));
            onProgress?.(
              ratio,
              `Hızlı gönderim ${done + 1}/${files.length} · %${Math.round(ratio * 100)} · ${meter.label(totalBytes || fileTotal)}`,
            );
          },
        );
        break;
      } catch (err) {
        if (opts.signal?.aborted) throw new Error("İptal edildi");
        if (attempt >= 3) throw err;
        onProgress?.(
          0.05 + 0.9 * (uploaded / (totalBytes || 1)),
          `Bağlantı koptu, yeniden deneniyor (${attempt}/3)…`,
        );
        await new Promise((r) => setTimeout(r, 800 * attempt));
      }
    }
    uploaded += size;
    done += 1;
  }

  const finalized = await finalizeShare(share.id, host);
  onProgress?.(1, "Gönderildi");
  return {
    code: finalized.code,
    title: finalized.title,
    fileCount: finalized.fileCount,
    totalSize: finalized.totalSize,
  };
}

export async function pickAndPublishNative(
  titleHint: string,
  target: ShareTarget,
  onProgress?: (ratio: number, label: string) => void,
  opts: PublishOpts = {},
): Promise<{ code: string; title: string; fileCount: number; totalSize: number } | null> {
  if (!(await isAndroidNative())) return null;
  const picked = await pickNativeFiles();
  if (!picked || !picked.length) return null;
  const title =
    titleHint ||
    (picked.length === 1 ? picked[0]!.name : `Dosyalar (${picked.length})`);
  return publishNativePicked(picked, title, target, onProgress, opts);
}

export function clipboardToItem(text: string): UploadItem {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const name = `pano-${stamp}.txt`;
  const file = new File([text], name, { type: "text/plain;charset=utf-8" });
  return { path: name, file, mime: "text/plain", size: file.size };
}

export function filesToItems(fileList: FileList | File[]): UploadItem[] {
  const files = Array.from(fileList);
  return files.map((file) => ({
    path: file.name,
    file,
    mime: file.type || "application/octet-stream",
    size: file.size,
  }));
}

export function formatShareDone(result: {
  code: string;
  fileCount: number;
  totalSize: number;
}): string {
  return `${result.code} · ${result.fileCount} dosya · ${formatBytes(result.totalSize)}`;
}
