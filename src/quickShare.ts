import {
  createShare,
  finalizeShare,
  formatBytes,
  uploadShareFile,
} from "./shareApi";
import { resolveShareHost, type ShareTarget } from "./shareHost";

export type UploadItem = {
  path: string;
  file: File;
  mime: string;
  size: number;
};

export async function publishFiles(
  items: UploadItem[],
  title: string,
  target: ShareTarget,
  onProgress?: (ratio: number, label: string) => void,
): Promise<{ code: string; title: string; fileCount: number; totalSize: number }> {
  if (!items.length) throw new Error("Gönderilecek dosya yok");

  onProgress?.(0.02, "Hedef bulunuyor…");
  const host = await resolveShareHost(target);
  onProgress?.(0.05, "Paylaşım açılıyor…");
  const share = await createShare(title, host);

  const totalBytes = items.reduce((s, i) => s + i.size, 0);
  let uploaded = 0;
  let done = 0;

  for (const item of items) {
    await uploadShareFile(
      share.id,
      item.path,
      item.file,
      item.mime,
      (r) => {
        const current = uploaded + item.size * r;
        const ratio = 0.05 + 0.9 * (totalBytes ? current / totalBytes : 0);
        onProgress?.(
          ratio,
          `Gönderiliyor ${done + 1}/${items.length} · %${Math.round(ratio * 100)}`,
        );
      },
      host,
    );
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
