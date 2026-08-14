import { getApiBase, setApiBase } from "./apiBase";
import { fetchInfo, type ServerInfo } from "./shareApi";

export type ConnectionCallbacks = {
  onStatus: (text: string) => void;
};

export class ConnectionController {
  private callbacks: ConnectionCallbacks;
  private poll: number | null = null;

  constructor(root: HTMLElement, callbacks: ConnectionCallbacks) {
    this.callbacks = callbacks;
    const current = getApiBase();
    root.innerHTML = `
      <div class="panel">
        <p class="lede">
          Telefonda PC adresini bir kez kaydet. PC’de KodKöprü uygulaması açık olmalı (aynı Wi‑Fi).
        </p>
        <label class="file-label">
          <span>PC adresi</span>
          <input id="conn-url" class="code-input" style="letter-spacing:0;font-size:1rem;text-transform:none"
            placeholder="http://192.168.1.111:8787" value="${escapeAttr(current)}" />
        </label>
        <div class="btn-row">
          <button type="button" class="btn primary" id="conn-save">Kaydet ve bağlan</button>
          <button type="button" class="btn ghost" id="conn-refresh">Yenile</button>
        </div>
        <div class="meta" id="conn-box">Durum bekleniyor…</div>
        <div class="meta">
          <div><strong>PC</strong>: uygulamayı aç → Bağlantı’daki IP’yi telefona yaz</div>
          <div><strong>Telefon</strong>: bu adresi kaydet → Paylaşılan Klasörler</div>
        </div>
      </div>
    `;

    const box = root.querySelector("#conn-box")!;
    const input = root.querySelector<HTMLInputElement>("#conn-url")!;

    const paint = (info: ServerInfo) => {
      box.innerHTML = `
        <div class="ok">Bağlı: <strong>${escapeHtml(info.name)}</strong></div>
        <div>Port ${info.port} · aktif paylaşım ${info.activeShares}</div>
        <div class="mono">${info.urls.map((u) => escapeHtml(u)).join("<br>") || "—"}</div>
      `;
    };

    const load = async () => {
      try {
        const info = await fetchInfo();
        paint(info);
        // If we're on the PC server itself, show URLs for the phone
        if (!getApiBase() && info.urls[0]) {
          input.placeholder = info.urls[0];
        }
        this.callbacks.onStatus("PC’ye bağlı.");
      } catch (err) {
        box.innerHTML = `<div>${escapeHtml(err instanceof Error ? err.message : "Bağlantı yok")}</div>
          <div>PC’de KodKöprü’yü açıp aynı Wi‑Fi’de olduğundan emin ol.</div>`;
        this.callbacks.onStatus("Bağlantı yok.");
      }
    };

    root.querySelector("#conn-save")!.addEventListener("click", () => {
      let url = input.value.trim();
      if (url && !/^https?:\/\//i.test(url)) url = `http://${url}`;
      setApiBase(url);
      this.callbacks.onStatus(url ? `Kayıt: ${url}` : "Adres temizlendi (aynı origin).");
      void load();
    });
    root.querySelector("#conn-refresh")!.addEventListener("click", () => void load());
    void load();
    this.poll = window.setInterval(() => void load(), 10000);
  }

  destroy(): void {
    if (this.poll !== null) clearInterval(this.poll);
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
