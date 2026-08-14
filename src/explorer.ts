import {
  collectFiles,
  listDir,
  loadFromFileList,
  pickDirectoryTree,
  pickFilesTree,
  totalSize,
  type LocalNode,
} from "./localFs";
import { loadCachedDevices, type LanDevice } from "./discovery";
import { formatBytes } from "./shareApi";
import {
  filesToItems,
  formatShareDone,
  publishFiles,
} from "./quickShare";
import { listShareTargets, type ShareTarget } from "./shareHost";
import { openClipboardStudio } from "./clipboardStudio";
import { pushHistory } from "./history";

export type ExplorerCallbacks = {
  onStatus: (text: string) => void;
  onShared: (code: string, title: string) => void;
};

export class ExplorerController {
  private root: LocalNode | null = null;
  private cwd = "";
  private selected = new Set<string>();
  private listEl: HTMLElement;
  private crumbEl: HTMLElement;
  private metaEl: HTMLElement;
  private progressFill: HTMLElement;
  private progressText: HTMLElement;
  private shareBtn: HTMLButtonElement;
  private targetEl: HTMLSelectElement;
  private dirInput: HTMLInputElement;
  private fileInput: HTMLInputElement;
  private photoInput: HTMLInputElement;
  private codeWrap: HTMLElement;
  private codeEl: HTMLElement;
  private shareMeta: HTMLElement;
  private devices: LanDevice[] = [];
  private callbacks: ExplorerCallbacks;

  constructor(rootEl: HTMLElement, callbacks: ExplorerCallbacks) {
    this.callbacks = callbacks;
    rootEl.innerHTML = `
      <div class="panel explorer-panel">
        <div class="hero-strip">
          <div>
            <h2 class="section-title">Gönder</h2>
            <p class="lede tight">
              Foto, pano veya dosya — ağa (herkes çeker) ya da seçili cihaza gönder.
            </p>
          </div>
        </div>

        <div class="quick-actions">
          <button type="button" class="quick-card" id="ex-photo">
            <span class="quick-icon sun-dot"></span>
            <strong>Foto gönder</strong>
            <span>Galeri / kamera</span>
          </button>
          <button type="button" class="quick-card" id="ex-clip">
            <span class="quick-icon sun-ring"></span>
            <strong>Pano gönder</strong>
            <span>Önizle &amp; gönder</span>
          </button>
          <button type="button" class="quick-card" id="ex-open-files">
            <span class="quick-icon sun-ray"></span>
            <strong>Dosya seç</strong>
            <span>Her türlü dosya</span>
          </button>
        </div>

        <label class="field-label">
          Hedef
          <select id="ex-target" class="target-select">
            <option value="network">Ağa gönder — tüm cihazlar çekebilir</option>
          </select>
        </label>

        <div class="btn-row">
          <button type="button" class="btn ghost" id="ex-open-dir">Klasör aç</button>
          <button type="button" class="btn primary" id="ex-share" disabled>Gönder</button>
        </div>

        <input type="file" id="ex-dir-input" webkitdirectory multiple class="hidden-input" />
        <input type="file" id="ex-file-input" multiple class="hidden-input" />
        <input type="file" id="ex-photo-input" accept="image/*" multiple class="hidden-input" />

        <div class="crumbs" id="ex-crumbs">Kök</div>
        <div class="file-list" id="ex-list">
          <div class="empty-card">Dosya seç, foto çek veya panoyu gönder.</div>
        </div>
        <div class="meta" id="ex-meta">Seçim yok</div>
        <div class="progress-wrap">
          <div class="progress-bar"><div class="progress-fill" id="ex-fill"></div></div>
          <div class="progress-text" id="ex-prog">Hazır</div>
        </div>
        <div class="code-hero hidden" id="ex-code-wrap">
          <div class="code-label">Paylaşım kodu</div>
          <div class="code-value" id="ex-code">————</div>
          <div class="meta" id="ex-share-meta"></div>
        </div>
      </div>
    `;

    this.listEl = rootEl.querySelector("#ex-list")!;
    this.crumbEl = rootEl.querySelector("#ex-crumbs")!;
    this.metaEl = rootEl.querySelector("#ex-meta")!;
    this.progressFill = rootEl.querySelector("#ex-fill")!;
    this.progressText = rootEl.querySelector("#ex-prog")!;
    this.shareBtn = rootEl.querySelector("#ex-share")!;
    this.targetEl = rootEl.querySelector("#ex-target")!;
    this.dirInput = rootEl.querySelector("#ex-dir-input")!;
    this.fileInput = rootEl.querySelector("#ex-file-input")!;
    this.photoInput = rootEl.querySelector("#ex-photo-input")!;
    this.codeWrap = rootEl.querySelector("#ex-code-wrap")!;
    this.codeEl = rootEl.querySelector("#ex-code")!;
    this.shareMeta = rootEl.querySelector("#ex-share-meta")!;

    rootEl.querySelector("#ex-open-dir")!.addEventListener("click", () => void this.openDir());
    rootEl.querySelector("#ex-open-files")!.addEventListener("click", () => void this.openFiles());
    rootEl.querySelector("#ex-photo")!.addEventListener("click", () => this.photoInput.click());
    rootEl.querySelector("#ex-clip")!.addEventListener("click", () => {
      openClipboardStudio(
        rootEl,
        () => this.currentTarget(),
        (t) => this.callbacks.onStatus(t),
        (code, title) => {
          pushHistory({ kind: "send", title, detail: code, code });
          this.callbacks.onShared(code, title);
        },
      );
    });
    this.shareBtn.addEventListener("click", () => void this.shareSelected());
    this.dirInput.addEventListener("change", () => void this.fromDirInput());
    this.fileInput.addEventListener("change", () => void this.fromFileInput());
    this.photoInput.addEventListener("change", () => void this.fromPhotoInput());

    void this.refreshTargets();
  }

  destroy(): void {
    /* noop */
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
      `<option value="network">Ağa gönder — tüm cihazlar çekebilir</option>`,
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
      const tree = await pickDirectoryTree();
      if (tree) {
        this.setRoot(tree);
        return;
      }
    } catch {
      /* cancel */
    }
    this.dirInput.click();
  }

  private async openFiles(): Promise<void> {
    try {
      const tree = await pickFilesTree();
      if (tree) {
        this.setRoot(tree);
        return;
      }
    } catch {
      /* cancel */
    }
    this.fileInput.click();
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

  private async fromPhotoInput(): Promise<void> {
    if (!this.photoInput.files?.length) return;
    const items = filesToItems(this.photoInput.files);
    this.photoInput.value = "";
    const title =
      items.length === 1 ? items[0]!.file.name : `Fotoğraflar (${items.length})`;
    await this.publish(items, title);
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
      this.listEl.innerHTML = `<div class="meta">Bu klasör boş.</div>`;
    } else {
      this.listEl.innerHTML = entries
        .map((n) => {
          const checked = this.selected.has(n.path) ? "checked" : "";
          const size = n.type === "file" ? formatBytes(n.size) : "";
          return `
            <div class="file-row" data-path="${escapeAttr(n.path)}" data-type="${n.type}">
              <label class="file-check">
                <input type="checkbox" data-sel="${escapeAttr(n.path)}" ${checked} />
              </label>
              <button type="button" class="file-open" data-open="${escapeAttr(n.path)}" data-type="${n.type}">
                <span class="file-icon ${n.type}">${n.type === "dir" ? "DIR" : "FILE"}</span>
                <span class="file-name">${escapeHtml(n.name)}</span>
                <span class="file-size">${size}</span>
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
        this.updateMeta();
      });
    }
    for (const btn of this.listEl.querySelectorAll<HTMLButtonElement>("button[data-open]")) {
      btn.addEventListener("click", () => {
        if (btn.dataset.type === "dir") {
          this.cwd = btn.dataset.open || "";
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
      `<button type="button" class="crumb" data-crumb="">${escapeHtml(this.root?.name || "Kök")}</button>`,
    ];
    for (const part of parts) {
      acc = acc ? `${acc}/${part}` : part;
      bits.push(
        `<span>/</span><button type="button" class="crumb" data-crumb="${escapeAttr(acc)}">${escapeHtml(part)}</button>`,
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
      : "Seçim yok — kutucuklarla seç";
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

  private async publish(
    items: Parameters<typeof publishFiles>[0],
    title: string,
  ): Promise<void> {
    this.shareBtn.disabled = true;
    await this.refreshTargets();
    const target = this.currentTarget();
    const targetLabel =
      target.kind === "device" ? target.device.deviceName : "ağ";
    try {
      const result = await publishFiles(items, title, target, (ratio, label) => {
        this.progressFill.style.width = `${Math.round(ratio * 100)}%`;
        this.progressText.textContent = label;
        this.callbacks.onStatus(label);
      });
      this.codeWrap.classList.remove("hidden");
      this.codeEl.textContent = result.code;
      this.shareMeta.innerHTML = `
        <div><strong>${escapeHtml(result.title)}</strong></div>
        <div>${escapeHtml(formatShareDone(result))}</div>
        <div>Hedef: ${escapeHtml(targetLabel)} · Ortak sekmesinden çekilir</div>
      `;
      this.callbacks.onStatus(`Gönderildi → ${targetLabel} · ${result.code}`);
      pushHistory({
        kind: "send",
        title: result.title,
        detail: `${targetLabel} · ${result.code}`,
        code: result.code,
      });
      this.callbacks.onShared(result.code, result.title);
    } catch (err) {
      this.callbacks.onStatus(
        err instanceof Error ? err.message : "Gönderim hatası",
      );
      this.progressText.textContent = "Hata";
    } finally {
      this.shareBtn.disabled = false;
      this.updateMeta();
    }
  }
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
