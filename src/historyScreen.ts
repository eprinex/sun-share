import { loadHistory } from "./history";
import { showToast } from "./toast";

export type HistoryCallbacks = {
  onOpenShare: (code: string) => void;
};

export class HistoryController {
  private listEl: HTMLElement;
  private callbacks: HistoryCallbacks;

  constructor(root: HTMLElement, callbacks: HistoryCallbacks) {
    this.callbacks = callbacks;
    root.innerHTML = `
      <div class="card">
        <div class="sheet-head">
          <h3 class="card-title">🕘 Son işlemler</h3>
          <button type="button" class="btn ghost btn-mini" id="hi-clear">Temizle</button>
        </div>
        <div class="file-tree" id="hi-list"></div>
      </div>
    `;
    this.listEl = root.querySelector("#hi-list")!;
    root.querySelector("#hi-clear")!.addEventListener("click", () => {
      localStorage.removeItem("sunshare.history");
      this.render();
      showToast("Geçmiş temizlendi");
    });
    this.render();
  }

  destroy(): void {
    /* noop */
  }

  refresh(): void {
    this.render();
  }

  private render(): void {
    const items = loadHistory();
    if (!items.length) {
      this.listEl.innerHTML = `<div class="empty-card">Henüz işlem yok.</div>`;
      return;
    }
    this.listEl.innerHTML = items
      .map(
        (h) => `
      <div class="history-item">
        <span class="h-icon">${h.kind === "send" ? "📤" : "📥"}</span>
        <div class="h-body">
          <div class="h-title">${escapeHtml(h.title)}</div>
          <div class="h-detail">${escapeHtml(h.detail)} · ${new Date(h.at).toLocaleString("tr-TR", { hour: "2-digit", minute: "2-digit", day: "numeric", month: "short" })}</div>
        </div>
        ${h.code ? `<button type="button" class="btn ghost btn-mini" data-open="${escapeAttr(h.code)}">Aç</button>` : ""}
      </div>`,
      )
      .join("");
    for (const btn of this.listEl.querySelectorAll<HTMLButtonElement>("[data-open]")) {
      btn.addEventListener("click", () => {
        this.callbacks.onOpenShare(btn.dataset.open || "");
      });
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
