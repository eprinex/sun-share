import {
  downloadUrlToDevice,
  openSavedFile,
  revealSavedFile,
  saveDownload,
  type SavedFile,
} from "./fileActions";
import { pushHistory } from "./history";
import {
  downloadShareFile,
  formatBytes,
  formatSpeed,
  getShareTree,
  listAllRemoteShares,
  removeShare,
  shareFileUrl,
  type RemoteShare,
  type TreeEntry,
} from "./shareApi";

export type SharedCallbacks = {
  onStatus: (text: string) => void;
};

export class SharedFoldersController {
  private listEl: HTMLElement;
  private detailEl: HTMLElement;
  private progressFill: HTMLElement;
  private progressText: HTMLElement;
  private actionsEl: HTMLElement;
  private stickyEl: HTMLElement;
  private previewEl: HTMLElement;
  private active: RemoteShare | null = null;
  private cwd = "";
  private entries: TreeEntry[] = [];
  private selected = new Set<string>();
  private focusPath: string | null = null;
  private poll: number | null = null;
  private callbacks: SharedCallbacks;

  constructor(root: HTMLElement, callbacks: SharedCallbacks) {
    this.callbacks = callbacks;
    root.innerHTML = `
      <div class="panel shared-panel app-panel">
        <div class="hero-strip">
          <div>
            <h2 class="section-title">Ortak alan</h2>
            <p class="lede tight">Paylaşımları seç · önizle · çek</p>
          </div>
          <button type="button" class="btn ghost" id="sh-refresh">Yenile</button>
        </div>
        <div class="share-layout">
          <div class="share-list" id="sh-list"><div class="skeleton-card"></div></div>
          <div class="share-detail" id="sh-detail">
            <div class="empty-card">Soldan bir paylaşım seç.</div>
          </div>
        </div>
        <div class="preview-dock hidden" id="sh-preview"></div>
        <div class="sticky-bar hidden" id="sh-sticky"></div>
        <div class="progress-wrap">
          <div class="progress-bar"><div class="progress-fill" id="sh-fill"></div></div>
          <div class="progress-text" id="sh-prog">Hazır</div>
        </div>
        <div class="download-actions hidden" id="sh-actions"></div>
      </div>
    `;

    this.listEl = root.querySelector("#sh-list")!;
    this.detailEl = root.querySelector("#sh-detail")!;
    this.progressFill = root.querySelector("#sh-fill")!;
    this.progressText = root.querySelector("#sh-prog")!;
    this.actionsEl = root.querySelector("#sh-actions")!;
    this.stickyEl = root.querySelector("#sh-sticky")!;
    this.previewEl = root.querySelector("#sh-preview")!;

    root.querySelector("#sh-refresh")!.addEventListener("click", () =>
      void this.refresh(false, true),
    );
    void this.refresh(false, true);
    this.poll = window.setInterval(() => void this.refresh(true), 10000);
  }

  destroy(): void {
    if (this.poll !== null) clearInterval(this.poll);
  }

  focusCode(code: string): void {
    void this.refresh().then(() => {
      const hit = [...this.listEl.querySelectorAll<HTMLButtonElement>("[data-code]")].find(
        (b) => b.dataset.code === code,
      );
      hit?.click();
    });
  }

  private async refresh(silent = false, rescan = false): Promise<void> {
    try {
      const { shares } = await listAllRemoteShares(undefined, { rescan });
      if (!shares.length) {
        this.listEl.innerHTML = `<div class="empty-card">Henüz paylaşım yok. Gönder sekmesinden paylaş.</div>`;
        if (!silent) this.callbacks.onStatus("Paylaşım yok");
        return;
      }
      this.listEl.innerHTML = shares
        .map((s) => {
          const active =
            this.active?.code === s.code && this.active?.baseUrl === s.baseUrl
              ? "active"
              : "";
          return `
          <button type="button" class="room-item ${active}" data-code="${escapeAttr(s.code)}" data-base="${escapeAttr(s.baseUrl)}">
            <strong class="truncate">${escapeHtml(s.title)}</strong>
            <span class="pill">${escapeHtml(s.deviceName)}</span>
            <span class="muted">${s.fileCount} dosya · ${formatBytes(s.totalSize)} · ${escapeHtml(s.code)}</span>
          </button>`;
        })
        .join("");

      for (const btn of this.listEl.querySelectorAll<HTMLButtonElement>(".room-item")) {
        btn.addEventListener("click", () => {
          const code = btn.dataset.code || "";
          const base = btn.dataset.base || "";
          const share = shares.find((s) => s.code === code && s.baseUrl === base);
          if (!share) return;
          this.active = share;
          this.cwd = "";
          this.selected.clear();
          this.focusPath = null;
          void this.renderDetail();
          void this.refresh(true);
        });
      }
      if (!silent) this.callbacks.onStatus(`${shares.length} paylaşım`);
    } catch (err) {
      if (!silent) {
        this.listEl.innerHTML = `<div class="empty-card">${escapeHtml(err instanceof Error ? err.message : "Liste hatası")}</div>`;
      }
    }
  }

  private async renderDetail(): Promise<void> {
    if (!this.active) return;
    this.entries = await getShareTree(
      this.active.code,
      this.cwd,
      this.active.baseUrl,
    );
    this.detailEl.innerHTML = `
      <div class="share-head">
        <div class="share-title-row">
          <strong class="truncate">${escapeHtml(this.active.title)}</strong>
          <span class="pill">${escapeHtml(this.active.deviceName)}</span>
        </div>
        <div class="muted">${this.active.fileCount} dosya · ${formatBytes(this.active.totalSize)} · ${escapeHtml(this.active.code)}</div>
        <div class="crumbs">${this.crumbHtml()}</div>
        <div class="btn-row">
          <button type="button" class="btn ghost btn-mini" id="sh-stop">Paylaşımı durdur</button>
        </div>
      </div>
      <div class="file-list app-file-list" id="sh-tree">
        ${
          this.entries.length
            ? this.entries.map((e) => rowHtml(e, this.selected.has(e.path))).join("")
            : `<div class="empty-card">Boş klasör</div>`
        }
      </div>
    `;

    this.detailEl.querySelector("#sh-stop")!.addEventListener("click", () => {
      void this.stopShare();
    });

    for (const el of this.detailEl.querySelectorAll<HTMLButtonElement>("[data-crumb]")) {
      el.addEventListener("click", () => {
        this.cwd = el.dataset.crumb || "";
        void this.renderDetail();
      });
    }
    for (const cb of this.detailEl.querySelectorAll<HTMLInputElement>("[data-sel]")) {
      cb.addEventListener("change", () => {
        const p = cb.dataset.sel || "";
        if (cb.checked) this.selected.add(p);
        else this.selected.delete(p);
        this.updateSticky();
      });
    }
    for (const btn of this.detailEl.querySelectorAll<HTMLButtonElement>("[data-open]")) {
      btn.addEventListener("click", () => {
        const path = btn.dataset.open || "";
        if (btn.dataset.type === "dir") {
          this.cwd = path;
          void this.renderDetail();
          return;
        }
        this.focusPath = path;
        this.updateSticky();
        void this.showPreview(path);
      });
    }
    this.updateSticky();
  }

  private async stopShare(): Promise<void> {
    if (!this.active) return;
    try {
      await removeShare(this.active.code, this.active.baseUrl);
      this.active = null;
      this.detailEl.innerHTML = `<div class="empty-card">Paylaşım durduruldu.</div>`;
      this.stickyEl.classList.add("hidden");
      this.previewEl.classList.add("hidden");
      this.callbacks.onStatus("Paylaşım durduruldu");
      void this.refresh(false, true);
    } catch (err) {
      this.callbacks.onStatus(
        err instanceof Error ? err.message : "Durdurulamadı (bu cihazda host olmayabilir)",
      );
    }
  }

  private updateSticky(): void {
    const focus = this.focusPath
      ? this.entries.find((e) => e.path === this.focusPath && e.type === "file")
      : null;
    const multi = [...this.selected].filter((p) =>
      this.entries.some((e) => e.path === p && e.type === "file"),
    );

    if (!focus && !multi.length) {
      this.stickyEl.classList.add("hidden");
      this.stickyEl.innerHTML = "";
      return;
    }

    this.stickyEl.classList.remove("hidden");
    if (multi.length > 1) {
      this.stickyEl.innerHTML = `
        <div class="sticky-inner">
          <div class="truncate"><strong>${multi.length} dosya seçili</strong></div>
          <button type="button" class="btn primary" id="st-pull-multi">Seçilenleri çek</button>
        </div>`;
      this.stickyEl.querySelector("#st-pull-multi")!.addEventListener("click", () => {
        void this.downloadMany(multi);
      });
      return;
    }

    const file =
      focus ||
      this.entries.find((e) => e.path === multi[0] && e.type === "file");
    if (!file) {
      this.stickyEl.classList.add("hidden");
      return;
    }
    this.stickyEl.innerHTML = `
      <div class="sticky-inner">
        <div class="sticky-meta">
          <strong class="truncate">${escapeHtml(file.name)}</strong>
          <span class="muted">${formatBytes(file.size || 0)}</span>
        </div>
        <div class="btn-row">
          <button type="button" class="btn ghost" id="st-preview">Önizle</button>
          <button type="button" class="btn primary" id="st-pull">Çek</button>
        </div>
      </div>`;
    this.stickyEl.querySelector("#st-preview")!.addEventListener("click", () => {
      void this.showPreview(file.path);
    });
    this.stickyEl.querySelector("#st-pull")!.addEventListener("click", () => {
      void this.download(file.path, file.size || 0);
    });
  }

  private async showPreview(filePath: string): Promise<void> {
    if (!this.active) return;
    const name = filePath.split("/").pop() || filePath;
    const lower = name.toLowerCase();
    const url = shareFileUrl(this.active.code, filePath, this.active.baseUrl);
    this.previewEl.classList.remove("hidden");

    if (/\.(png|jpe?g|gif|webp|bmp)$/i.test(lower)) {
      this.previewEl.innerHTML = `
        <div class="preview-card">
          <div class="sheet-head"><strong class="truncate">${escapeHtml(name)}</strong>
          <button type="button" class="btn ghost btn-mini" id="pv-close">Kapat</button></div>
          <img class="preview-img" src="${escapeAttr(url)}" alt="" />
        </div>`;
    } else if (/\.(txt|md|json|csv|log)$/i.test(lower)) {
      this.previewEl.innerHTML = `
        <div class="preview-card">
          <div class="sheet-head"><strong class="truncate">${escapeHtml(name)}</strong>
          <button type="button" class="btn ghost btn-mini" id="pv-close">Kapat</button></div>
          <pre class="preview-text">Yükleniyor…</pre>
        </div>`;
      try {
        const res = await fetch(url);
        const text = (await res.text()).slice(0, 12000);
        const pre = this.previewEl.querySelector(".preview-text");
        if (pre) pre.textContent = text || "(boş)";
      } catch {
        const pre = this.previewEl.querySelector(".preview-text");
        if (pre) pre.textContent = "Önizleme alınamadı";
      }
    } else {
      const entry = this.entries.find((e) => e.path === filePath);
      this.previewEl.innerHTML = `
        <div class="preview-card">
          <div class="sheet-head"><strong class="truncate">${escapeHtml(name)}</strong>
          <button type="button" class="btn ghost btn-mini" id="pv-close">Kapat</button></div>
          <div class="empty-card">Önizleme yok · ${formatBytes(entry?.size || 0)} · Çek ile indir</div>
        </div>`;
    }
    this.previewEl.querySelector("#pv-close")?.addEventListener("click", () => {
      this.previewEl.classList.add("hidden");
      this.previewEl.innerHTML = "";
    });
  }

  private crumbHtml(): string {
    const parts = this.cwd.split("/").filter(Boolean);
    let acc = "";
    const bits = [
      `<button type="button" class="crumb" data-crumb="">Kök</button>`,
    ];
    for (const part of parts) {
      acc = acc ? `${acc}/${part}` : part;
      bits.push(
        `<span>/</span><button type="button" class="crumb" data-crumb="${escapeAttr(acc)}">${escapeHtml(part)}</button>`,
      );
    }
    return bits.join(" ");
  }

  private showActions(saved: SavedFile): void {
    this.actionsEl.classList.remove("hidden");
    const pathLabel = saved.path || saved.uri || "İndirilenler";
    this.actionsEl.innerHTML = `
      <div class="actions-card">
        <div><strong>İndi:</strong> <span class="truncate">${escapeHtml(saved.fileName)}</span></div>
        <div class="mono subtle truncate">${escapeHtml(pathLabel)}</div>
        <div class="btn-row">
          <button type="button" class="btn primary" id="act-open">Dosyayı aç</button>
          <button type="button" class="btn ghost" id="act-reveal">Klasörde göster</button>
        </div>
      </div>
    `;
    this.actionsEl.querySelector("#act-open")!.addEventListener("click", () => {
      void openSavedFile(saved).catch((e) =>
        this.callbacks.onStatus(e instanceof Error ? e.message : "Açılamadı"),
      );
    });
    this.actionsEl.querySelector("#act-reveal")!.addEventListener("click", () => {
      void revealSavedFile(saved).catch((e) =>
        this.callbacks.onStatus(e instanceof Error ? e.message : "Klasör açılamadı"),
      );
    });
  }

  private async downloadMany(paths: string[]): Promise<void> {
    for (const p of paths) {
      const entry = this.entries.find((e) => e.path === p);
      await this.download(p, entry?.size || 0);
    }
  }

  private async download(filePath: string, expectedSize = 0): Promise<void> {
    if (!this.active || !filePath) return;
    const t0 = performance.now();
    const fileName = filePath.split("/").pop() || "dosya";
    const report = (ratio: number, loaded: number, total: number) => {
      this.progressFill.style.width = `${Math.round(Math.min(ratio, 1) * 100)}%`;
      const speed = formatSpeed(
        loaded / Math.max((performance.now() - t0) / 1000, 0.001),
      );
      this.progressText.textContent = total
        ? `%${Math.round(Math.min(ratio, 1) * 100)} · ${formatBytes(loaded)}/${formatBytes(total)} · ${speed}`
        : `${formatBytes(loaded)} · ${speed}`;
    };

    try {
      this.callbacks.onStatus(`Çekiliyor: ${fileName}`);
      const url = shareFileUrl(
        this.active.code,
        filePath,
        this.active.baseUrl,
      );

      let saved: SavedFile | null = null;
      try {
        saved = await downloadUrlToDevice(
          url,
          fileName,
          expectedSize || undefined,
          report,
        );
      } catch (streamErr) {
        const msg =
          streamErr instanceof Error ? streamErr.message : String(streamErr);
        if (/Boyut uyuşmadı|boş|diske/.test(msg)) throw streamErr;
        saved = null;
      }

      if (!saved) {
        const { blob } = await downloadShareFile(
          this.active.code,
          filePath,
          this.active.baseUrl,
          report,
        );
        if (expectedSize && blob.size !== expectedSize) {
          throw new Error(
            `İndirme bozuk: ${formatBytes(blob.size)} ≠ ${formatBytes(expectedSize)}`,
          );
        }
        saved = await saveDownload(blob, fileName);
      }

      const dt = (performance.now() - t0) / 1000;
      const bytes = saved.size || expectedSize || 0;
      this.progressFill.style.width = "100%";
      this.progressText.textContent = bytes
        ? `Tamam · ${formatBytes(bytes)} · ${formatSpeed(bytes / Math.max(dt, 0.001))}`
        : "Tamam";
      this.showActions(saved);
      pushHistory({
        kind: "pull",
        title: fileName,
        detail: saved.path || formatBytes(bytes),
        path: saved.path,
      });
      this.callbacks.onStatus(
        `İndi (${formatBytes(saved.size || 0)}): ${saved.path || saved.fileName}`,
      );
    } catch (err) {
      this.callbacks.onStatus(err instanceof Error ? err.message : "İndirme hatası");
      this.progressText.textContent = "Hata";
    }
  }
}

function rowHtml(e: TreeEntry, checked: boolean): string {
  if (e.type === "dir") {
    return `
      <div class="file-row app-row">
        <button type="button" class="file-open" data-open="${escapeAttr(e.path)}" data-type="dir">
          <span class="file-icon dir">DIR</span>
          <span class="file-name truncate">${escapeHtml(e.name)}</span>
        </button>
      </div>`;
  }
  const size = e.size || 0;
  return `
    <div class="file-row app-row">
      <label class="file-check">
        <input type="checkbox" data-sel="${escapeAttr(e.path)}" ${checked ? "checked" : ""} />
      </label>
      <button type="button" class="file-open" data-open="${escapeAttr(e.path)}" data-type="file" data-size="${size}">
        <span class="file-icon file">${iconFor(e.name)}</span>
        <span class="file-name truncate">${escapeHtml(e.name)}</span>
        <span class="file-size">${formatBytes(size)}</span>
      </button>
    </div>`;
}

function iconFor(name: string): string {
  const n = name.toLowerCase();
  if (/\.(png|jpe?g|gif|webp)$/.test(n)) return "IMG";
  if (/\.apk$/.test(n)) return "APK";
  if (/\.(mp4|mov|mkv)$/.test(n)) return "VID";
  if (/\.(txt|md|json)$/.test(n)) return "TXT";
  return "FILE";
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
