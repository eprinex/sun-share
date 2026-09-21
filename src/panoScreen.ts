import { readClipboardContent } from "./clipboardStudio";
import { filesToItems, publishFiles } from "./quickShare";
import { listShareTargets, type ShareTarget } from "./shareHost";
import { loadCachedDevices, type LanDevice } from "./discovery";
import { pushHistory } from "./history";
import { pushLog } from "./eventLog";
import { showToast } from "./toast";
import { loadSettings } from "./theme";
import { notifyDone } from "./notify";
import { requestMicPermission } from "./native";
import { pickRecorderMime, recorderExtension } from "./voiceRecord";
import { sendPaste } from "./pasteApi";
import { getClientId, getClientName } from "./presence";
import { getApiBase } from "./apiBase";
import { fetchInfo } from "./shareApi";

export type PanoCallbacks = {
  onStatus: (text: string) => void;
  onShared: (code: string, title: string) => void;
};

export class PanoController {
  private callbacks: PanoCallbacks;
  private noteEl: HTMLTextAreaElement;
  private previewEl: HTMLElement;
  private voiceBtn: HTMLButtonElement;
  private targetEl: HTMLSelectElement;
  private devices: LanDevice[] = [];
  private recorder: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private clip: { kind: "text" | "image"; text?: string; file?: File } | null = null;

  constructor(root: HTMLElement, callbacks: PanoCallbacks) {
    this.callbacks = callbacks;
    root.innerHTML = `
      <div class="card">
        <label class="field-label">
          Hedef cihaz
          <select id="pa-target" class="target-select">
            <option value="network">PC (bu ağ)</option>
          </select>
        </label>
      </div>

      <div class="card">
        <h3 class="card-title">✏️ Hızlı not</h3>
        <p class="lede tight">Metin karşı cihaza gider. Kabul edilince doğrudan panoya yapışır — .txt dosyası yok.</p>
        <textarea class="text-input" id="pa-note" placeholder="Metni yaz…"></textarea>
        <div class="btn-row">
          <button type="button" class="btn primary" id="pa-note-send">Notu gönder</button>
        </div>
      </div>

      <div class="card">
        <h3 class="card-title">📋 Pano</h3>
        <p class="lede tight">Bu telefondaki/PC’deki kopyalanmış metni oku. Metin doğrudan yapışır.</p>
        <div id="pa-preview"><div class="empty-card">Henüz okunmadı.</div></div>
        <div class="btn-row">
          <button type="button" class="btn ghost" id="pa-read">Panoyu oku</button>
          <button type="button" class="btn primary" id="pa-send" disabled>Gönder</button>
        </div>
      </div>

      <div class="card">
        <h3 class="card-title">🎙️ Sesli not</h3>
        <p class="lede tight">Kaydet → seçili cihaza ses dosyası olarak gider.</p>
        <div class="btn-row">
          <button type="button" class="btn primary" id="pa-voice">Kaydı başlat</button>
        </div>
        <div class="progress-text" id="pa-voice-status"></div>
      </div>
    `;

    this.noteEl = root.querySelector("#pa-note")!;
    this.previewEl = root.querySelector("#pa-preview")!;
    this.voiceBtn = root.querySelector("#pa-voice")!;
    this.targetEl = root.querySelector("#pa-target")!;

    root.querySelector("#pa-note-send")!.addEventListener("click", () => void this.sendNote());
    root.querySelector("#pa-read")!.addEventListener("click", () => void this.readClip());
    root.querySelector("#pa-send")!.addEventListener("click", () => void this.sendClip());
    this.voiceBtn.addEventListener("click", () => void this.toggleVoice(root));
    void this.refreshTargets();
  }

  destroy(): void {
    if (this.recorder && this.recorder.state !== "inactive") this.recorder.stop();
  }

  setNote(text: string): void {
    this.noteEl.value = text;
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
      `<option value="network">PC (bu ağ) — kabul edince panoya yapışır</option>`,
      ...this.devices.map(
        (d) =>
          `<option value="${escapeAttr(d.deviceId)}" ${d.deviceId === prefer ? "selected" : ""}>${escapeHtml(d.deviceName)} (${escapeHtml(d.baseUrl.replace(/^https?:\/\//, ""))})</option>`,
      ),
    ];
    this.targetEl.innerHTML = opts.join("");
  }

  private async pasteHost(): Promise<{ baseUrl: string; toDeviceId: string }> {
    const target = this.currentTarget();
    if (target.kind === "device") {
      return { baseUrl: target.device.baseUrl, toDeviceId: "host" };
    }
    const base = getApiBase() || "http://127.0.0.1:8787";
    return { baseUrl: base, toDeviceId: "host" };
  }

  private async sendNote(): Promise<void> {
    const text = this.noteEl.value.trim();
    if (!text) {
      showToast("Önce metin yaz");
      return;
    }
    await this.sendDirectPaste(text);
    this.noteEl.value = "";
  }

  private async readClip(): Promise<void> {
    this.previewEl.innerHTML = `<div class="empty-card">Okunuyor…</div>`;
    const sendBtn = document.querySelector<HTMLButtonElement>("#pa-send");
    try {
      this.clip = await readClipboardContent();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Pano okunamadı";
      pushLog("error", `Pano: ${msg}`);
      this.previewEl.innerHTML = `<div class="empty-card">${escapeHtml(msg)}</div>`;
      if (sendBtn) sendBtn.disabled = true;
      return;
    }
    if (!this.clip) {
      this.previewEl.innerHTML = `
        <div class="empty-card">
          Pano boş veya sistem izni yok.<br/>
          Metni buraya yapıştır:
          <textarea id="pa-manual" class="text-input" rows="3" placeholder="Yapıştır…" style="margin-top:0.6rem"></textarea>
        </div>`;
      const ta = this.previewEl.querySelector<HTMLTextAreaElement>("#pa-manual");
      ta?.addEventListener("input", () => {
        const text = ta.value.trim();
        this.clip = text ? { kind: "text", text } : null;
        if (sendBtn) sendBtn.disabled = !text;
      });
      if (sendBtn) sendBtn.disabled = true;
      return;
    }
    if (this.clip.kind === "text") {
      this.previewEl.innerHTML = `<pre class="preview-text"></pre>`;
      this.previewEl.querySelector("pre")!.textContent = this.clip.text || "";
    } else if (this.clip.file) {
      const url = URL.createObjectURL(this.clip.file);
      this.previewEl.innerHTML = `<img class="preview-img" src="${url}" alt="Pano" />`;
    }
    if (sendBtn) sendBtn.disabled = false;
  }

  private async sendClip(): Promise<void> {
    if (!this.clip) return;
    if (this.clip.kind === "text" && this.clip.text) {
      await this.sendDirectPaste(this.clip.text);
      return;
    }
    if (this.clip.file) {
      await this.publishFiles(filesToItems([this.clip.file]), this.clip.file.name);
    }
  }

  private async sendDirectPaste(text: string): Promise<void> {
    try {
      await this.refreshTargets();
      const { baseUrl, toDeviceId } = await this.pasteHost();
      this.callbacks.onStatus("Karşı cihaza gönderiliyor…");
      await sendPaste(baseUrl, {
        text,
        toDeviceId,
        fromName: getClientName(),
        fromId: getClientId(),
      });
      const info = await fetchInfo(baseUrl).catch(() => null);
      const who = info?.deviceName || "cihaz";
      pushLog("ok", `Yapıştırma teklifi → ${who}`);
      pushHistory({ kind: "send", title: "Hızlı not", detail: `Yapıştır → ${who}` });
      showToast(`${who} kabul ederse metin panoya yapışır`);
      this.callbacks.onStatus(`Bekleniyor: ${who} kabul etsin`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Gönderilemedi";
      pushLog("error", `Yapıştır: ${msg}`);
      showToast(msg);
      this.callbacks.onStatus(msg);
    }
  }

  private async toggleVoice(root: HTMLElement): Promise<void> {
    const status = root.querySelector<HTMLElement>("#pa-voice-status")!;
    if (this.recorder && this.recorder.state === "recording") {
      this.recorder.stop();
      return;
    }
    try {
      status.textContent = "Mikrofon izni isteniyor…";
      await requestMicPermission();
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error("Bu cihazda mikrofon API’si yok");
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true },
      });
      this.chunks = [];
      const mime = pickRecorderMime((t) =>
        typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported
          ? MediaRecorder.isTypeSupported(t)
          : false,
      );
      this.recorder = mime
        ? new MediaRecorder(stream, { mimeType: mime })
        : new MediaRecorder(stream);
      this.recorder.ondataavailable = (e) => {
        if (e.data.size) this.chunks.push(e.data);
      };
      this.recorder.onerror = () => {
        status.textContent = "Kayıt hatası";
        stream.getTracks().forEach((t) => t.stop());
      };
      this.recorder.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const type = this.recorder?.mimeType || mime || "audio/webm";
        const blob = new Blob(this.chunks, { type });
        const ext = recorderExtension(type);
        const file = new File([blob], `sesli-not-${Date.now()}.${ext}`, { type: blob.type });
        this.voiceBtn.textContent = "Kaydı başlat";
        if (!blob.size) {
          status.textContent = "Kayıt boş — tekrar dene";
          return;
        }
        status.textContent = `Kayıt hazır · ${(blob.size / 1024).toFixed(0)} KB — gönderiliyor…`;
        void this.publishFiles(filesToItems([file]), file.name);
      };
      this.recorder.start();
      this.voiceBtn.textContent = "⏹ Durdur & gönder";
      status.textContent = "Kayıt sürüyor…";
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Mikrofon açılamadı";
      status.textContent = msg.includes("Permission") || msg.includes("izin")
        ? "Mikrofon izni reddedildi. Ayarlar → Uygulamalar → Sun-Share → Mikrofon’u aç."
        : msg;
      pushLog("error", `Sesli not: ${msg}`);
    }
  }

  private async publishFiles(
    items: ReturnType<typeof filesToItems>,
    title: string,
  ): Promise<void> {
    try {
      await this.refreshTargets();
      this.callbacks.onStatus("Gönderiliyor…");
      const result = await publishFiles(items, title, this.currentTarget(), (_r, label) =>
        this.callbacks.onStatus(label),
      );
      pushHistory({ kind: "send", title: result.title, detail: result.code, code: result.code });
      pushLog("ok", `Ses/dosya gönderildi ${result.code}`);
      if (loadSettings().notifyDone) void notifyDone("Sun-Share", `${result.title} gönderildi`);
      showToast(`Gönderildi · ${result.code}`, {
        label: "Ortak’ta aç",
        onClick: () => this.callbacks.onShared(result.code, result.title),
      });
      this.callbacks.onStatus(`Gönderildi · ${result.code}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Gönderim hatası";
      pushLog("error", `Pano: ${msg}`);
      showToast(msg);
      this.callbacks.onStatus(msg);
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
