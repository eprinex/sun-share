import {
  downloadUrlToDevice,
  openSavedFile,
  revealSavedFile,
  saveDownload,
  type SavedFile,
} from "./fileActions";
import { getApiBase } from "./apiBase";
import { pushLog } from "./eventLog";
import { pushHistory } from "./history";
import { isLanClientLocation } from "./scanPlan";
import { loadSettings } from "./theme";
import { showToast } from "./toast";
import { notifyDone } from "./notify";
import { TransferMeter } from "./transferStats";
import {
  downloadShareFile,
  formatBytes,
  getShareTree,
  listAllRemoteShares,
  removeShare,
  shareFileUrl,
  shareZipUrl,
  type RemoteShare,
  type TreeEntry,
} from "./shareApi";

export type SharedCallbacks = {
  onStatus: (text: string) => void;
};

const IMAGE_RE = /\.(png|jpe?g|gif|webp|bmp)$/i;

export class SharedFoldersController {
  private listEl: HTMLElement;
  private detailEl: HTMLElement;
  private progressFill: HTMLElement;
  private progressText: HTMLElement;
  private actionsEl: HTMLElement;
  private stickyEl: HTMLElement;
  private previewEl: HTMLElement;
  private searchEl: HTMLInputElement;
  private active: RemoteShare | null = null;
  private cwd = "";
  private entries: TreeEntry[] = [];
  private selected = new Set<string>();
  private focusPath: string | null = null;
  private poll: number | null = null;
  private gridMode = false;
  private callbacks: SharedCallbacks;

  constructor(root: HTMLElement, callbacks: SharedCallbacks) {
    this.callbacks = callbacks;
    root.innerHTML = `
      <div class="card hidden" id="sh-detail-card">
        <div id="sh-detail"></div>
      </div>
      <div class="hidden" id="sh-preview"></div>
      <div class="card hidden" id="sh-progress">
        <div class="progress-track"><div class="progress-fill" id="sh-fill"></div></div>
        <div class="progress-text" id="sh-prog">Hazır</div>
      </div>
      <div class="hidden" id="sh-actions"></div>
      <div class="card">
        <div class="search-row">
          <input type="search" class="search-input" id="sh-search" placeholder="Paylaşım veya dosya ara…" />
          <button type="button" class="btn ghost btn-mini" id="sh-refresh">Yenile</button>
        </div>
        <div class="share-list" id="sh-list"><div class="empty-card">Yükleniyor…</div></div>
      </div>
    `;

    this.listEl = root.querySelector("#sh-list")!;
    this.detailEl = root.querySelector("#sh-detail")!;
    this.progressFill = root.querySelector("#sh-fill")!;
    this.progressText = root.querySelector("#sh-prog")!;
    this.actionsEl = root.querySelector("#sh-actions")!;
    this.stickyEl = root.querySelector("#sh-progress")!;
    this.previewEl = root.querySelector("#sh-preview")!;
    this.searchEl = root.querySelector("#sh-search")!;

    root.querySelector("#sh-refresh")!.addEventListener("click", () =>
      void this.refresh(false, true),
    );
    this.searchEl.addEventListener("input", () => void this.refresh(true));
    void this.refresh(false, false);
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
      const query = this.searchEl.value.trim().toLowerCase();
      const filtered = query
        ? shares.filter(
            (s) =>
              s.title.toLowerCase().includes(query) ||
              s.code.toLowerCase().includes(query) ||
              s.deviceName.toLowerCase().includes(query),
          )
        : shares;
      if (!filtered.length) {
        const needPc = isLanClientLocation(window.location.port) && !getApiBase();
        const hint = query
          ? `“${escapeHtml(query)}” için sonuç yok.`
          : needPc
            ? "PC görünmüyor. Cihazlar’dan PC IP ekle; paylaşım orada durur."
            : "Henüz paylaşım yok. Gönder’den paylaş.";
        this.listEl.innerHTML = `<div class="empty-card">${hint}</div>`;
        if (!silent) this.callbacks.onStatus(needPc ? "PC bağlı değil" : "Paylaşım yok");
        return;
      }
      this.listEl.innerHTML = filtered
        .map((s) => {
          const active =
            this.active?.code === s.code && this.active?.baseUrl === s.baseUrl
              ? "active"
              : "";
          return `
          <button type="button" class="share-card ${active}" data-code="${escapeAttr(s.code)}" data-base="${escapeAttr(s.baseUrl)}" style="text-align:left;cursor:pointer">
            <div class="share-head">
              <span class="share-title">${escapeHtml(s.title)}</span>
              <span class="pill">${escapeHtml(s.deviceName)}</span>
            </div>
            <span class="share-meta">${s.fileCount} dosya · ${formatBytes(s.totalSize)} · ${escapeHtml(s.code)}</span>
          </button>`;
        })
        .join("");

      for (const btn of this.listEl.querySelectorAll<HTMLButtonElement>(".share-card")) {
        btn.addEventListener("click", () => {
          const code = btn.dataset.code || "";
          const base = btn.dataset.base || "";
          const share = filtered.find((s) => s.code === code && s.baseUrl === base);
          if (!share) return;
          this.active = share;
          this.cwd = "";
          this.selected.clear();
          this.focusPath = null;
          void this.renderDetail().then(() => {
            this.detailEl.parentElement?.scrollIntoView({ behavior: "smooth", block: "start" });
          });
          void this.refresh(true);
        });
      }
      if (!silent) this.callbacks.onStatus(`${filtered.length} paylaşım`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Liste hatası";
      pushLog("error", `Ortak: ${msg}`);
      if (!silent) {
        this.listEl.innerHTML = `<div class="empty-card">${escapeHtml(msg)}</div>`;
      }
    }
  }

  private async renderDetail(): Promise<void> {
    if (!this.active) return;
    const detailCard = this.detailEl.parentElement!;
    detailCard.classList.remove("hidden");
    this.entries = await getShareTree(this.active.code, this.cwd, this.active.baseUrl);

    const query = this.searchEl.value.trim().toLowerCase();
    const shown = query
      ? this.entries.filter((e) => e.name.toLowerCase().includes(query))
      : this.entries;
    const imageCount = shown.filter((e) => e.type === "file" && IMAGE_RE.test(e.name)).length;
    const showGrid = this.gridMode && imageCount > 0;

    this.detailEl.innerHTML = `
      <div class="share-head">
        <span class="share-title">${escapeHtml(this.active.title)}</span>
        <button type="button" class="btn ghost btn-mini" id="sh-close">Kapat</button>
      </div>
      <div class="share-meta">${this.active.fileCount} dosya · ${formatBytes(this.active.totalSize)} · ${escapeHtml(this.active.code)} · ${escapeHtml(this.active.deviceName)}</div>
      <div class="share-actions">
        <button type="button" class="btn primary" id="sh-pull-top">Çek</button>
        <button type="button" class="btn ghost" id="sh-zip-all">ZIP</button>
        <button type="button" class="btn ghost" id="sh-grid">${this.gridMode ? "Liste" : "Galeri"}</button>
        <button type="button" class="btn danger" id="sh-stop">Durdur</button>
      </div>
      <div class="chip-row">${this.crumbHtml()}</div>
      <div class="${showGrid ? "gallery-grid" : "file-tree"}" id="sh-tree"></div>
    `;

    const treeEl = this.detailEl.querySelector<HTMLElement>("#sh-tree")!;
    if (!shown.length) {
      treeEl.innerHTML = `<div class="empty-card">${query ? "Bu klasörde eşleşme yok." : "Boş klasör"}</div>`;
    } else if (showGrid) {
      treeEl.innerHTML = shown
        .filter((e) => e.type === "file" && IMAGE_RE.test(e.name))
        .map((e) => {
          const url = shareFileUrl(this.active!.code, e.path, this.active!.baseUrl);
          return `
            <button type="button" class="gallery-item ${this.selected.has(e.path) ? "selected" : ""}" data-open="${escapeAttr(e.path)}" data-type="file">
              <img loading="lazy" src="${escapeAttr(url)}" alt="" />
              <span class="g-name">${escapeHtml(e.name)}</span>
            </button>`;
        })
        .join("");
      const dirs = shown.filter((e) => e.type === "dir");
      if (dirs.length) {
        treeEl.insertAdjacentHTML(
          "beforeend",
          dirs
            .map(
              (e) =>
                `<button type="button" class="chip" data-open="${escapeAttr(e.path)}" data-type="dir">📁 ${escapeHtml(e.name)}</button>`,
            )
            .join(""),
        );
      }
    } else {
      treeEl.innerHTML = shown.map((e) => rowHtml(e, this.selected.has(e.path))).join("");
    }

    this.detailEl.querySelector("#sh-stop")!.addEventListener("click", () => void this.stopShare());
    this.detailEl.querySelector("#sh-zip-all")!.addEventListener("click", () => void this.downloadZip());
    this.detailEl.querySelector("#sh-grid")!.addEventListener("click", () => {
      this.gridMode = !this.gridMode;
      void this.renderDetail();
    });
    this.detailEl.querySelector("#sh-close")!.addEventListener("click", () => this.closeDetail());
    this.detailEl.querySelector("#sh-pull-top")!.addEventListener("click", () => void this.pullFromTop());

    const files = shown.filter((e) => e.type === "file");
    if (!this.focusPath && files.length === 1) this.focusPath = files[0]!.path;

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
      btn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        const path = btn.dataset.open || "";
        if (btn.dataset.type === "dir") {
          this.cwd = path;
          void this.renderDetail();
          return;
        }
        this.focusPath = path;
        this.selected.add(path);
        this.updateSticky();
        void this.showPreview(path);
      });
    }
    for (const btn of this.detailEl.querySelectorAll<HTMLButtonElement>("[data-pull]")) {
      btn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        const path = btn.dataset.pull || "";
        const size = Number(btn.dataset.size || 0);
        this.focusPath = path;
        this.updateSticky();
        void this.download(path, size);
      });
    }
    this.updateSticky();
  }

  private closeDetail(): void {
    this.active = null;
    this.focusPath = null;
    this.selected.clear();
    this.detailEl.parentElement?.classList.add("hidden");
    this.previewEl.classList.add("hidden");
    this.previewEl.innerHTML = "";
    void this.refresh(true);
  }

  /** Üstteki Çek: seçili / odaklı / tek dosya / yoksa ZIP. */
  private async pullFromTop(): Promise<void> {
    const files = this.entries.filter((e) => e.type === "file");
    const picked = files.filter((e) => this.selected.has(e.path));
    const focus = this.focusPath
      ? files.find((e) => e.path === this.focusPath)
      : undefined;
    if (focus) {
      await this.download(focus.path, focus.size || 0);
      return;
    }
    if (picked.length === 1) {
      await this.download(picked[0]!.path, picked[0]!.size || 0);
      return;
    }
    if (picked.length > 1) {
      await this.downloadMany(picked.map((f) => f.path));
      return;
    }
    if (files.length === 1) {
      await this.download(files[0]!.path, files[0]!.size || 0);
      return;
    }
    if (files.length > 1) {
      await this.downloadZip();
      return;
    }
    showToast("Çekilecek dosya yok");
  }

  private async stopShare(): Promise<void> {
    if (!this.active) return;
    try {
      await removeShare(this.active.code, this.active.baseUrl);
      this.active = null;
      this.detailEl.parentElement!.classList.add("hidden");
      this.previewEl.classList.add("hidden");
      this.callbacks.onStatus("Paylaşım durduruldu");
      pushLog("info", "Paylaşım durduruldu");
      void this.refresh(false, true);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Durdurulamadı";
      pushLog("error", `Durdur: ${msg}`);
      this.callbacks.onStatus(msg);
    }
  }

  private updateSticky(): void {
    /* aksiyonlar üst barda — alt yapışkan bar yok */
  }

  private async showPreview(filePath: string): Promise<void> {
    if (!this.active) return;
    const name = filePath.split("/").pop() || filePath;
    const lower = name.toLowerCase();
    const url = shareFileUrl(this.active.code, filePath, this.active.baseUrl);
    this.previewEl.classList.remove("hidden");
    this.previewEl.className = "card";

    const head = `
      <div class="sheet-head"><strong class="tree-name">${escapeHtml(name)}</strong>
      <div class="btn-row">
        <button type="button" class="btn primary btn-mini" id="pv-pull">Çek</button>
        <button type="button" class="btn ghost btn-mini" id="pv-close">Kapat</button>
      </div></div>`;

    if (IMAGE_RE.test(lower)) {
      this.previewEl.innerHTML = `<div class="preview-card">${head}<img class="preview-img" src="${escapeAttr(url)}" alt="" /></div>`;
    } else if (/\.(mp4|webm|mov|mkv)$/i.test(lower)) {
      this.previewEl.innerHTML = `<div class="preview-card">${head}<video class="preview-video" controls preload="metadata" src="${escapeAttr(url)}"></video></div>`;
    } else if (/\.(mp3|m4a|ogg|wav|flac|aac)$/i.test(lower)) {
      this.previewEl.innerHTML = `<div class="preview-card">${head}<audio class="preview-audio" controls src="${escapeAttr(url)}"></audio></div>`;
    } else if (/\.pdf$/i.test(lower)) {
      this.previewEl.innerHTML = `<div class="preview-card">${head}<iframe class="preview-pdf" src="${escapeAttr(url)}"></iframe></div>`;
    } else if (/\.(txt|md|json|csv|log)$/i.test(lower)) {
      this.previewEl.innerHTML = `<div class="preview-card">${head}<pre class="preview-text">Yükleniyor…</pre></div>`;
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
      this.previewEl.innerHTML = `<div class="preview-card">${head}<div class="empty-card">Önizleme yok · ${formatBytes(entry?.size || 0)} · Çek ile indir</div></div>`;
    }
    this.previewEl.querySelector("#pv-close")?.addEventListener("click", () => {
      this.previewEl.classList.add("hidden");
      this.previewEl.innerHTML = "";
    });
    this.previewEl.querySelector("#pv-pull")?.addEventListener("click", () => {
      const entry = this.entries.find((e) => e.path === filePath);
      void this.download(filePath, entry?.size || 0);
    });
    this.previewEl.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  private crumbHtml(): string {
    const parts = this.cwd.split("/").filter(Boolean);
    let acc = "";
    const bits = [`<button type="button" class="chip" data-crumb="">Kök</button>`];
    for (const part of parts) {
      acc = acc ? `${acc}/${part}` : part;
      bits.push(`<button type="button" class="chip" data-crumb="${escapeAttr(acc)}">${escapeHtml(part)}</button>`);
    }
    return bits.join(" ");
  }

  private showActions(saved: SavedFile): void {
    this.actionsEl.classList.remove("hidden");
    this.actionsEl.className = "card";
    const pathLabel = saved.path || saved.uri || "İndirilenler";
    this.actionsEl.innerHTML = `
      <div><strong>İndi:</strong> <span class="tree-name">${escapeHtml(saved.fileName)}</span></div>
      <div class="muted">${escapeHtml(pathLabel)}</div>
      <div class="btn-row">
        <button type="button" class="btn primary btn-mini" id="act-open">Dosyayı aç</button>
        <button type="button" class="btn ghost btn-mini" id="act-reveal">Klasörde göster</button>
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

  private async downloadZip(paths?: string[]): Promise<void> {
    if (!this.active) return;
    const name = `${this.active.code}.zip`;
    try {
      this.callbacks.onStatus("ZIP hazırlanıyor…");
      this.stickyEl.classList.remove("hidden");
      const url = shareZipUrl(this.active.code, this.active.baseUrl, paths);
      const saved = await downloadUrlToDevice(url, name, undefined, (ratio) => {
        this.progressFill.style.width = `${Math.round(Math.min(ratio, 1) * 100)}%`;
      });
      if (!saved) {
        const res = await fetch(url);
        if (!res.ok) throw new Error("ZIP alınamadı");
        const blob = await res.blob();
        const savedBlob = await saveDownload(blob, name);
        this.showActions(savedBlob);
      } else {
        this.showActions(saved);
      }
      pushHistory({ kind: "pull", title: name, detail: this.active.code, code: this.active.code });
      showToast(`ZIP indi · ${name}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "ZIP hatası";
      pushLog("error", `ZIP: ${msg}`);
      this.callbacks.onStatus(msg);
    }
  }

  private async downloadMany(paths: string[]): Promise<void> {
    for (const p of paths) {
      const entry = this.entries.find((e) => e.path === p);
      await this.download(p, entry?.size || 0);
    }
  }

  private async download(filePath: string, expectedSize = 0): Promise<void> {
    if (!this.active || !filePath) return;
    const fileName = filePath.split("/").pop() || "dosya";
    const meter = new TransferMeter();
    meter.begin();
    const report = (ratio: number, loaded: number, total: number) => {
      meter.update(loaded);
      this.progressFill.style.width = `${Math.round(Math.min(ratio, 1) * 100)}%`;
      this.progressText.textContent = total
        ? `%${Math.round(Math.min(ratio, 1) * 100)} · ${formatBytes(loaded)}/${formatBytes(total)} · ${meter.label(total)}`
        : `${formatBytes(loaded)}`;
    };

    try {
      this.callbacks.onStatus(`Çekiliyor: ${fileName}`);
      this.stickyEl.classList.remove("hidden");
      const url = shareFileUrl(this.active.code, filePath, this.active.baseUrl);

      let saved: SavedFile | null = null;
      try {
        saved = await downloadUrlToDevice(url, fileName, expectedSize || undefined, report);
      } catch (streamErr) {
        const msg = streamErr instanceof Error ? streamErr.message : String(streamErr);
        if (/Boyut uyuşmadı|boş|diske/.test(msg)) throw streamErr;
        saved = null;
      }

      if (!saved) {
        const { blob } = await downloadShareFile(this.active.code, filePath, this.active.baseUrl, report);
        if (expectedSize && blob.size !== expectedSize) {
          throw new Error(`İndirme bozuk: ${formatBytes(blob.size)} ≠ ${formatBytes(expectedSize)}`);
        }
        saved = await saveDownload(blob, fileName);
      }

      const bytes = saved.size || expectedSize || 0;
      this.progressFill.style.width = "100%";
      this.progressText.textContent = bytes ? `Tamam · ${formatBytes(bytes)}` : "Tamam";
      this.showActions(saved);
      pushHistory({ kind: "pull", title: fileName, detail: saved.path || formatBytes(bytes), path: saved.path });
      this.callbacks.onStatus(`İndi (${formatBytes(saved.size || 0)}): ${saved.path || saved.fileName}`);
      const settings = loadSettings();
      if (settings.notifyDone) void notifyDone("Sun-Share", `${fileName} indi`);
      if (settings.autoOpen) {
        void openSavedFile(saved).catch(() => undefined);
      }
    } catch (err) {
      this.callbacks.onStatus(err instanceof Error ? err.message : "İndirme hatası");
      this.progressText.textContent = "Hata";
    }
  }
}

function rowHtml(e: TreeEntry, checked: boolean): string {
  if (e.type === "dir") {
    return `
      <div class="tree-row dir">
        <button type="button" class="file-main" data-open="${escapeAttr(e.path)}" data-type="dir">
          <span>📁</span><span class="tree-name">${escapeHtml(e.name)}</span>
        </button>
      </div>`;
  }
  const size = e.size || 0;
  return `
    <div class="tree-row ${checked ? "selected" : ""}">
      <input type="checkbox" data-sel="${escapeAttr(e.path)}" ${checked ? "checked" : ""} />
      <button type="button" class="file-main" data-open="${escapeAttr(e.path)}" data-type="file">
        <span>${iconFor(e.name)}</span>
        <span class="tree-name">${escapeHtml(e.name)}</span>
        <span class="tree-meta">${formatBytes(size)}</span>
      </button>
      <button type="button" class="btn primary" data-pull="${escapeAttr(e.path)}" data-size="${size}">Çek</button>
    </div>`;
}

function iconFor(name: string): string {
  const n = name.toLowerCase();
  if (IMAGE_RE.test(n)) return "🖼️";
  if (/\.apk$/.test(n)) return "🤖";
  if (/\.(mp4|mov|mkv|webm)$/.test(n)) return "🎬";
  if (/\.(mp3|m4a|ogg|wav|flac)$/.test(n)) return "🎵";
  if (/\.pdf$/.test(n)) return "📕";
  if (/\.(txt|md|json)$/.test(n)) return "📄";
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
