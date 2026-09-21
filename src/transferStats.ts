export function speedLabel(bytesPerSec: number): string {
  if (!bytesPerSec || bytesPerSec <= 0) return "—";
  if (bytesPerSec >= 1024 * 1024) return `${(bytesPerSec / (1024 * 1024)).toFixed(1)} MB/sn`;
  if (bytesPerSec >= 1024) return `${Math.round(bytesPerSec / 1024)} KB/sn`;
  return `${Math.round(bytesPerSec)} B/sn`;
}

export function etaLabel(remainingBytes: number, bytesPerSec: number): string {
  if (!bytesPerSec || bytesPerSec <= 0 || remainingBytes <= 0) return "—";
  const sec = Math.ceil(remainingBytes / bytesPerSec);
  if (sec < 60) return `${sec} sn`;
  const min = Math.floor(sec / 60);
  const rest = sec % 60;
  return rest ? `${min} dk ${rest} sn` : `${min} dk`;
}

export class TransferMeter {
  private started = 0;
  private loaded = 0;

  begin(): void {
    this.started = Date.now();
    this.loaded = 0;
  }

  update(loaded: number): void {
    this.loaded = loaded;
  }

  speed(): number {
    const elapsed = (Date.now() - this.started) / 1000;
    if (elapsed < 0.25) return 0;
    return this.loaded / elapsed;
  }

  label(total: number): string {
    const speed = this.speed();
    const eta = etaLabel(total - this.loaded, speed);
    return `${speedLabel(speed)} · kalan ${eta}`;
  }
}
