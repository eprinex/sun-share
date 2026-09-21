import QRCode from "qrcode";
import { getApiBase, setApiBase } from "./apiBase";
import {
  loadCachedDevices,
  loadManualHosts,
  probeDeviceResult,
  rememberManualHost,
  saveDevices,
  type LanDevice,
} from "./discovery";
import { pushLog } from "./eventLog";
import { fullDeviceRefresh, pingMs } from "./presence";
import { isLanClientLocation } from "./scanPlan";
import { fetchInfo } from "./shareApi";
import {
  loadDevicePrefs,
  orderDevices,
  setAlias,
  togglePin,
} from "./devicePrefs";
import { parsePairUrl } from "./qrJoin";
import { nativeExtras, isElectron, requestCameraPermission } from "./native";
import { showToast } from "./toast";

export type DevicesCallbacks = {
  onStatus: (text: string) => void;
  onSendToDevice?: (deviceId: string) => void;
};

export class DevicesController {
  private listEl: HTMLElement;
  private progEl: HTMLElement;
  private lanEl: HTMLElement;
  private callbacks: DevicesCallbacks;
  private devices: LanDevice[] = [];
  private pings = new Map<string, number | null>();
  private radar: number | null = null;

  constructor(root: HTMLElement, callbacks: DevicesCallbacks) {
    this.callbacks = callbacks;
    root.innerHTML = `
      <div class="card" id="dev-lan"></div>

      <div class="card">
        <div style="display:flex;gap:0.5rem">
          <input id="dev-ip" class="text-input" placeholder="PC IP — örn. 192.168.1.111" />
          <button type="button" class="btn primary" id="dev-add">Ekle</button>
        </div>
        <div class="btn-row">
          <button type="button" class="btn ghost btn-mini" id="dev-scan">🔍 Ağı tara</button>
          <button type="button" class="btn ghost btn-mini" id="dev-qr">📷 QR ile eşle</button>
          <input type="file" id="dev-qr-file" accept="image/*" class="hidden" />
        </div>
        <div class="progress-text" id="dev-prog">Hazır</div>
      </div>

      <div class="device-list" id="dev-list"></div>
    `;
    this.listEl = root.querySelector("#dev-list")!;
    this.progEl = root.querySelector("#dev-prog")!;
    this.lanEl = root.querySelector("#dev-lan")!;
    root.querySelector("#dev-scan")!.addEventListener("click", () => void this.scan());
    root.querySelector("#dev-add")!.addEventListener("click", () => void this.addManual());
    root.querySelector("#dev-qr")!.addEventListener("click", () => void this.scanQr(root));
    root.querySelector("#dev-qr-file")!.addEventListener("change", (e) => {
      const file = (e.target as HTMLInputElement).files?.[0];
      if (file) void this.decodeQrFile(file);
    });
    this.devices = loadCachedDevices();
    this.render();
    void this.showLocalLan();
    void this.mergeBeacons();

    const phoneNeedsIp =
      isLanClientLocation(window.location.port) &&
      !getApiBase() &&
      !loadManualHosts().length;
    if (phoneNeedsIp) {
      this.progEl.textContent = "PC IP yaz → Ekle. Tara boş kalır.";
      pushLog("info", "PC bağlı değil — IP bekleniyor");
    } else {
      void this.scan();
    }
    this.radar = window.setInterval(() => void this.radarTick(), 8000);
  }

  destroy(): void {
    if (this.radar !== null) clearInterval(this.radar);
  }

  /** Y1 radar: bilinen cihazları hafifçe yokla, çevrimiçi durumunu tazele. */
  private async radarTick(): Promise<void> {
    if (!this.devices.length) return;
    await Promise.all(
      this.devices.map(async (d) => {
        this.pings.set(d.deviceId, await pingMs(d.baseUrl));
      }),
    );
    this.render();
    void this.mergeBeacons();
  }

  /** M1: Electron UDP beacon'ları listeye karışır. */
  private async mergeBeacons(): Promise<void> {
    const native = nativeExtras();
    if (!isElectron() || !native.beacons) return;
    try {
      const beacons = await native.beacons();
      let changed = false;
      for (const b of beacons) {
        if (this.devices.some((d) => d.deviceId === b.deviceId)) continue;
        const { device } = await probeDeviceResult(b.baseUrl, 1200);
        if (device) {
          this.devices = [device, ...this.devices];
          changed = true;
        }
      }
      if (changed) {
        saveDevices(this.devices);
        this.render();
        pushLog("ok", "Radar: yeni cihaz bulundu");
      }
    } catch {
      /* beacon opsiyonel */
    }
  }

  private async joinFromUrl(raw: string): Promise<boolean> {
    const parsed = parsePairUrl(raw);
    if (!parsed) {
      showToast("QR’da Sun-Share adresi yok");
      return false;
    }
    this.progEl.textContent = `Bağlanılıyor ${parsed}…`;
    const { device, error } = await probeDeviceResult(parsed, 2500);
    if (!device) {
      const msg = error || "Bağlanamadı";
      pushLog("error", `QR: ${msg}`);
      this.progEl.textContent = msg;
      showToast(msg);
      return false;
    }
    setApiBase(device.baseUrl);
    rememberManualHost(device.baseUrl);
    saveDevices([device, ...this.devices.filter((d) => d.deviceId !== device.deviceId)]);
    this.devices = loadCachedDevices();
    this.render();
    pushLog("ok", `QR ile bağlandı ${device.baseUrl}`);
    showToast(`Bağlandı: ${device.deviceName}`);
    this.progEl.textContent = `Bağlandı: ${device.deviceName}`;
    void this.showLocalLan();
    return true;
  }

  private async decodeQrFromDataUrl(dataUrl: string): Promise<string | null> {
    const { BrowserQRCodeReader } = await import("@zxing/browser");
    const reader = new BrowserQRCodeReader();
    try {
      const result = await reader.decodeFromImageUrl(dataUrl);
      return result.getText();
    } catch {
      return null;
    }
  }

  private async decodeQrFile(file: File): Promise<void> {
    const url = URL.createObjectURL(file);
    try {
      const text = await this.decodeQrFromDataUrl(url);
      if (!text) {
        showToast("Görselde QR bulunamadı");
        return;
      }
      await this.joinFromUrl(text);
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  private async scanQr(root: HTMLElement): Promise<void> {
    const overlay = document.createElement("div");
    overlay.className = "sheet-overlay";
    const canScreen = isElectron() && Boolean(nativeExtras().captureScreens);
    overlay.innerHTML = `
      <div class="sheet">
        <div class="sheet-head">
          <strong>QR ile eşle</strong>
          <button type="button" class="btn ghost btn-mini" data-close>Kapat</button>
        </div>
        <p class="lede tight">Karşı cihazın Cihazlar ekranındaki QR’ı okut. Kamerasız PC: ekranı tara veya QR görseli seç.</p>
        <video id="qr-video" style="width:100%;border-radius:12px;background:#000" muted playsinline></video>
        <div class="btn-row">
          ${canScreen ? `<button type="button" class="btn ghost btn-mini" id="qr-screen">🖥 Ekranı tara</button>` : ""}
          <button type="button" class="btn ghost btn-mini" id="qr-file">🖼 Görsel seç</button>
        </div>
        <div class="progress-text" id="qr-status">Kamera açılıyor…</div>
      </div>
    `;
    root.appendChild(overlay);
    const status = overlay.querySelector<HTMLElement>("#qr-status")!;
    const video = overlay.querySelector<HTMLVideoElement>("#qr-video")!;
    let controls: { stop: () => void } | null = null;
    const close = () => {
      controls?.stop();
      overlay.remove();
    };
    overlay.querySelector("[data-close]")!.addEventListener("click", close);
    overlay.addEventListener("click", (e) => {
      if (e.target === overlay) close();
    });
    overlay.querySelector("#qr-file")!.addEventListener("click", () => {
      close();
      root.querySelector<HTMLInputElement>("#dev-qr-file")?.click();
    });
    overlay.querySelector("#qr-screen")?.addEventListener("click", () => {
      void (async () => {
        status.textContent = "Ekran taranıyor…";
        try {
          const shots = (await nativeExtras().captureScreens?.()) || [];
          for (const shot of shots) {
            const text = await this.decodeQrFromDataUrl(shot.dataUrl);
            if (text && parsePairUrl(text)) {
              close();
              await this.joinFromUrl(text);
              return;
            }
          }
          status.textContent = "Ekranda QR yok. Karşı cihazın QR’ını bu ekrana getir veya görsel seç.";
        } catch (err) {
          status.textContent = err instanceof Error ? err.message : "Ekran taranamadı";
        }
      })();
    });

    try {
      await requestCameraPermission();
      const { BrowserQRCodeReader } = await import("@zxing/browser");
      const reader = new BrowserQRCodeReader();
      controls = await reader.decodeFromVideoDevice(undefined, video, async (result) => {
        if (!result) return;
        const text = result.getText().trim();
        if (!parsePairUrl(text)) return;
        controls?.stop();
        status.textContent = "Bulundu — bağlanılıyor…";
        const ok = await this.joinFromUrl(text);
        if (ok) close();
        else status.textContent = "Bağlanamadı, tekrar dene";
      });
      status.textContent = "QR’ı kameraya göster";
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Kamera açılamadı";
      status.textContent = canScreen
        ? `Kamera yok (${msg}). Ekranı tara veya QR görseli seç.`
        : `Kamera açılamadı. QR görseli seç: ${msg}`;
      pushLog("error", `QR kamera: ${msg}`);
    }
  }

  private async showLocalLan(): Promise<void> {
    const bases = ["http://127.0.0.1:8787", getApiBase()].filter(Boolean);
    for (const base of bases) {
      try {
        const info = await fetchInfo(base);
        let urls = info.urls?.length
          ? [...info.urls]
          : (info.ips || []).map((ip) => `http://${ip}:8787`);
        if (!urls.length && base) urls = [base];
        const onPc = /127\.0\.0\.1|localhost/i.test(base);
        const qrUrl = urls.find((u) => !/127\.0\.0\.1|localhost/i.test(u)) || urls[0];
        let qr = "";
        if (qrUrl) {
          try {
            qr = await QRCode.toDataURL(qrUrl, { margin: 1, width: 220 });
          } catch {
            qr = "";
          }
        }
        this.lanEl.innerHTML = `
          <div class="lan-qr">
            ${qr ? `<img alt="QR" src="${qr}" />` : ""}
            <div class="qr-info">
              <span class="pill">${onPc ? "Bu PC" : "Kayıtlı PC"}</span>
              <strong>${escapeHtml(info.deviceName || info.name || "Sun-Share")}</strong>
              ${urls.map((u) => `<code>${escapeHtml(u.replace(/^https?:\/\//, ""))}</code>`).join("")}
              <span class="muted">${onPc ? "Telefonda “QR ile eşle” — PC’de de aynı butonla karşı QR’ı okut" : "Bu adrese bağlısın · QR’ı diğer cihazda okut"}</span>
              ${info.version ? `<span class="muted">v${escapeHtml(info.version)}</span>` : ""}
            </div>
          </div>`;
        return;
      } catch {
        /* sıradaki */
      }
    }
    this.lanEl.innerHTML = `
      <div class="empty-card">
        PC görünmüyor. Sun-Share PC’de açık olsun; aşağıya IP yazıp Ekle.
      </div>`;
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
    this.progEl.textContent = `Deneniyor ${raw}…`;
    pushLog("info", `PC deneniyor ${raw}`);
    const { device, error } = await probeDeviceResult(raw, 2500);
    if (!device) {
      const msg = error || `${raw} cevap vermedi`;
      pushLog("error", msg);
      this.progEl.textContent = msg;
      this.callbacks.onStatus(msg);
      return;
    }
    setApiBase(device.baseUrl);
    rememberManualHost(device.baseUrl);
    saveDevices([device, ...this.devices.filter((d) => d.deviceId !== device.deviceId)]);
    this.devices = loadCachedDevices();
    this.render();
    this.progEl.textContent = `Bağlandı: ${device.deviceName}`;
    this.callbacks.onStatus(`Bağlandı: ${device.baseUrl}`);
    pushLog("ok", `PC bağlandı ${device.baseUrl}`);
    if (input) input.value = "";
    void this.showLocalLan();
    void this.scan();
  }

  private render(): void {
    if (!this.devices.length) {
      this.listEl.innerHTML = `
        <div class="empty-card">
          Cihaz yok. PC’de Sun-Share açıkken IP yaz → Ekle (ör. 192.168.1.111).
        </div>`;
      return;
    }
    const prefs = loadDevicePrefs();
    const ordered = orderDevices(this.devices, prefs);
    this.listEl.innerHTML = ordered
      .map((d) => {
        const ping = this.pings.get(d.deviceId);
        const online = ping != null && ping >= 0;
        const pingLabel = ping == null ? "…" : ping < 0 ? "çevrimdışı" : `${ping} ms`;
        return `
      <article class="device-card ${d.pinned ? "pinned" : ""}">
        <div class="device-head">
          <span class="online-dot ${online ? "" : "off"}"></span>
          <span class="device-name">${escapeHtml(d.displayName)}</span>
          <button type="button" class="pin-btn ${d.pinned ? "pinned" : ""}" data-pin="${escapeAttr(d.deviceId)}" title="Sabitle">📌</button>
        </div>
        <div class="muted">${escapeHtml(d.baseUrl)} · ${pingLabel} · ${d.activeShares} paylaşım</div>
        <div class="device-actions">
          <button type="button" class="btn primary btn-mini" data-send="${escapeAttr(d.deviceId)}">Bu cihaza gönder</button>
          <button type="button" class="btn ghost btn-mini" data-prefer="${escapeAttr(d.baseUrl)}">Hedef yap</button>
          <button type="button" class="btn ghost btn-mini" data-rename="${escapeAttr(d.deviceId)}">Adlandır</button>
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
        showToast(`Hedef: ${url}`);
      });
    }
    for (const btn of this.listEl.querySelectorAll<HTMLButtonElement>("[data-send]")) {
      btn.addEventListener("click", () => {
        const id = btn.dataset.send || "";
        sessionStorage.setItem("sunshare.preferDevice", id);
        this.callbacks.onSendToDevice?.(id);
      });
    }
    for (const btn of this.listEl.querySelectorAll<HTMLButtonElement>("[data-pin]")) {
      btn.addEventListener("click", () => {
        const pinned = togglePin(btn.dataset.pin || "");
        showToast(pinned ? "Başa sabitlendi" : "Sabitleme kaldırıldı");
        this.render();
      });
    }
    for (const btn of this.listEl.querySelectorAll<HTMLButtonElement>("[data-rename]")) {
      btn.addEventListener("click", () => {
        const id = btn.dataset.rename || "";
        const dev = this.devices.find((d) => d.deviceId === id);
        if (!dev) return;
        const current = loadDevicePrefs().aliases[id] || dev.deviceName;
        const next = window.prompt("Cihaz adı:", current);
        if (next === null) return;
        setAlias(id, next);
        this.render();
      });
    }
  }

  private async scan(): Promise<void> {
    this.progEl.textContent = "Ağ taranıyor…";
    this.callbacks.onStatus("Cihazlar aranıyor…");
    try {
      this.devices = await fullDeviceRefresh(
        (done, total, found) => {
          this.progEl.textContent = `Tarama %${Math.round((done / Math.max(total, 1)) * 100)} · ${found} bulundu`;
        },
        (partial) => {
          this.devices = partial;
          this.render();
          if (partial.length) {
            this.progEl.textContent = `${partial.length} cihaz · tarama sürüyor`;
          }
        },
      );
      this.render();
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
      if (this.devices.length) pushLog("ok", `${this.devices.length} cihaz bulundu`);
      else pushLog("error", "Tarama bitti, cihaz yok");
      void this.showLocalLan();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Tarama hatası";
      this.progEl.textContent = msg;
      pushLog("error", `Tarama: ${msg}`);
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
