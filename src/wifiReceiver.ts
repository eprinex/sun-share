import {
  downloadRoom,
  fetchInfo,
  formatBytes,
  formatSpeed,
  getRoom,
  listRooms,
  type RoomInfo,
} from "./wifiApi";

export type WifiReceiverCallbacks = {
  onStatus: (text: string) => void;
};

export class WifiReceiverController {
  private codeInput: HTMLInputElement;
  private listEl: HTMLElement;
  private detailEl: HTMLElement;
  private progressFill: HTMLElement;
  private progressText: HTMLElement;
  private fetchBtn: HTMLButtonElement;
  private refreshBtn: HTMLButtonElement;
  private downloadBtn: HTMLButtonElement;
  private blob: Blob | null = null;
  private fileName = "indirilen";
  private poll: number | null = null;
  private callbacks: WifiReceiverCallbacks;

  constructor(root: HTMLElement, callbacks: WifiReceiverCallbacks) {
    this.callbacks = callbacks;
    root.innerHTML = `
      <div class="panel">
        <p class="lede">
          PC’deki <strong>toka kodunu</strong> yaz (ör. MAVI47) veya aşağıdaki aktif odalardan seç.
          QR / kamera yok — saf Wi‑Fi.
        </p>
        <div class="meta" id="wifi-recv-info">Bağlanıyor…</div>
        <label class="file-label">
          <span>Toka kodu</span>
          <input id="wifi-code-input" class="code-input" placeholder="MAVI47" autocomplete="off" spellcheck="false" />
        </label>
        <div class="btn-row">
          <button type="button" class="btn primary" id="wifi-fetch">Kodu aç</button>
          <button type="button" class="btn ghost" id="wifi-refresh">Odaları yenile</button>
          <button type="button" class="btn accent" id="wifi-dl" disabled>İndir</button>
        </div>
        <div class="progress-wrap">
          <div class="progress-bar"><div class="progress-fill" id="wifi-dl-fill"></div></div>
          <div class="progress-text" id="wifi-dl-text">Bekleniyor</div>
        </div>
        <div class="meta" id="wifi-recv-detail">Henüz oda seçilmedi.</div>
        <div class="room-list" id="wifi-room-list"></div>
      </div>
    `;

    this.codeInput = root.querySelector("#wifi-code-input")!;
    this.listEl = root.querySelector("#wifi-room-list")!;
    this.detailEl = root.querySelector("#wifi-recv-detail")!;
    this.progressFill = root.querySelector("#wifi-dl-fill")!;
    this.progressText = root.querySelector("#wifi-dl-text")!;
    this.fetchBtn = root.querySelector("#wifi-fetch")!;
    this.refreshBtn = root.querySelector("#wifi-refresh")!;
    this.downloadBtn = root.querySelector("#wifi-dl")!;
    const infoEl = root.querySelector("#wifi-recv-info")!;

    this.fetchBtn.addEventListener("click", () => void this.openCode());
    this.refreshBtn.addEventListener("click", () => void this.refreshRooms());
    this.downloadBtn.addEventListener("click", () => this.save());
    this.codeInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") void this.openCode();
    });

    void fetchInfo()
      .then((info) => {
        infoEl.innerHTML = `
          <div><strong>${escapeHtml(info.name)}</strong> · port ${info.port}</div>
          <div class="mono">${info.urls.map((u) => escapeHtml(u)).join(" · ") || "—"}</div>
        `;
        this.callbacks.onStatus("Wi‑Fi Al hazır — kodu gir.");
        void this.refreshRooms();
        this.poll = window.setInterval(() => void this.refreshRooms(), 4000);
      })
      .catch((err) => {
        infoEl.innerHTML = `<div>Sunucu yok: <code>npm run wifi</code></div>
          <div>${escapeHtml(err instanceof Error ? err.message : "Hata")}</div>`;
        this.callbacks.onStatus("npm run wifi ile sunucuyu aç.");
      });
  }

  destroy(): void {
    if (this.poll !== null) clearInterval(this.poll);
  }

  private async refreshRooms(): Promise<void> {
    try {
      const rooms = await listRooms();
      if (!rooms.length) {
        this.listEl.innerHTML = `<div class="meta">Aktif oda yok. PC’de Wi‑Fi Gönder ile oda aç.</div>`;
        return;
      }
      this.listEl.innerHTML = rooms
        .map(
          (r) => `
        <button type="button" class="room-item" data-code="${escapeHtml(r.code)}">
          <strong>${escapeHtml(r.code)}</strong>
          <span>${escapeHtml(r.fileName)} · ${formatBytes(r.size)}</span>
        </button>`,
        )
        .join("");
      for (const btn of this.listEl.querySelectorAll<HTMLButtonElement>(".room-item")) {
        btn.addEventListener("click", () => {
          this.codeInput.value = btn.dataset.code || "";
          void this.openCode();
        });
      }
    } catch {
      /* ignore poll errors */
    }
  }

  private async openCode(): Promise<void> {
    const code = this.codeInput.value.trim().toUpperCase();
    if (!code) {
      this.callbacks.onStatus("Toka kodu gir.");
      return;
    }
    this.fetchBtn.disabled = true;
    this.downloadBtn.disabled = true;
    this.blob = null;
    this.progressFill.style.width = "0%";
    this.callbacks.onStatus(`Oda ${code} açılıyor…`);
    try {
      const room = await getRoom(code);
      this.detailEl.innerHTML = `
        <div><strong>${escapeHtml(room.fileName)}</strong></div>
        <div>${formatBytes(room.size)} · kod ${escapeHtml(room.code)}</div>
      `;
      await this.pull(room);
    } catch (err) {
      this.detailEl.textContent =
        err instanceof Error ? err.message : "Oda açılamadı";
      this.callbacks.onStatus(
        err instanceof Error ? err.message : "Oda açılamadı",
      );
      this.progressText.textContent = "Hata";
    } finally {
      this.fetchBtn.disabled = false;
    }
  }

  private async pull(room: RoomInfo): Promise<void> {
    const t0 = performance.now();
    let lastLoaded = 0;
    let lastT = t0;
    this.progressText.textContent = "İndiriliyor…";
    const { blob, fileName } = await downloadRoom(
      room.code,
      (ratio, loaded, total) => {
        this.progressFill.style.width = `${Math.round(ratio * 100)}%`;
        const now = performance.now();
        const dt = (now - lastT) / 1000;
        const speed =
          dt > 0.2 ? formatSpeed((loaded - lastLoaded) / dt) : "…";
        if (dt > 0.2) {
          lastLoaded = loaded;
          lastT = now;
        }
        this.progressText.textContent = total
          ? `%${Math.round(ratio * 100)} · ${formatBytes(loaded)} / ${formatBytes(total)} · ${speed}`
          : `${formatBytes(loaded)} · ${speed}`;
      },
    );
    const dt = (performance.now() - t0) / 1000;
    this.blob = blob;
    this.fileName = fileName;
    this.downloadBtn.disabled = false;
    this.progressFill.style.width = "100%";
    this.progressText.textContent = `Tamam · ortalama ${formatSpeed(blob.size / Math.max(dt, 0.001))}`;
    this.detailEl.innerHTML += `<div class="ok">İndirmeye hazır</div>`;
    this.callbacks.onStatus("Dosya hazır — İndir.");
  }

  private save(): void {
    if (!this.blob) return;
    const url = URL.createObjectURL(this.blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = this.fileName;
    a.click();
    URL.revokeObjectURL(url);
  }
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}
