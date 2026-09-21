import {
  collectFiles,
  listDir,
  loadFromFileList,
  pickFilesTree,
  totalSize,
  type LocalNode,
} from "./localFs";
import { loadCachedDevices, type LanDevice } from "./discovery";
import { formatBytes } from "./shareApi";
import {
  filesToItems,
  formatShareDone,
  pickAndPublishNative,
  publishFiles,
  type UploadItem,
} from "./quickShare";
import { listShareTargets, type ShareTarget } from "./shareHost";
import { pushHistory, loadHistory } from "./history";
import { pushLog } from "./eventLog";
import { loadSettings } from "./theme";
import { compressPhoto } from "./compress";
import { nativeExtras, isElectron, isAndroidNative } from "./native";
import { showToast } from "./toast";
import { notifyDone } from "./notify";

export type ExplorerCallbacks = {
  onStatus: (text: string) => void;
  onShared: (code: string, title: string) => void;
};

type FavDir = { id: string; name: string; handle: FileSystemDirectoryHandle };

function favDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open("sunshare-fav", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("dirs", { keyPath: "id" });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function favList(): Promise<FavDir[]> {
  try {
    const db = await favDb();
    return await new Promise((resolve) => {
      const out: FavDir[] = [];
      const cur = db.transaction("dirs").objectStore("dirs").openCursor();
      cur.onsuccess = () => {
        if (cur.result) {
          out.push(cur.result.value as FavDir);
          cur.result.continue();
        } else resolve(out);
      };
      cur.onerror = () => resolve([]);
    });
  } catch {
    return [];
  }
}

async function favAdd(name: string, handle: FileSystemDirectoryHandle): Promise<void> {
  const db = await favDb();
  const tx = db.transaction("dirs", "readwrite");
  tx.objectStore("dirs").put({ id: name, name, handle });
}

async function favRemove(id: string): Promise<void> {
  const db = await favDb();
  const tx = db.transaction("dirs", "readwrite");
  tx.objectStore("dirs").delete(id);
}

export class ExplorerController {
  private root: LocalNode | null = null;
  private cwd = "";
  private selected = new Set<string>();
  private listEl: HTMLElement;
  private crumbEl: HTMLElement;
  private metaEl: HTMLElement;
  private shareBtn: HTMLButtonElement;
  private targetEl: HTMLSelectElement;
  private ttlEl: HTMLSelectElement;
  private dirInput: HTMLInputElement;
  private fileInput: HTMLInputElement;
  private photoInput: HTMLInputElement;
  private cameraInput: HTMLInputElement;
  private codeWrap: HTMLElement;
  private codeEl: HTMLElement;
  private shareMeta: HTMLElement;
  private favRow: HTMLElement;
  private devices: LanDevice[] = [];
  private callbacks: ExplorerCallbacks;
  private abort: AbortController | null = null;
  private progressOverlay: HTMLElement | null = null;
  private dragOverlay: HTMLElement | null = null;

  constructor(rootEl: HTMLElement, callbacks: ExplorerCallbacks) {
    this.callbacks = callbacks;
    rootEl.innerHTML = `
      <div class="card">
        <div class="chip-row">
          <button type="button" class="chip" id="ex-photo">🖼️ Galeri</button>
          <button type="button" class="chip" id="ex-camera">📷 Kamera</button>
          <button type="button" class="chip" id="ex-open-files">📄 Dosya</button>
          <button type="button" class="chip" id="ex-open-dir">📁 Klasör</button>
          <button type="button" class="chip hidden" id="ex-shot">🖥️ Ekran görüntüsü</button>
        </div>
        <div class="dropzone" id="ex-drop">
          <div class="dz-icon">☀️</div>
          <div class="dz-title">Dosyaları buraya sürükle</div>
          <div class="dz-sub">veya yukarıdan seç — klasör de olur</div>
        </div>
        <div class="chip-row" id="ex-favs"></div>
      </div>

      <div class="card">
        <div class="crumbs muted" id="ex-crumbs">Kök</div>
        <div class="file-tree" id="ex-list">
          <div class="empty-card">Dosya seç, foto çek ya da sürükle-bırak.</div>
        </div>
        <div class="muted" id="ex-meta">Seçim yok</div>
      </div>

      <div class="card">
        <label class="field-label">
          Kayıt yeri
          <select id="ex-target" class="target-select">
            <option value="network">Ağa — herkes Ortak’tan çeker</option>
          </select>
        </label>
        <label class="field-label">
          Paylaşım süresi
          <select id="ex-ttl" class="target-select">
            <option value="3600">1 saat</option>
            <option value="86400">24 saat</option>
            <option value="604800">7 gün</option>
            <option value="0">Sınırsız</option>
          </select>
        </label>
        <div class="btn-row">
          <button type="button" class="btn primary" id="ex-share" disabled>Gönder</button>
        </div>
        <div class="code-hero hidden card" id="ex-code-wrap" style="text-align:center">
          <div class="muted">Paylaşım kodu</div>
          <div class="code-value" id="ex-code" style="font-family:Sora;font-size:1.8rem;font-weight:800">————</div>
          <div class="muted" id="ex-share-meta"></div>
        </div>
      </div>

      <input type="file" id="ex-dir-input" webkitdirectory multiple class="hidden" />
      <input type="file" id="ex-file-input" multiple class="hidden" />
      <input type="file" id="ex-photo-input" accept="image/*" multiple class="hidden" />
      <input type="file" id="ex-camera-input" accept="image/*" capture="environment" class="hidden" />
    `;

    this.listEl = rootEl.querySelector("#ex-list")!;
    this.crumbEl = rootEl.querySelector("#ex-crumbs")!;
    this.metaEl = rootEl.querySelector("#ex-meta")!;
    this.shareBtn = rootEl.querySelector("#ex-share")!;
    this.targetEl = rootEl.querySelector("#ex-target")!;
    this.ttlEl = rootEl.querySelector("#ex-ttl")!;
    this.dirInput = rootEl.querySelector("#ex-dir-input")!;
    this.fileInput = rootEl.querySelector("#ex-file-input")!;
    this.photoInput = rootEl.querySelector("#ex-photo-input")!;
    this.cameraInput = rootEl.querySelector("#ex-camera-input")!;
    this.codeWrap = rootEl.querySelector("#ex-code-wrap")!;
    this.codeEl = rootEl.querySelector("#ex-code")!;
    this.shareMeta = rootEl.querySelector("#ex-share-meta")!;
    this.favRow = rootEl.querySelector("#ex-favs")!;

    this.ttlEl.value = String(loadSettings().ttlSec);

    rootEl.querySelector("#ex-open-dir")!.addEventListener("click", () => void this.openDir());
    rootEl.querySelector("#ex-open-files")!.addEventListener("click", () => void this.openFiles());
    rootEl.querySelector("#ex-photo")!.addEventListener("click", () => this.photoInput.click());
    rootEl.querySelector("#ex-camera")!.addEventListener("click", () => this.cameraInput.click());
    this.shareBtn.addEventListener("click", () => void this.shareSelected());
    this.dirInput.addEventListener("change", () => void this.fromDirInput());
    this.fileInput.addEventListener("change", () => void this.fromFileInput());
    this.photoInput.addEventListener("change", () => void this.fromPhotoInput(this.photoInput));
    this.cameraInput.addEventListener("change", () => void this.fromPhotoInput(this.cameraInput));

    const shotBtn = rootEl.querySelector<HTMLButtonElement>("#ex-shot")!;
    if (isElectron() && nativeExtras().screenshot) {
      shotBtn.classList.remove("hidden");
      shotBtn.addEventListener("click", () => void this.shareScreenshot());
    }

    this.installDragDrop(rootEl);
    void this.refreshTargets();
    void this.renderFavs();
    this.renderLastShare();
  }

  destroy(): void {
    this.abort?.abort();
    this.progressOverlay?.remove();
    this.dragOverlay?.remove();
  }

  private renderLastShare(): void {
    const last = loadHistory().find((h) => h.kind === "send" && h.code);
    if (!last?.code) return;
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "chip";
    chip.textContent = `🕘 Son: ${last.code}`;
    chip.title = "Ortak’ta aç";
    chip.addEventListener("click", () => this.callbacks.onShared(last.code!, last.title));
    this.favRow.appendChild(chip);
  }

  private async renderFavs(): Promise<void> {
    const favs = await favList();
    for (const old of this.favRow.querySelectorAll("[data-fav]")) old.remove();
    for (const fav of favs) {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "chip";
      chip.dataset.fav = fav.id;
      chip.textContent = `⭐ ${fav.name}`;
      chip.title = "Aç · çift tık: favoriden çıkar";
      chip.addEventListener("click", () => void this.openFav(fav));
      chip.addEventListener("dblclick", () => void favRemove(fav.id).then(() => this.renderFavs()));
      this.favRow.appendChild(chip);
    }
  }

  private async openFav(fav: FavDir): Promise<void> {
    try {
      const h = fav.handle as FileSystemDirectoryHandle & {
        queryPermission?: (d: { mode: string }) => Promise<string>;
        requestPermission?: (d: { mode: string }) => Promise<string>;
      };
      if (h.queryPermission && (await h.queryPermission({ mode: "read" })) !== "granted") {
        if ((await h.requestPermission?.({ mode: "read" })) !== "granted") {
          showToast("Klasör izni verilmedi");
          return;
        }
      }
      const root = await treeFromHandle(fav.handle);
      this.setRoot(root);
      showToast(`⭐ ${fav.name} açıldı`);
    } catch {
      showToast("Klasör açılamadı");
    }
  }

  private installDragDrop(rootEl: HTMLElement): void {
    const drop = rootEl.querySelector("#ex-drop")!;
    drop.addEventListener("click", () => void this.openFiles());
    let depth = 0;
    const show = () => {
      if (this.dragOverlay) return;
      this.dragOverlay = document.createElement("div");
      this.dragOverlay.className = "drag-overlay";
      this.dragOverlay.textContent = "Bırak → yükle";
      document.body.appendChild(this.dragOverlay);
    };
    const hide = () => {
      this.dragOverlay?.remove();
      this.dragOverlay = null;
    };
    window.addEventListener("dragenter", (e) => {
      e.preventDefault();
      depth += 1;
      show();
    });
    window.addEventListener("dragover", (e) => e.preventDefault());
    window.addEventListener("dragleave", () => {
      depth = Math.max(0, depth - 1);
      if (!depth) hide();
    });
    window.addEventListener("drop", (e) => {
      e.preventDefault();
      depth = 0;
      hide();
      const files = e.dataTransfer?.files;
      if (files?.length) void this.fromDropped(files);
    });
  }

  private async fromDropped(files: FileList): Promise<void> {
    this.setRoot(await loadFromFileList(files));
  }

  private currentTarget(): ShareTarget {
    const v = this.targetEl.value;
    if (v === "network" || !v) return { kind: "network" };
    const device = this.devices.find((d) => d.deviceId === v || d.baseUrl === v);
    if (!device) return { kind: "network" };
    return { kind: "device", device };
  }

  private async refreshTargets(): Promise<void> {
    this.devices = await listShareTargets();
    if (!this.devices.length) this.devices = loadCachedDevices();
    const prefer = sessionStorage.getItem("sunshare.preferDevice") || "";
    const opts = [
      `<option value="network">Ağa — herkes Ortak’tan çeker</option>`,
      ...this.devices.map(
        (d) =>
          `<option value="${escapeAttr(d.deviceId)}" ${d.deviceId === prefer ? "selected" : ""}>Cihaza: ${escapeHtml(d.deviceName)} (${escapeHtml(d.baseUrl.replace(/^https?:\/\//, ""))})</option>`,
      ),
    ];
    this.targetEl.innerHTML = opts.join("");
    if (prefer) sessionStorage.removeItem("sunshare.preferDevice");
  }

  private async openDir(): Promise<void> {
    try {
      const w = window as Window & {
        showDirectoryPicker?: () => Promise<FileSystemDirectoryHandle>;
      };
      if (w.showDirectoryPicker) {
        const handle = await w.showDirectoryPicker();
        const root = await treeFromHandle(handle);
        this.setRoot(root);
        await favAdd(handle.name, handle);
        await this.renderFavs();
        return;
      }
    } catch {
      /* iptal */
    }
    this.dirInput.click();
  }

  private async openFiles(): Promise<void> {
    // Android: native document picker + binary stream (skips CapacitorHttp base64 ~1.5 MB/s cap).
    if (await isAndroidNative()) {
      await this.publishNativeFast();
      return;
    }
    try {
      const tree = await pickFilesTree();
      if (tree) {
        this.setRoot(tree);
        return;
      }
    } catch {
      /* iptal */
    }
    this.fileInput.click();
  }

  private async publishNativeFast(): Promise<void> {
    this.shareBtn.disabled = true;
    await this.refreshTargets();
    const target = this.currentTarget();
    const settings = loadSettings();
    const progress = this.showProgress();
    try {
      progress.set(0.02, "Dosya seç (hızlı gönderim)…");
      const result = await pickAndPublishNative(
        "",
        target,
        (ratio, label) => progress.set(ratio, label),
        { ttlSec: settings.ttlSec, signal: this.abort?.signal },
      );
      if (!result) {
        progress.close();
        this.callbacks.onStatus("İptal edildi");
        return;
      }
      progress.set(1, "Gönderildi");
      this.codeWrap.classList.remove("hidden");
      this.codeEl.textContent = result.code;
      this.shareMeta.innerHTML = `
        <div><strong>${escapeHtml(result.title)}</strong></div>
        <div>${escapeHtml(formatShareDone(result))}</div>
      `;
      this.callbacks.onShared(result.code, result.title);
      this.callbacks.onStatus(`Gönderildi · ${formatShareDone(result)}`);
      pushHistory({
        kind: "send",
        title: result.title,
        detail: formatShareDone(result),
        code: result.code,
      });
      notifyDone("Sun-Share", `${result.title} gönderildi · ${result.code}`);
      showToast("Hızlı gönderim tamam");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Gönderilemedi";
      pushLog("error", `Native gönderim: ${msg}`);
      this.callbacks.onStatus(msg);
      showToast(msg);
    } finally {
      progress.close();
      this.shareBtn.disabled = false;
    }
  }

  private async fromDirInput(): Promise<void> {
    if (!this.dirInput.files?.length) return;
    this.setRoot(await loadFromFileList(this.dirInput.files));
    this.dirInput.value = "";
  }

  private async fromFileInput(): Promise<void> {
    if (!this.fileInput.files?.length) return;
    this.setRoot(await loadFromFileList(this.fileInput.files));
    this.fileInput.value = "";
  }

  private async fromPhotoInput(input: HTMLInputElement): Promise<void> {
    if (!input.files?.length) return;
    const items = filesToItems(input.files);
    input.value = "";
    const title =
      items.length === 1 ? items[0]!.file.name : `Fotoğraflar (${items.length})`;
    await this.publish(items, title);
  }

  private async shareScreenshot(): Promise<void> {
    const native = nativeExtras();
    if (!native.screenshot) return;
    try {
      this.callbacks.onStatus("Ekran görüntüsü alınıyor…");
      const shot = await native.screenshot();
      const name = shot.path.split(/[\\/]/).pop() || `ekran-${Date.now()}.png`;
      if (!shot.base64) {
        showToast(`Kaydedildi: ${shot.path}`);
        pushHistory({ kind: "send", title: name, detail: shot.path, path: shot.path });
        return;
      }
      const bin = atob(shot.base64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const file = new File([bytes], name, { type: "image/png" });
      await this.publish(filesToItems([file]), name);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Ekran görüntüsü alınamadı";
      pushLog("error", `Ekran görüntüsü: ${msg}`);
      this.callbacks.onStatus(msg);
    }
  }

  private setRoot(root: LocalNode): void {
    this.root = root;
    this.cwd = "";
    this.selected.clear();
    this.render();
    this.callbacks.onStatus(
      root.name && root.name !== "Kök" ? `Açıldı: ${root.name}` : "Dosyalar yüklendi.",
    );
  }

  private render(): void {
    if (!this.root) return;
    const entries = listDir(this.root, this.cwd);
    this.crumbEl.innerHTML = this.renderCrumbs();
    if (!entries.length) {
      this.listEl.innerHTML = `<div class="empty-card">Bu klasör boş.</div>`;
    } else {
      this.listEl.innerHTML = entries
        .map((n) => {
          const checked = this.selected.has(n.path) ? "checked" : "";
          const size = n.type === "file" ? formatBytes(n.size) : "";
          const icon = n.type === "dir" ? "📁" : iconFor(n.mime);
          return `
            <div class="tree-row selectable ${this.selected.has(n.path) ? "selected" : ""}" data-path="${escapeAttr(n.path)}">
              <input type="checkbox" data-sel="${escapeAttr(n.path)}" ${checked} />
              <button type="button" class="btn ghost btn-mini" data-open="${escapeAttr(n.path)}" data-type="${n.type}" style="flex:1;justify-content:flex-start;display:flex;gap:0.5rem;border:none">
                <span>${icon}</span>
                <span class="tree-name">${escapeHtml(n.name)}</span>
                <span class="tree-meta">${size}</span>
              </button>
            </div>`;
        })
        .join("");
    }

    for (const cb of this.listEl.querySelectorAll<HTMLInputElement>("input[data-sel]")) {
      cb.addEventListener("change", () => {
        const p = cb.dataset.sel || "";
        if (cb.checked) this.selected.add(p);
        else this.selected.delete(p);
        this.render();
      });
    }
    for (const btn of this.listEl.querySelectorAll<HTMLButtonElement>("button[data-open]")) {
      btn.addEventListener("click", () => {
        if (btn.dataset.type === "dir") {
          this.cwd = btn.dataset.open || "";
          this.render();
        } else {
          const p = btn.dataset.open || "";
          if (this.selected.has(p)) this.selected.delete(p);
          else this.selected.add(p);
          this.render();
        }
      });
    }
    for (const el of this.crumbEl.querySelectorAll<HTMLButtonElement>("[data-crumb]")) {
      el.addEventListener("click", () => {
        this.cwd = el.dataset.crumb || "";
        this.render();
      });
    }
    this.updateMeta();
  }

  private renderCrumbs(): string {
    const parts = this.cwd.split("/").filter(Boolean);
    let acc = "";
    const bits = [
      `<button type="button" class="chip" data-crumb="">${escapeHtml(this.root?.name || "Kök")}</button>`,
    ];
    for (const part of parts) {
      acc = acc ? `${acc}/${part}` : part;
      bits.push(
        `<button type="button" class="chip" data-crumb="${escapeAttr(acc)}">${escapeHtml(part)}</button>`,
      );
    }
    return bits.join(" ");
  }

  private updateMeta(): void {
    if (!this.root) {
      this.metaEl.textContent = "Seçim yok";
      this.shareBtn.disabled = true;
      return;
    }
    const files = collectFiles(this.root, this.selected);
    const n = this.selected.size;
    this.metaEl.textContent = n
      ? `${n} seçim · ${files.length} dosya · ${formatBytes(totalSize(files))}`
      : "Seçim yok — satırlara dokun";
    this.shareBtn.disabled = files.length === 0;
  }

  private async shareSelected(): Promise<void> {
    if (!this.root) return;
    const files = collectFiles(this.root, this.selected);
    if (!files.length) return;
    const items = files.map((f) => ({
      path: f.path,
      file: f.file,
      mime: f.mime,
      size: f.size,
    }));
    const title =
      this.selected.size === 1
        ? [...this.selected][0]!.split("/").pop() || "Paylaşım"
        : `${this.root.name || "Paylaşım"} (${files.length} dosya)`;
    await this.publish(items, title);
  }

  private showProgress(): { set: (ratio: number, label: string) => void; close: () => void } {
    this.abort = new AbortController();
    this.progressOverlay = document.createElement("div");
    this.progressOverlay.className = "big-progress-overlay";
    this.progressOverlay.innerHTML = `
      <div class="big-progress">
        <div class="bp-percent" id="bp-pct">%0</div>
        <div class="progress-track"><div class="progress-fill" id="bp-fill"></div></div>
        <div class="bp-label" id="bp-label">Hazırlanıyor…</div>
        <button type="button" class="btn danger" id="bp-cancel">İptal</button>
      </div>
    `;
    document.body.appendChild(this.progressOverlay);
    this.progressOverlay.querySelector("#bp-cancel")!.addEventListener("click", () => {
      this.abort?.abort();
    });
    const pct = this.progressOverlay.querySelector<HTMLElement>("#bp-pct")!;
    const fill = this.progressOverlay.querySelector<HTMLElement>("#bp-fill")!;
    const label = this.progressOverlay.querySelector<HTMLElement>("#bp-label")!;
    return {
      set: (ratio, text) => {
        pct.textContent = `%${Math.round(ratio * 100)}`;
        fill.style.width = `${Math.round(ratio * 100)}%`;
        label.textContent = text;
        this.callbacks.onStatus(text);
      },
      close: () => {
        this.progressOverlay?.remove();
        this.progressOverlay = null;
      },
    };
  }

  private async publish(items: UploadItem[], title: string): Promise<void> {
    this.shareBtn.disabled = true;
    await this.refreshTargets();
    const target = this.currentTarget();
    const targetLabel = target.kind === "device" ? target.device.deviceName : "ağ";
    const settings = loadSettings();
    const progress = this.showProgress();

    try {
      let finalItems = items;
      if (settings.compressPhotos) {
        progress.set(0.01, "Fotoğraflar hazırlanıyor…");
        finalItems = await Promise.all(
          items.map(async (item) => {
            const compressed = await compressPhoto(item.file);
            if (compressed === item.file) return item;
            return {
              path: item.path.replace(/\.(png|webp)$/i, ".jpg"),
              file: compressed,
              mime: compressed.type,
              size: compressed.size,
            };
          }),
        );
      }

      const result = await publishFiles(
        finalItems,
        title,
        target,
        (ratio, label) => progress.set(ratio, label),
        { ttlSec: settings.ttlSec, signal: this.abort?.signal },
      );
      progress.set(1, "Gönderildi");
      this.codeWrap.classList.remove("hidden");
      this.codeEl.textContent = result.code;
      this.shareMeta.innerHTML = `
        <div><strong>${escapeHtml(result.title)}</strong></div>
        <div>${escapeHtml(formatShareDone(result))}</div>
        <div>Hedef: ${escapeHtml(targetLabel)} · Ortak’tan çekilir</div>
      `;
      pushLog("ok", `Gönderildi ${result.code} → ${targetLabel}`);
      pushHistory({
        kind: "send",
        title: result.title,
        detail: `${targetLabel} · ${result.code}`,
        code: result.code,
      });
      if (settings.notifyDone) {
        void notifyDone("Sun-Share", `${result.title} gönderildi · ${result.code}`);
      }
      showToast(`Gönderildi · ${result.code}`, {
        label: "Ortak’ta aç",
        onClick: () => this.callbacks.onShared(result.code, result.title),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Gönderim hatası";
      pushLog("error", `Gönder: ${msg}`);
      this.callbacks.onStatus(msg);
      showToast(msg);
    } finally {
      progress.close();
      this.shareBtn.disabled = false;
      this.updateMeta();
    }
  }
}

async function treeFromHandle(dir: FileSystemDirectoryHandle): Promise<LocalNode> {
  const { emptyRoot, addFileToTree } = await import("./localFs");
  const root = emptyRoot();
  root.name = dir.name;
  const walk = async (
    handle: FileSystemDirectoryHandle,
    prefix: string,
  ): Promise<void> => {
    const entries = (
      handle as FileSystemDirectoryHandle & {
        entries: () => AsyncIterableIterator<[string, FileSystemHandle]>;
      }
    ).entries();
    for await (const [name, child] of entries) {
      const rel = prefix ? `${prefix}/${name}` : name;
      if (child.kind === "file") {
        const file = await (child as FileSystemFileHandle).getFile();
        addFileToTree(root, rel, file);
      } else if (child.kind === "directory") {
        await walk(child as FileSystemDirectoryHandle, rel);
      }
    }
  };
  await walk(dir, "");
  return root;
}

function iconFor(mime: string): string {
  if (mime.startsWith("image/")) return "🖼️";
  if (mime.startsWith("video/")) return "🎬";
  if (mime.startsWith("audio/")) return "🎵";
  if (mime === "application/pdf") return "📕";
  if (mime.startsWith("text/")) return "📄";
  return "📦";
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function escapeAttr(value: string): string {
  return escapeHtml(value).replaceAll("'", "&#39;");
}
