export type SavedFile = {
  fileName: string;
  path?: string;
  uri?: string;
  size?: number;
};

type NativeBridge = {
  beginSave?: (fileName: string) => Promise<{ path: string }>;
  appendSave?: (filePath: string, base64: string) => Promise<void>;
  downloadUrl?: (
    url: string,
    fileName: string,
  ) => Promise<{ path: string; size: number }>;
  openPath?: (path: string) => Promise<void>;
  showInFolder?: (path: string) => Promise<void>;
};

const CHUNK = 1024 * 1024; // 1 MiB chunks if blob fallback needed

function bridge(): NativeBridge {
  return (window as unknown as { kodkopru?: NativeBridge }).kodkopru || {};
}

function safeName(fileName: string): string {
  return (fileName || "dosya").replace(/[<>:"/\\|?*\x00-\x1F]/g, "_");
}

async function sliceToBase64(blob: Blob): Promise<string> {
  const buf = await blob.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let binary = "";
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(binary);
}

async function forEachChunk(
  blob: Blob,
  fn: (base64: string) => Promise<void>,
): Promise<void> {
  let offset = 0;
  while (offset < blob.size) {
    const slice = blob.slice(offset, offset + CHUNK);
    await fn(await sliceToBase64(slice));
    offset += CHUNK;
  }
}

type FsDir = string;

type DirAttempt = {
  directory: FsDir;
  path: string;
  label: string;
};

async function capacitorAttempts(name: string): Promise<DirAttempt[]> {
  const { Directory } = await import("@capacitor/filesystem");
  return [
    {
      directory: Directory.ExternalStorage,
      path: `Download/SunShare/${name}`,
      label: "İndirilenler/SunShare",
    },
    {
      directory: Directory.External,
      path: `SunShare/${name}`,
      label: "Uygulama dosyaları/SunShare",
    },
    {
      directory: Directory.Documents,
      path: `SunShare/${name}`,
      label: "Belgeler/SunShare",
    },
  ];
}

async function deleteQuiet(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  Filesystem: any,
  path: string,
  directory: FsDir,
): Promise<void> {
  try {
    await Filesystem.deleteFile({ path, directory });
  } catch {
    /* ignore */
  }
}

async function downloadViaElectron(
  url: string,
  fileName: string,
  expectedSize?: number,
  onProgress?: (ratio: number, loaded: number, total: number) => void,
): Promise<SavedFile | null> {
  const native = bridge();
  if (!native.downloadUrl) return null;
  onProgress?.(0.05, 0, expectedSize || 0);
  const { path, size } = await native.downloadUrl(url, safeName(fileName));
  if (expectedSize && expectedSize > 0 && size !== expectedSize) {
    throw new Error(
      `Boyut uyuşmadı: beklenen ${expectedSize}, gelen ${size}. Tekrar dene.`,
    );
  }
  onProgress?.(1, size, size);
  return { fileName: safeName(fileName), path, size };
}

/**
 * Stream URL → disk (Electron or Capacitor). No slow "Kaydediliyor" re-encode.
 */
export async function downloadUrlToDevice(
  url: string,
  fileName: string,
  expectedSize?: number,
  onProgress?: (ratio: number, loaded: number, total: number) => void,
): Promise<SavedFile | null> {
  const viaEl = await downloadViaElectron(
    url,
    fileName,
    expectedSize,
    onProgress,
  );
  if (viaEl) return viaEl;

  let isNative = false;
  try {
    const { Capacitor } = await import("@capacitor/core");
    isNative = Capacitor.isNativePlatform();
  } catch {
    return null;
  }
  if (!isNative) return null;

  const { Filesystem } = await import("@capacitor/filesystem");
  try {
    await Filesystem.requestPermissions();
  } catch {
    /* ignore */
  }

  const name = safeName(fileName);
  const attempts = await capacitorAttempts(name);
  let lastErr: unknown;

  for (const attempt of attempts) {
    try {
      await deleteQuiet(Filesystem, attempt.path, attempt.directory);
      try {
        const parent = attempt.path.split("/").slice(0, -1).join("/");
        if (parent) {
          await Filesystem.mkdir({
            path: parent,
            directory: attempt.directory,
            recursive: true,
          });
        }
      } catch {
        /* exists */
      }

      const progressHandle = await Filesystem.addListener(
        "progress",
        (ev: { bytes?: number; contentLength?: number }) => {
          const total = ev.contentLength || expectedSize || 0;
          const loaded = ev.bytes || 0;
          if (total > 0) onProgress?.(loaded / total, loaded, total);
          else onProgress?.(0, loaded, 0);
        },
      );

      try {
        const result = await Filesystem.downloadFile({
          url,
          path: attempt.path,
          directory: attempt.directory,
          progress: true,
          recursive: true,
        });

        const st = await Filesystem.stat({
          path: attempt.path,
          directory: attempt.directory,
        });
        const size = Number(st.size || 0);
        if (expectedSize && expectedSize > 0 && size !== expectedSize) {
          await deleteQuiet(Filesystem, attempt.path, attempt.directory);
          throw new Error(
            `Boyut uyuşmadı: beklenen ${expectedSize}, gelen ${size}. Tekrar dene.`,
          );
        }
        if (size <= 0) throw new Error("İndirilen dosya boş.");

        const uri =
          result.path ||
          (
            await Filesystem.getUri({
              path: attempt.path,
              directory: attempt.directory,
            })
          ).uri;

        onProgress?.(1, size, size);
        return {
          fileName: name,
          path: `${attempt.label}/${name}`,
          uri,
          size,
        };
      } finally {
        progressHandle.remove();
      }
    } catch (err) {
      lastErr = err;
    }
  }

  throw lastErr instanceof Error
    ? lastErr
    : new Error("Dosya diske yazılamadı");
}

async function saveViaElectronBlob(
  blob: Blob,
  fileName: string,
): Promise<SavedFile | null> {
  const native = bridge();
  if (!native.beginSave || !native.appendSave) return null;
  const { path } = await native.beginSave(safeName(fileName));
  await forEachChunk(blob, async (base64) => {
    await native.appendSave!(path, base64);
  });
  return { fileName, path, size: blob.size };
}

async function saveViaCapacitorBlob(
  blob: Blob,
  fileName: string,
): Promise<SavedFile | null> {
  try {
    const { Capacitor } = await import("@capacitor/core");
    if (!Capacitor.isNativePlatform()) return null;
    const { Filesystem } = await import("@capacitor/filesystem");
    const name = safeName(fileName);
    const attempts = await capacitorAttempts(name);

    for (const attempt of attempts) {
      try {
        await deleteQuiet(Filesystem, attempt.path, attempt.directory);
        // Prefer one-shot write under ~12MB; else chunked
        if (blob.size <= 12 * 1024 * 1024) {
          const base64 = await sliceToBase64(blob);
          await Filesystem.writeFile({
            path: attempt.path,
            data: base64,
            directory: attempt.directory,
            recursive: true,
          });
        } else {
          let first = true;
          await forEachChunk(blob, async (base64) => {
            if (first) {
              await Filesystem.writeFile({
                path: attempt.path,
                data: base64,
                directory: attempt.directory,
                recursive: true,
              });
              first = false;
            } else {
              await Filesystem.appendFile({
                path: attempt.path,
                data: base64,
                directory: attempt.directory,
              });
            }
          });
        }
        const st = await Filesystem.stat({
          path: attempt.path,
          directory: attempt.directory,
        });
        const size = Number(st.size || 0);
        if (size !== blob.size) {
          await deleteQuiet(Filesystem, attempt.path, attempt.directory);
          throw new Error(`Kayıt bozuk: ${size} ≠ ${blob.size}`);
        }
        const uri = (
          await Filesystem.getUri({
            path: attempt.path,
            directory: attempt.directory,
          })
        ).uri;
        return {
          fileName: name,
          path: `${attempt.label}/${name}`,
          uri,
          size,
        };
      } catch {
        /* try next */
      }
    }
    return null;
  } catch {
    return null;
  }
}

function saveViaBrowser(blob: Blob, fileName: string): SavedFile {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = safeName(fileName);
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return {
    fileName,
    path: "İndirilenler (sistem)",
    size: blob.size,
  };
}

export async function saveDownload(
  blob: Blob,
  fileName: string,
): Promise<SavedFile> {
  const viaElectron = await saveViaElectronBlob(blob, fileName);
  if (viaElectron) return viaElectron;
  const viaCap = await saveViaCapacitorBlob(blob, fileName);
  if (viaCap) return viaCap;
  return saveViaBrowser(blob, fileName);
}

function mimeFor(name: string): string {
  const lower = name.toLowerCase();
  if (lower.endsWith(".apk")) return "application/vnd.android.package-archive";
  if (lower.endsWith(".pdf")) return "application/pdf";
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".zip")) return "application/zip";
  if (lower.endsWith(".mp4")) return "video/mp4";
  if (lower.endsWith(".txt")) return "text/plain";
  return "application/octet-stream";
}

export async function openSavedFile(saved: SavedFile): Promise<void> {
  const native = bridge();
  if (saved.path && /^[A-Za-z]:[\\/]/.test(saved.path) && native.openPath) {
    await native.openPath(saved.path);
    return;
  }
  const filePath = saved.uri || (saved.path?.startsWith("file:") ? saved.path : "");
  if (!filePath) {
    throw new Error("Dosya yolu yok. İndirilenler → SunShare klasörüne bakın.");
  }
  try {
    const { FileOpener } = await import("@capacitor-community/file-opener");
    await FileOpener.open({
      filePath,
      contentType: mimeFor(saved.fileName),
      openWithDefault: true,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`Açılamadı: ${msg}`);
  }
}

export async function revealSavedFile(saved: SavedFile): Promise<void> {
  const native = bridge();
  if (saved.path && /^[A-Za-z]:[\\/]/.test(saved.path) && native.showInFolder) {
    await native.showInFolder(saved.path);
    return;
  }
  if (saved.uri) {
    await openSavedFile(saved);
    return;
  }
  throw new Error("Konum: İndirilenler → SunShare");
}
