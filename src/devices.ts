import { setApiBase } from "./apiBase";
import { loadCachedDevices, rememberManualHost, type LanDevice } from "./discovery";
import { fullDeviceRefresh, pingMs } from "./presence";
import { loadHistory } from "./history";
import { fetchInfo } from "./shareApi";

export type DevicesCallbacks = {
  onStatus: (text: string) => void;
  onSendToDevice?: (deviceId: string) => void;
};

export class DevicesController {
  private listEl: HTMLElement;
  private progEl: HTMLElement;
  private lanEl: HTMLElement;
  private histEl: HTMLElement;
  private callbacks: DevicesCallbacks;
  private devices: LanDevice[] = [];
  private pings = new Map<string, number | null>();

  constructor(root: HTMLElement, callbacks: DevicesCallbacks) {
    this.callbacks = callbacks;
    root.innerHTML = `
      <div class="panel devices-panel">
        <div class="hero-strip">
          <div>
            <h2 class="section-title">Cihazlar</h2>
            <p class="lede tight">
              Aynı Wi‑Fi’deki Sun-Share host’ları ve bağlı istemciler.
            </p>
          </div>
          <button type="button" class="btn primary" id="dev-scan">Tara</button>
        </div>

        <div class="lan-banner" id="dev-lan"></div>

        <div class="join-row">
          <input id="dev-ip" class="target-select" placeholder="PC IP — örn. 192.168.1.20" />
          <button type="button" class="btn accent" id="dev-add">Ekle</button>
        </div>

        <div class="progress-text" id="dev-prog">Hazır</div>
        <div class="device-grid" id="dev-list"></div>

        <h3 class="section-title" style="margin-top:1.25rem;font-size:1.05rem">Son işlemler</h3>
        <div id="dev-history" class="history-list"></div>
      </div>
    `;
    this.listEl = root.querySelector("#dev-list")!;
    this.progEl = root.querySelector("#dev-prog")!;
    this.lanEl = root.querySelector("#dev-lan")!;
    this.histEl = root.querySelector("#dev-history")!;
    root.querySelector("#dev-scan")!.addEventListener("click", () => void this.scan());
    root.querySelector("#dev-add")!.addEventListener("click", () => void this.addManual());
    this.devices = loadCachedDevices();
    this.render();
    this.renderHistory();
    void this.showLocalLan();
    void this.scan();
  }

  destroy(): void {
    /* noop */
  }

  private async showLocalLan(): Promise<void> {
    try {
      const info = await fetchInfo("http://127.0.0.1:8787");
      const urls = info.urls?.length
        ? info.urls
        : (info.ips || []).map((ip) => `http://${ip}:8787`);
      if (!urls.length) {
        this.lanEl.innerHTML = "";
        return;
      }
      this.lanEl.innerHTML = `
        <div class="lan-card">
          <div class="pill">Bu PC</div>
          <strong>${escapeHtml(info.deviceName || info.name || "Sun-Share")}</strong>
          <div class="lan-urls">
            ${urls.map((u) => `<code class="lan-url">${escapeHtml(u.replace(/^https?:\/\//, ""))}</code>`).join("")}
          </div>
          <div class="muted">Telefonda bu IP’yi Ekle ile kaydet</div>
        </div>`;
    } catch {
      this.lanEl.innerHTML = `
        <div class="empty-card">
          Yerel host görünmüyor. PC’de Sun-Share açık olsun; telefonda IP ekle.
        </div>`;
    }
  }

  private async addManual(): Promise<void> {
    const input = document.querySelector<HTMLInputElement>("#dev-ip");
    let raw = (input?.value || "").trim();
    if (!raw) {
      this.callbacks.onStatus("IP gir");
      return;
    }
    if (!/^https?:\/\//i.test(raw)) raw = `http://${raw}`;
    if (!/:(\d+)\/?$/.test(raw)) raw = `${raw.replace(/\/$/, "")}:8787`;
    rememberManualHost(raw);
    setApiBase(raw);
    this.progEl.textContent = "Ekleniyor…";
    await this.scan();
    if (input) input.value = "";
  }

  private render(): void {
    if (!this.devices.length) {
      this.listEl.innerHTML = `
        <div class="empty-card">
          Cihaz yok. PC’de Sun-Share açık olsun → Tara, veya IP ekle.
        </div>`;
      return;
    }
    this.listEl.innerHTML = this.devices
      .map((d) => {
        const ping = this.pings.get(d.deviceId);
        const pingLabel =
          ping == null ? "…" : ping < 0 ? "—" : `${ping} ms`;
        return `
      <article class="device-card">
        <div class="device-card-top">
          <strong>${escapeHtml(d.deviceName)}</strong>
          <span class="pill">${d.activeShares} paylaşım</span>
        </div>
        <div class="mono subtle">${escapeHtml(d.baseUrl)}</div>
        <div class="muted">gecikme ${pingLabel}</div>
        <div class="btn-row">
          <button type="button" class="btn primary btn-mini" data-send="${escapeAttr(d.deviceId)}">Bu cihaza gönder</button>
          <button type="button" class="btn ghost btn-mini" data-prefer="${escapeAttr(d.baseUrl)}">Hedef yap</button>
        </div>
      </article>`;
      })
      .join("");

    for (const btn of this.listEl.querySelectorAll<HTMLButtonElement>("[data-prefer]")) {
      btn.addEventListener("click", () => {
        const url = btn.dataset.prefer || "";
        setApiBase(url);
        rememberManualHost(url);
        this.callbacks.onStatus(`Hedef: ${url}`);
      });
    }
    for (const btn of this.listEl.querySelectorAll<HTMLButtonElement>("[data-send]")) {
      btn.addEventListener("click", () => {
        const id = btn.dataset.send || "";
        sessionStorage.setItem("sunshare.preferDevice", id);
        this.callbacks.onSendToDevice?.(id);
      });
    }
  }

  private renderHistory(): void {
    const items = loadHistory();
    if (!items.length) {
      this.histEl.innerHTML = `<div class="empty-card">Henüz işlem yok.</div>`;
      return;
    }
    this.histEl.innerHTML = items
      .map(
        (h) => `
      <div class="history-item">
        <span class="pill">${h.kind === "send" ? "Gönder" : "Çek"}</span>
        <strong>${escapeHtml(h.title)}</strong>
        <span class="muted">${escapeHtml(h.detail)}</span>
      </div>`,
      )
      .join("");
  }

  private async scan(): Promise<void> {
    this.progEl.textContent = "Ağ taranıyor…";
    this.callbacks.onStatus("Cihazlar aranıyor…");
    try {
      this.devices = await fullDeviceRefresh((done, total, found) => {
        this.progEl.textContent = `Tarama %${Math.round((done / Math.max(total, 1)) * 100)} · ${found} bulundu`;
      });
      this.render();
      // Ping in background
      void Promise.all(
        this.devices.map(async (d) => {
          this.pings.set(d.deviceId, await pingMs(d.baseUrl));
          this.render();
        }),
      );
      this.progEl.textContent = `${this.devices.length} cihaz`;
      this.callbacks.onStatus(
        this.devices.length
          ? `${this.devices.length} cihaz hazır`
          : "Cihaz yok — IP ekle veya PC’yi aç",
      );
      void this.showLocalLan();
      this.renderHistory();
    } catch (err) {
      this.progEl.textContent =
        err instanceof Error ? err.message : "Tarama hatası";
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
