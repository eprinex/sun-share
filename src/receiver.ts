import {
  assembleFile,
  formatBytes,
  formatDuration,
  parseFrame,
  sha256Hex,
  SPEED_PROFILES,
  type SpeedMode,
  type TransferMeta,
} from "./protocol";
import { decodeGridFromVideo } from "./multiDecode";

export type ReceiverCallbacks = {
  onStatus: (text: string) => void;
};

export class ReceiverController {
  private sessionId: string | null = null;
  private meta: TransferMeta | null = null;
  private chunks = new Map<number, Uint8Array>();
  private startedAt = 0;
  private scanning = false;
  private completed = false;
  private qrHits = 0;
  private newChunks = 0;
  private corruptHits = 0;
  private lastHint = "";
  private gridGuess: number = 2;
  private raf = 0;
  private frameSkip = 0;
  private stream: MediaStream | null = null;
  private workCanvas = document.createElement("canvas");
  private cellCanvas = document.createElement("canvas");
  private seenRecent = new Set<string>();

  private video: HTMLVideoElement;
  private progressEl: HTMLElement;
  private detailEl: HTMLElement;
  private startBtn: HTMLButtonElement;
  private stopBtn: HTMLButtonElement;
  private downloadBtn: HTMLButtonElement;
  private gridSelect: HTMLSelectElement;
  private fileBlob: Blob | null = null;
  private fileName = "indirilen";
  private callbacks: ReceiverCallbacks;

  constructor(root: HTMLElement, callbacks: ReceiverCallbacks) {
    this.callbacks = callbacks;
    const hasMedia = Boolean(navigator.mediaDevices?.getUserMedia);
    const origin = window.location.origin;

    root.innerHTML = `
      <div class="panel receiver-panel">
        <p class="lede">Öneri: Turbo 2×2. MAX yoğunsa paket bozulur — o zaman Turbo/Güvenli kullan.</p>
        <div class="help-card ${hasMedia ? "hidden" : ""}">
          <strong>Kamera kapalıysa</strong>
          <p><code>chrome://flags/#unsafely-treat-insecure-origin-as-secure</code> → <code>${escapeHtml(origin)}</code> → Enabled → Relaunch</p>
        </div>
        <label class="speed">
          Izgara (PC ile aynı)
          <select id="grid-select">
            <option value="1">1×1 Güvenli</option>
            <option value="2" selected>2×2 Turbo / MAX</option>
          </select>
        </label>
        <div class="btn-row">
          <button type="button" class="btn primary" id="start-recv">Taramayı başlat</button>
          <button type="button" class="btn ghost" id="stop-recv" disabled>Durdur</button>
          <button type="button" class="btn accent" id="download-btn" disabled>İndir</button>
        </div>
        <div class="progress-wrap">
          <div class="progress-bar"><div class="progress-fill" id="progress-fill"></div></div>
          <div class="progress-text" id="recv-progress">0 / 0</div>
        </div>
        <div class="meta" id="recv-detail">Kamera henüz açılmadı.</div>
        <div class="video-stage">
          <video id="recv-video" muted autoplay playsinline webkit-playsinline></video>
          <div class="scan-overlay" id="scan-overlay" data-grid="2"></div>
          <div class="scan-badge" id="scan-badge">Bekleniyor</div>
        </div>
      </div>
    `;

    this.video = root.querySelector("#recv-video")!;
    this.progressEl = root.querySelector("#recv-progress")!;
    this.detailEl = root.querySelector("#recv-detail")!;
    this.startBtn = root.querySelector("#start-recv")!;
    this.stopBtn = root.querySelector("#stop-recv")!;
    this.downloadBtn = root.querySelector("#download-btn")!;
    this.gridSelect = root.querySelector("#grid-select")!;

    this.video.setAttribute("playsinline", "true");
    this.video.setAttribute("webkit-playsinline", "true");

    this.startBtn.addEventListener("click", () => void this.start());
    this.stopBtn.addEventListener("click", () => this.stop());
    this.downloadBtn.addEventListener("click", () => this.download());
    this.gridSelect.addEventListener("change", () => {
      this.gridGuess = Number(this.gridSelect.value) || 3;
      document
        .querySelector("#scan-overlay")
        ?.setAttribute("data-grid", String(this.gridGuess));
    });
  }

  destroy(): void {
    this.stop();
  }

  private resetSession(): void {
    this.sessionId = null;
    this.meta = null;
    this.chunks.clear();
    this.completed = false;
    this.fileBlob = null;
    this.qrHits = 0;
    this.newChunks = 0;
    this.corruptHits = 0;
    this.lastHint = "";
    this.seenRecent.clear();
    this.downloadBtn.disabled = true;
    this.updateProgress();
  }

  private setBadge(text: string, ok = false): void {
    const badge = document.querySelector("#scan-badge");
    if (!badge) return;
    badge.textContent = text;
    badge.classList.toggle("ok", ok);
  }

  private async start(): Promise<void> {
    if (this.scanning) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      const msg = "Kamera API’si yok — Chrome bayrağını ayarla.";
      this.detailEl.textContent = msg;
      this.callbacks.onStatus(msg);
      return;
    }

    this.resetSession();
    this.gridGuess = Number(this.gridSelect.value) || 3;
    this.scanning = true;
    this.startedAt = performance.now();
    this.startBtn.disabled = true;
    this.stopBtn.disabled = false;
    this.gridSelect.disabled = true;
    this.setBadge("Açılıyor…");

    try {
      this.stream = await this.openCamera();
      this.video.srcObject = this.stream;
      await this.video.play().catch(() => undefined);
      this.callbacks.onStatus("MAX tarama aktif — tüm ızgarayı çerçeveye sığdır.");
      this.setBadge(`${this.gridGuess}×${this.gridGuess} tarıyor`);
      this.loop();
    } catch (err) {
      this.scanning = false;
      this.startBtn.disabled = false;
      this.stopBtn.disabled = true;
      this.gridSelect.disabled = false;
      const msg = err instanceof Error ? err.message : "Kamera açılamadı";
      this.detailEl.textContent = msg;
      this.callbacks.onStatus(msg);
    }
  }

  private async openCamera(): Promise<MediaStream> {
    const attempts: MediaStreamConstraints[] = [
      {
        audio: false,
        video: {
          facingMode: { ideal: "environment" },
          width: { ideal: 1920 },
          height: { ideal: 1080 },
        },
      },
      { audio: false, video: { facingMode: { ideal: "environment" } } },
      { audio: false, video: true },
    ];
    let last: unknown;
    for (const c of attempts) {
      try {
        return await navigator.mediaDevices.getUserMedia(c);
      } catch (e) {
        last = e;
      }
    }
    throw last instanceof Error ? last : new Error("Kamera açılamadı");
  }

  private loop = (): void => {
    if (!this.scanning) return;
    this.scanOnce();
    this.raf = requestAnimationFrame(this.loop);
  };

  private scanOnce(): void {
    if (!this.scanning || this.completed) return;
    // Decode is heavy for 3×3 — skip every other frame
    this.frameSkip += 1;
    if (this.frameSkip % 2 !== 0) return;

    const grid =
      this.meta?.mode != null
        ? SPEED_PROFILES[this.meta.mode].grid
        : this.gridGuess;

    const texts = decodeGridFromVideo(
      this.video,
      grid,
      this.workCanvas,
      this.cellCanvas,
    );

    for (const text of texts) {
      this.onCode(text);
    }

    if (texts.length) {
      this.setBadge(`+${texts.length} QR`, true);
    }
  }

  stop(): void {
    this.scanning = false;
    cancelAnimationFrame(this.raf);
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.video.srcObject = null;
    this.startBtn.disabled = false;
    this.stopBtn.disabled = true;
    this.gridSelect.disabled = false;
    if (!this.completed) {
      this.callbacks.onStatus("Tarama durduruldu.");
      this.setBadge("Durdu");
    }
  }

  private onCode(text: string): void {
    if (!this.scanning || this.completed) return;
    this.qrHits += 1;
    const parsed = parseFrame(text);
    if (!parsed.ok) {
      if (parsed.reason !== "foreign") {
        this.corruptHits += 1;
        const labels: Record<string, string> = {
          truncated: "yarım QR (çok yoğun/uzak)",
          corrupt: "bozuk paket",
          "bad-b64": "bozuk veri",
          "bad-crc": "CRC hatalı (yanlış okuma)",
        };
        this.lastHint = labels[parsed.reason] ?? parsed.reason;
        this.updateProgress();
      }
      return;
    }

    const frame = parsed.frame;
    // Only dedupe successful full packets
    const key = text.length > 120 ? `${text.slice(0, 40)}:${text.length}` : text;
    if (this.seenRecent.has(key)) return;
    this.seenRecent.add(key);
    if (this.seenRecent.size > 120) {
      const first = this.seenRecent.values().next().value;
      if (first) this.seenRecent.delete(first);
    }

    if (frame.kind === "header") {
      if (this.sessionId && frame.meta.sessionId !== this.sessionId) return;
      if (!this.sessionId) {
        this.sessionId = frame.meta.sessionId;
        this.startedAt = performance.now();
        this.callbacks.onStatus(`Dosya: ${frame.meta.fileName}`);
      }
      this.meta = frame.meta;
      this.gridGuess = SPEED_PROFILES[frame.meta.mode].grid;
      this.gridSelect.value = String(this.gridGuess);
      document
        .querySelector("#scan-overlay")
        ?.setAttribute("data-grid", String(this.gridGuess));
      this.lastHint = `Başlık · mod ${frame.meta.mode}`;
      this.updateProgress();
      return;
    }

    if (this.sessionId && frame.sessionId !== this.sessionId) return;
    if (!this.sessionId) {
      this.sessionId = frame.sessionId;
      this.startedAt = performance.now();
    }
    if (!this.meta) {
      this.meta = {
        sessionId: frame.sessionId,
        fileName: "dosya",
        fileSize: 0,
        mime: "application/octet-stream",
        sha256: "",
        gzip: false,
        total: frame.total,
        mode: "max" as SpeedMode,
      };
    }

    if (!this.chunks.has(frame.index)) {
      this.chunks.set(frame.index, frame.payload);
      this.newChunks += 1;
      this.lastHint = `Parça ${frame.index + 1}/${frame.total}`;
      this.updateProgress();
    }

    if (this.meta.sha256 && this.chunks.size >= this.meta.total) {
      void this.finish();
    }
  }

  private updateProgress(): void {
    const total = this.meta?.total ?? 0;
    const got = this.chunks.size;
    const missing = Math.max(0, total - got);
    const pct = total ? Math.round((got / total) * 100) : 0;
    const fill = document.querySelector<HTMLElement>("#progress-fill");
    if (fill) fill.style.width = `${pct}%`;

    const elapsed = Math.max(0.001, (performance.now() - this.startedAt) / 1000);
    const rate = got / elapsed;
    const remaining = rate > 0 ? missing / rate : 0;
    const bytesGot = got * (this.meta ? chunkSizeGuess(this.meta.mode) : 360);
    const kbps = bytesGot / elapsed / 1024;

    this.progressEl.textContent = total
      ? `${got}/${total} (%${pct}) · eksik ${missing} · ${kbps.toFixed(1)} KB/s`
      : `QR ${this.qrHits} · geçerli ${this.newChunks} · bozuk ${this.corruptHits}`;

    if (!this.meta) {
      this.detailEl.innerHTML = `
        <div>QR: <strong>${this.qrHits}</strong> · geçerli parça: ${this.newChunks} · bozuk: ${this.corruptHits}</div>
        <div>${escapeHtml(this.lastHint || "Izgarayı sığdır. Bozuk çoksa PC’de Turbo/Güvenli seç.")}</div>
      `;
      return;
    }

    this.detailEl.innerHTML = `
      <div><strong>${escapeHtml(this.meta.fileName)}</strong> · ${formatBytes(this.meta.fileSize)} · ${this.meta.mode}</div>
      <div>Geçen ${formatDuration(elapsed)} · kalan ~${formatDuration(remaining)} · ~${kbps.toFixed(1)} KB/s</div>
      <div>${escapeHtml(this.lastHint)}</div>
      <div class="mono">${this.meta.sha256 ? this.meta.sha256.slice(0, 18) + "…" : "başlık bekleniyor"}</div>
    `;
  }

  private async finish(): Promise<void> {
    if (!this.meta || this.completed || !this.meta.sha256) return;
    this.completed = true;
    this.callbacks.onStatus("Birleştiriliyor…");
    this.setBadge("Bitti", true);
    try {
      const bytes = assembleFile(this.meta, this.chunks);
      const hash = await sha256Hex(bytes);
      if (hash !== this.meta.sha256) throw new Error("SHA-256 doğrulaması başarısız");
      this.fileName = this.meta.fileName;
      this.fileBlob = new Blob(
        [
          bytes.buffer.slice(
            bytes.byteOffset,
            bytes.byteOffset + bytes.byteLength,
          ) as ArrayBuffer,
        ],
        { type: this.meta.mime },
      );
      this.downloadBtn.disabled = false;
      this.updateProgress();
      this.detailEl.innerHTML += `<div class="ok">Hazır — İndir</div>`;
      this.callbacks.onStatus("Aktarım tamamlandı.");
      this.stop();
      this.startBtn.disabled = false;
    } catch (err) {
      this.completed = false;
      this.callbacks.onStatus(
        err instanceof Error ? err.message : "Birleştirme hatası",
      );
    }
  }

  private download(): void {
    if (!this.fileBlob) return;
    const url = URL.createObjectURL(this.fileBlob);
    const a = document.createElement("a");
    a.href = url;
    a.download = this.fileName;
    a.click();
    URL.revokeObjectURL(url);
  }
}

function chunkSizeGuess(mode: SpeedMode): number {
  return SPEED_PROFILES[mode]?.chunkSize ?? 360;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}
