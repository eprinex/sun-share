import { clipboardToItem, filesToItems, publishFiles } from "./quickShare";
import type { ShareTarget } from "./shareHost";

export type ClipboardResult = {
  kind: "text" | "image";
  text?: string;
  file?: File;
};

export async function readClipboardContent(): Promise<ClipboardResult | null> {
  try {
    const { readNativeClipboard } = await import("./native");
    const nativeText = (await readNativeClipboard()).trim();
    if (nativeText) return { kind: "text", text: nativeText };
  } catch {
    /* native yoksa web API */
  }

  try {
    if (navigator.clipboard && "read" in navigator.clipboard) {
      const items = await navigator.clipboard.read();
      for (const item of items) {
        const imageType = item.types.find((t) => t.startsWith("image/"));
        if (imageType) {
          const blob = await item.getType(imageType);
          const ext = imageType.split("/")[1] || "png";
          const file = new File(
            [blob],
            `pano-${Date.now()}.${ext}`,
            { type: imageType },
          );
          return { kind: "image", file };
        }
        if (item.types.includes("text/plain")) {
          const blob = await item.getType("text/plain");
          const text = (await blob.text()).trim();
          if (text) return { kind: "text", text };
        }
      }
    }
  } catch {
    /* fall through */
  }
  try {
    const text = (await navigator.clipboard.readText()).trim();
    if (text) return { kind: "text", text };
  } catch {
    /* ignore */
  }
  return null;
}

/** Modal sheet: preview clipboard then send. */
export function openClipboardStudio(
  root: HTMLElement,
  getTarget: () => ShareTarget,
  onStatus: (t: string) => void,
  onShared: (code: string, title: string) => void,
): void {
  const overlay = document.createElement("div");
  overlay.className = "sheet-overlay";
  overlay.innerHTML = `
    <div class="sheet" role="dialog" aria-label="Pano gönder">
      <div class="sheet-head">
        <strong>Pano stüdyosu</strong>
        <button type="button" class="btn ghost btn-mini" data-close>Kapat</button>
      </div>
      <p class="lede tight">Panodaki metin veya görseli önizle, sonra gönder.</p>
      <div class="sheet-preview" id="clip-preview">
        <div class="empty-card">Pano okunuyor…</div>
      </div>
      <div class="btn-row">
        <button type="button" class="btn ghost" id="clip-reload">Yeniden oku</button>
        <button type="button" class="btn primary" id="clip-send" disabled>Gönder</button>
      </div>
      <div class="progress-text" id="clip-status"></div>
    </div>
  `;
  root.appendChild(overlay);

  const preview = overlay.querySelector("#clip-preview")!;
  const sendBtn = overlay.querySelector<HTMLButtonElement>("#clip-send")!;
  const status = overlay.querySelector("#clip-status")!;
  let current: ClipboardResult | null = null;

  const close = () => overlay.remove();
  overlay.querySelector("[data-close]")!.addEventListener("click", close);
  overlay.addEventListener("click", (e) => {
    if (e.target === overlay) close();
  });

  async function load(): Promise<void> {
    status.textContent = "";
    preview.innerHTML = `<div class="empty-card">Pano okunuyor…</div>`;
    sendBtn.disabled = true;
    current = await readClipboardContent();
    if (!current) {
      preview.innerHTML = `
        <div class="empty-card">
          Pano boş veya izin yok.<br/>
          Metni kopyala ya da görsel kopyala, sonra Yeniden oku.
          <label class="field-label" style="margin-top:0.75rem">
            Elle yapıştır
            <textarea id="clip-manual" class="target-select" rows="4" placeholder="Metni buraya yapıştır…"></textarea>
          </label>
        </div>`;
      const ta = preview.querySelector<HTMLTextAreaElement>("#clip-manual");
      ta?.addEventListener("input", () => {
        const text = ta.value.trim();
        if (!text) {
          sendBtn.disabled = true;
          current = null;
          return;
        }
        current = { kind: "text", text };
        sendBtn.disabled = false;
      });
      return;
    }
    if (current.kind === "text") {
      preview.innerHTML = `
        <div class="preview-card">
          <div class="pill">Metin</div>
          <pre class="preview-text">${escapeHtml(current.text || "")}</pre>
        </div>`;
    } else if (current.file) {
      const url = URL.createObjectURL(current.file);
      preview.innerHTML = `
        <div class="preview-card">
          <div class="pill">Görsel</div>
          <img class="preview-img" src="${url}" alt="Pano görseli" />
          <div class="muted">${escapeHtml(current.file.name)} · ${(current.file.size / 1024).toFixed(1)} KB</div>
        </div>`;
    }
    sendBtn.disabled = false;
  }

  overlay.querySelector("#clip-reload")!.addEventListener("click", () => void load());
  sendBtn.addEventListener("click", () => void send());

  async function send(): Promise<void> {
    if (!current) return;
    sendBtn.disabled = true;
    try {
      const items =
        current.kind === "text" && current.text
          ? [clipboardToItem(current.text)]
          : current.file
            ? filesToItems([current.file])
            : [];
      const title = items[0]?.path || "Pano";
      status.textContent = "Gönderiliyor…";
      const result = await publishFiles(items, title, getTarget(), (_r, label) => {
        status.textContent = label;
        onStatus(label);
      });
      onStatus(`Pano gönderildi · ${result.code}`);
      onShared(result.code, result.title);
      close();
    } catch (err) {
      status.textContent = err instanceof Error ? err.message : "Hata";
      sendBtn.disabled = false;
    }
  }

  void load();
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}
