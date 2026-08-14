import {
  createRoom,
  fetchInfo,
  formatBytes,
  formatSpeed,
  type CreateRoomResult,
} from "./wifiApi";

export type WifiSenderCallbacks = {
  onStatus: (text: string) => void;
};

export class WifiSenderController {
  private room: CreateRoomResult | null = null;
  private fileInput: HTMLInputElement;
  private metaEl: HTMLElement;
  private codeEl: HTMLElement;
  private urlsEl: HTMLElement;
  private progressFill: HTMLElement;
  private progressText: HTMLElement;
  private sendBtn: HTMLButtonElement;
  private callbacks: WifiSenderCallbacks;

  constructor(root: HTMLElement, callbacks: WifiSenderCallbacks) {
    this.callbacks = callbacks;
    root.innerHTML = `
      <div class="panel">
        <p class="lede">
          <strong>KodKöprü</strong> — QR yok. Dosyayı seç, oda kodunu karşı tarafa söyle.
          Aynı Wi‑Fi’de telefon koda yazıp indirir.
        </p>
        <div class="meta" id="wifi-info">Sunucu bilgisi yükleniyor…</div>
        <label class="file-label">
          <span>Dosya seç</span>
          <input type="file" id="wifi-file" />
        </label>
        <div class="btn-row">
          <button type="button" class="btn primary" id="wifi-send" disabled>Oda aç / Gönder</button>
        </div>
        <div class="progress-wrap">
          <div class="progress-bar"><div class="progress-fill" id="wifi-up-fill"></div></div>
          <div class="progress-text" id="wifi-up-text">Hazır</div>
        </div>
        <div class="code-hero hidden" id="wifi-code-wrap">
          <div class="code-label">Toka kodu</div>
          <div class="code-value" id="wifi-code">————</div>
          <div class="meta" id="wifi-meta"></div>
          <div class="meta" id="wifi-urls"></div>
        </div>
      </div>
    `;

    this.fileInput = root.querySelector("#wifi-file")!;
    this.metaEl = root.querySelector("#wifi-meta")!;
    this.codeEl = root.querySelector("#wifi-code")!;
    this.urlsEl = root.querySelector("#wifi-urls")!;
    this.progressFill = root.querySelector("#wifi-up-fill")!;
    this.progressText = root.querySelector("#wifi-up-text")!;
    this.sendBtn = root.querySelector("#wifi-send")!;
    const infoEl = root.querySelector("#wifi-info")!;
    const codeWrap = root.querySelector("#wifi-code-wrap")!;

    this.fileInput.addEventListener("change", () => {
      this.sendBtn.disabled = !this.fileInput.files?.[0];
    });
    this.sendBtn.addEventListener("click", () => void this.send());

    void fetchInfo()
      .then((info) => {
        infoEl.innerHTML = `
          <div><strong>${escapeHtml(info.name)}</strong> hazır</div>
          <div>Telefonda şu adresi yaz (aynı Wi‑Fi):</div>
          <div class="mono">${info.urls.map((u) => escapeHtml(u)).join("<br>") || "IP bulunamadı"}</div>
          <div>Sonra <em>Wi‑Fi Al</em> sekmesinde toka kodunu gir.</div>
        `;
        this.callbacks.onStatus("Wi‑Fi sunucusu bağlı.");
      })
      .catch((err) => {
        infoEl.innerHTML = `
          <div class="warn" style="margin:0">
            Wi‑Fi sunucusu yok. PC’de şunu çalıştır:
            <code>npm run wifi</code>
            sonra bu adresi aç.
          </div>
          <div>${escapeHtml(err instanceof Error ? err.message : "Hata")}</div>
        `;
        this.callbacks.onStatus("npm run wifi gerekli.");
      });

    void codeWrap;
  }

  destroy(): void {
    /* no streams */
  }

  private async send(): Promise<void> {
    const file = this.fileInput.files?.[0];
    if (!file) return;
    this.sendBtn.disabled = true;
    this.fileInput.disabled = true;
    const t0 = performance.now();
    this.callbacks.onStatus("Dosya odaya yükleniyor…");
    try {
      this.room = await createRoom(file, (ratio) => {
        this.progressFill.style.width = `${Math.round(ratio * 100)}%`;
        this.progressText.textContent = `Yükleniyor %${Math.round(ratio * 100)}`;
      });
      const dt = (performance.now() - t0) / 1000;
      const speed = formatSpeed(file.size / Math.max(dt, 0.001));
      this.progressFill.style.width = "100%";
      this.progressText.textContent = `Hazır · ${speed}`;

      const wrap = document.querySelector("#wifi-code-wrap");
      wrap?.classList.remove("hidden");
      this.codeEl.textContent = this.room.code;
      this.metaEl.innerHTML = `
        <div><strong>${escapeHtml(this.room.fileName)}</strong> · ${formatBytes(this.room.size)}</div>
        <div>Kod ${this.room.expiresInSec / 60} dk geçerli</div>
      `;
      this.urlsEl.innerHTML = `
        <div>Karşı cihaz aynı ağda şu adrese girsin:</div>
        <div class="mono">${this.room.urls.map((u) => escapeHtml(u)).join("<br>")}</div>
        <div>Toka kodunu söyle: <strong>${escapeHtml(this.room.code)}</strong></div>
      `;
      this.callbacks.onStatus(`Toka kodu: ${this.room.code}`);
    } catch (err) {
      this.callbacks.onStatus(
        err instanceof Error ? err.message : "Gönderim hatası",
      );
      this.progressText.textContent = "Hata";
    } finally {
      this.sendBtn.disabled = false;
      this.fileInput.disabled = false;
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
