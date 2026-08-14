import QRCode from "qrcode";
import {
  HUGE_FILE_BYTES,
  LARGE_FILE_BYTES,
  SPEED_PROFILES,
  buildShuffledLoop,
  estimateSecondsForBytes,
  formatBytes,
  formatDuration,
  prepareFile,
  type PreparedFile,
  type SpeedMode,
} from "./protocol";

export type SenderCallbacks = {
  onStatus: (text: string) => void;
};

export class SenderController {
  private prepared: PreparedFile | null = null;
  private loop: string[] = [];
  private cursor = 0;
  private timer: number | null = null;
  private mode: SpeedMode = "turbo";
  private fpsOverride: number | null = null;
  private running = false;
  private drawing = false;
  private gridEl: HTMLElement;
  private metaEl: HTMLElement;
  private warnEl: HTMLElement;
  private speedInput: HTMLInputElement;
  private speedLabel: HTMLElement;
  private startBtn: HTMLButtonElement;
  private stopBtn: HTMLButtonElement;
  private fileInput: HTMLInputElement;
  private modeInputs: HTMLInputElement[];
  private callbacks: SenderCallbacks;

  constructor(root: HTMLElement, callbacks: SenderCallbacks) {
    this.callbacks = callbacks;
    root.innerHTML = `
      <div class="panel sender-panel">
        <p class="lede">Turbo (2×2) önerilir. MAX daha hızlıdır ama telefon “yarım QR” okuyabilir — o zaman Turbo’ya düş.</p>
        <label class="file-label">
          <span>Dosya seç</span>
          <input type="file" id="send-file" />
        </label>
        <div class="mode-row" id="mode-row">
          <label class="mode-chip"><input type="radio" name="speed-mode" value="safe" /> Güvenli</label>
          <label class="mode-chip"><input type="radio" name="speed-mode" value="turbo" checked /> Turbo</label>
          <label class="mode-chip"><input type="radio" name="speed-mode" value="max" /> MAX</label>
        </div>
        <div class="meta" id="send-meta">Henüz dosya seçilmedi.</div>
        <div class="warn hidden" id="send-warn"></div>
        <div class="controls">
          <label class="speed">
            FPS: <strong id="speed-label">10</strong>
            <input type="range" id="speed" min="2" max="14" step="1" value="10" />
          </label>
          <div class="btn-row">
            <button type="button" class="btn primary" id="start-send" disabled>QR'ı göster</button>
            <button type="button" class="btn ghost" id="stop-send" disabled>Durdur</button>
          </div>
        </div>
        <div class="qr-stage qr-stage-bright" id="qr-stage">
          <div class="qr-grid" id="qr-grid" style="--grid: 3"></div>
          <div class="qr-hud" id="qr-hud">Bekleniyor</div>
        </div>
      </div>
    `;

    this.gridEl = root.querySelector("#qr-grid")!;
    this.metaEl = root.querySelector("#send-meta")!;
    this.warnEl = root.querySelector("#send-warn")!;
    this.speedInput = root.querySelector("#speed")!;
    this.speedLabel = root.querySelector("#speed-label")!;
    this.startBtn = root.querySelector("#start-send")!;
    this.stopBtn = root.querySelector("#stop-send")!;
    this.fileInput = root.querySelector("#send-file")!;
    this.modeInputs = Array.from(
      root.querySelectorAll<HTMLInputElement>('input[name="speed-mode"]'),
    );

    this.applyProfileToControls();
    this.fileInput.addEventListener("change", () => void this.onFilePicked());
    this.speedInput.addEventListener("input", () => this.onSpeedChange());
    this.startBtn.addEventListener("click", () => void this.start());
    this.stopBtn.addEventListener("click", () => this.stop());
    for (const input of this.modeInputs) {
      input.addEventListener("change", () => void this.onModeChange());
    }
  }

  destroy(): void {
    this.stop();
  }

  private currentFps(): number {
    return this.fpsOverride ?? SPEED_PROFILES[this.mode].fps;
  }

  private applyProfileToControls(): void {
    const p = SPEED_PROFILES[this.mode];
    this.fpsOverride = null;
    this.speedInput.value = String(p.fps);
    this.speedLabel.textContent = String(p.fps);
    this.gridEl.style.setProperty("--grid", String(p.grid));
  }

  private async onModeChange(): Promise<void> {
    const selected = this.modeInputs.find((i) => i.checked)?.value as SpeedMode;
    if (!selected || selected === this.mode) return;
    this.mode = selected;
    this.applyProfileToControls();
    if (this.fileInput.files?.[0]) await this.onFilePicked();
  }

  private onSpeedChange(): void {
    this.fpsOverride = Number(this.speedInput.value);
    this.speedLabel.textContent = String(this.fpsOverride);
    if (this.prepared) this.renderMeta(this.prepared);
    if (this.running) {
      this.stopTimer();
      this.startTimer();
    }
  }

  private async onFilePicked(): Promise<void> {
    this.stop();
    const file = this.fileInput.files?.[0];
    if (!file) {
      this.prepared = null;
      this.startBtn.disabled = true;
      this.metaEl.textContent = "Henüz dosya seçilmedi.";
      this.warnEl.classList.add("hidden");
      return;
    }

    this.callbacks.onStatus("Dosya hazırlanıyor…");
    this.startBtn.disabled = true;
    try {
      this.prepared = await prepareFile(file, this.mode);
      this.renderMeta(this.prepared);
      this.startBtn.disabled = false;
      this.callbacks.onStatus("MAX gönderime hazır.");
    } catch (err) {
      this.prepared = null;
      const msg = err instanceof Error ? err.message : "Dosya hatası";
      this.metaEl.textContent = `Dosya hazırlanamadı: ${msg}`;
      this.callbacks.onStatus(msg);
      console.error(err);
    }
  }

  private renderMeta(prepared: PreparedFile): void {
    const { meta, transferBytes, profile } = prepared;
    const eta = estimateSecondsForBytes(transferBytes, {
      ...profile,
      fps: this.currentFps(),
    });
    const cells = profile.grid * profile.grid;
    const kbps = (
      (profile.chunkSize * cells * this.currentFps() * 0.55) /
      1024
    ).toFixed(1);

    this.metaEl.innerHTML = `
      <div><strong>${escapeHtml(meta.fileName)}</strong> · mod <strong>${profile.label}</strong></div>
      <div>${formatBytes(meta.fileSize)} · ${meta.total.toLocaleString("tr-TR")} parça · ${profile.grid}×${profile.grid} QR</div>
      <div>Parça ${profile.chunkSize} B · ECC ${profile.ecc} · ~${kbps} KB/s (tahmini)</div>
      <div>Aktarım ${formatBytes(transferBytes)}${meta.gzip ? " (gzip)" : ""} · ETA <strong>${formatDuration(eta)}</strong></div>
      <div class="mono">SHA-256: ${meta.sha256.slice(0, 16)}…</div>
    `;

    if (meta.fileSize >= LARGE_FILE_BYTES) {
      this.warnEl.classList.remove("hidden");
      this.warnEl.textContent =
        meta.fileSize >= HUGE_FILE_BYTES
          ? `100 MB sınıfı dosya MAX modda bile uzun sürer (~${formatDuration(eta)}). Telefonu sabit tut, tüm ızgarayı görüşte tut.`
          : `Büyük dosya: ~${formatDuration(eta)}.`;
    } else {
      this.warnEl.classList.add("hidden");
    }
  }

  private async start(): Promise<void> {
    if (!this.prepared) return;
    const profile = this.prepared.profile;
    if (
      this.prepared.meta.fileSize >= LARGE_FILE_BYTES &&
      !confirm(
        `Büyük dosya (${formatBytes(this.prepared.meta.fileSize)}).\nTahmini: ${formatDuration(
          estimateSecondsForBytes(this.prepared.transferBytes, {
            ...profile,
            fps: this.currentFps(),
          }),
        )}.\nMAX akışı başlatılsın mı?`,
      )
    ) {
      return;
    }

    this.running = true;
    this.cursor = 0;
    this.loop = buildShuffledLoop(
      this.prepared.meta,
      this.prepared.chunks,
      profile,
    );
    this.startBtn.disabled = true;
    this.stopBtn.disabled = false;
    this.fileInput.disabled = true;
    for (const input of this.modeInputs) input.disabled = true;
    this.callbacks.onStatus(
      `${profile.grid}×${profile.grid} QR akıyor — telefon tüm ızgarayı görsün.`,
    );
    await this.drawGrid();
    this.startTimer();
  }

  stop(): void {
    this.running = false;
    this.stopTimer();
    this.stopBtn.disabled = true;
    this.startBtn.disabled = !this.prepared;
    this.fileInput.disabled = false;
    for (const input of this.modeInputs) input.disabled = false;
    const hud = document.querySelector("#qr-hud");
    if (hud) hud.textContent = "Durduruldu";
    if (this.prepared) this.callbacks.onStatus("Akış durduruldu.");
  }

  private startTimer(): void {
    this.stopTimer();
    const interval = Math.max(70, Math.round(1000 / this.currentFps()));
    this.timer = window.setInterval(() => void this.tick(), interval);
  }

  private stopTimer(): void {
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private async tick(): Promise<void> {
    if (!this.prepared || !this.running || this.drawing) return;
    const cells = this.prepared.profile.grid ** 2;
    this.cursor += cells;
    if (this.cursor >= this.loop.length) {
      // New shuffled loop each wrap — fills missing blocks faster
      this.loop = buildShuffledLoop(
        this.prepared.meta,
        this.prepared.chunks,
        this.prepared.profile,
      );
      this.cursor = 0;
    }
    await this.drawGrid();
  }

  private async drawGrid(): Promise<void> {
    if (!this.prepared) return;
    this.drawing = true;
    try {
      const grid = this.prepared.profile.grid;
      const cells = grid * grid;
      const ecc = this.prepared.profile.ecc;
      this.gridEl.style.setProperty("--grid", String(grid));
      this.gridEl.innerHTML = "";

      const stage = this.gridEl.parentElement!;
      const stageW = Math.max(280, stage.clientWidth - 20);
      const cellSize = Math.floor(stageW / grid) - 8;

      const payloads: string[] = [];
      for (let i = 0; i < cells; i++) {
        const frame = this.loop[(this.cursor + i) % this.loop.length]!;
        payloads.push(frame);
        const canvas = document.createElement("canvas");
        canvas.width = cellSize;
        canvas.height = cellSize;
        canvas.className = "qr-cell";
        this.gridEl.appendChild(canvas);
        await QRCode.toCanvas(canvas, frame, {
          errorCorrectionLevel: ecc,
          margin: 3,
          width: Math.max(120, cellSize),
          color: { dark: "#000000", light: "#ffffff" },
        });
      }

      const hud = document.querySelector("#qr-hud");
      if (hud) {
        hud.textContent = `${grid}×${grid} · ofset ${this.cursor % this.loop.length}/${this.loop.length} · ${this.currentFps()} fps`;
      }
      void payloads;
    } finally {
      this.drawing = false;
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
