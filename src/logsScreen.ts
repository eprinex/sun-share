import {
  clearLogs,
  formatLogLine,
  listLogs,
  subscribeLogs,
} from "./eventLog";
import { showToast } from "./toast";

export class LogsController {
  private listEl: HTMLElement;
  private unsubscribe: () => void;

  constructor(root: HTMLElement) {
    root.innerHTML = `
      <div class="card">
        <div class="sheet-head">
          <h3 class="card-title">🧾 Hata kaydı</h3>
          <div class="btn-row">
            <button type="button" class="btn ghost btn-mini" id="lg-copy">Kopyala</button>
            <button type="button" class="btn danger btn-mini" id="lg-clear">Temizle</button>
          </div>
        </div>
        <div class="log-list" id="lg-list"></div>
      </div>
    `;
    this.listEl = root.querySelector("#lg-list")!;
    root.querySelector("#lg-clear")!.addEventListener("click", () => clearLogs());
    root.querySelector("#lg-copy")!.addEventListener("click", () => {
      const text = listLogs().map(formatLogLine).join("\n");
      void navigator.clipboard?.writeText(text).then(() => showToast("Kopyalandı"));
    });
    this.unsubscribe = subscribeLogs(() => this.render());
    this.render();
  }

  destroy(): void {
    this.unsubscribe();
  }

  private render(): void {
    const items = listLogs().slice().reverse();
    if (!items.length) {
      this.listEl.innerHTML = `<div class="muted">Henüz kayıt yok.</div>`;
      return;
    }
    this.listEl.innerHTML = items
      .map((e) => {
        const cls = e.level === "error" ? "log-err" : e.level === "ok" ? "log-ok" : "log-info";
        return `<div class="log-line ${cls}">${escapeHtml(formatLogLine(e))}</div>`;
      })
      .join("");
  }
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}
