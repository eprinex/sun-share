import "./style.css";
import { buildShell } from "./drawer";
import { ExplorerController } from "./explorer";
import { SharedFoldersController } from "./sharedFolders";
import { DevicesController } from "./devices";
import { PanoController } from "./panoScreen";
import { HistoryController } from "./historyScreen";
import { SettingsController } from "./settingsScreen";
import { LogsController } from "./logsScreen";
import { startPresenceHeartbeat, getClientId } from "./presence";
import { pushLog } from "./eventLog";
import { applyTheme, loadSettings } from "./theme";
import { getApiBase, setApiBase } from "./apiBase";
import { fetchInfo } from "./shareApi";
import { probeKnownHosts } from "./discovery";
import { showToast } from "./toast";
import { isElectron, nativeExtras, writeNativeClipboard } from "./native";
import { listInbox, resolveInbox } from "./pasteApi";
import { offersForMe } from "./pasteInbox";

applyTheme(loadSettings().theme);

const app = document.querySelector<HTMLDivElement>("#app");
if (!app) throw new Error("#app bulunamadı");

let pano: PanoController | null = null;
let history: HistoryController | null = null;
let shared: SharedFoldersController | null = null;
let pendingCode: string | null = null;

const shell = buildShell(app, {
  gonder(el) {
    new ExplorerController(el, {
      onStatus: (t) => shell.setStatus(t),
      onShared: (code) => {
        pendingCode = code;
        shell.navigate("ortak");
      },
    });
  },
  ortak(el) {
    shared = new SharedFoldersController(el, { onStatus: (t) => shell.setStatus(t) });
  },
  cihazlar(el) {
    new DevicesController(el, {
      onStatus: (t) => shell.setStatus(t),
      onSendToDevice: () => shell.navigate("gonder"),
    });
  },
  pano(el) {
    pano = new PanoController(el, {
      onStatus: (t) => shell.setStatus(t),
      onShared: (code) => {
        pendingCode = code;
        shell.navigate("ortak");
      },
    });
  },
  gecmis(el) {
    history = new HistoryController(el, {
      onOpenShare: (code) => {
        pendingCode = code;
        shell.navigate("ortak");
      },
    });
  },
  ayarlar(el) {
    new SettingsController(el);
  },
  kayitlar(el) {
    new LogsController(el);
  },
});

shell.onNavigate((id) => {
  if (id === "ortak" && pendingCode && shared) {
    shared.focusCode(pendingCode);
    pendingCode = null;
  }
  if (id === "gecmis") history?.refresh();
});

startPresenceHeartbeat();
pushLog("info", "Sun-Share açıldı");

// ---- B1 + A3: bağlantı rozeti ve otomatik yeniden bağlanma ----
let reconnecting = false;

async function connTick(): Promise<void> {
  const base = getApiBase() || "http://127.0.0.1:8787";
  try {
    const info = await fetchInfo(base);
    shell.setConn({ state: "ok", text: info.deviceName || "PC bağlı" });
    return;
  } catch {
    /* aşağıda yeniden dene */
  }
  if (reconnecting) return;
  reconnecting = true;
  shell.setConn({ state: "warn", text: "Bağlanıyor…" });
  try {
    const found = await probeKnownHosts();
    if (found.length) {
      setApiBase(found[0]!.baseUrl);
      shell.setConn({ state: "ok", text: found[0]!.deviceName });
      pushLog("ok", `Yeniden bağlandı: ${found[0]!.baseUrl}`);
    } else {
      shell.setConn({ state: "err", text: "PC bağlı değil" });
    }
  } finally {
    reconnecting = false;
  }
}

void connTick();
window.setInterval(() => void connTick(), 8000);

// ---- K3: pano takibi (Electron) ----
let lastClip = "";
window.setInterval(() => {
  if (!isElectron() || !loadSettings().watchClipboard) return;
  void navigator.clipboard
    ?.readText()
    .then((text) => {
      const trimmed = (text || "").trim();
      if (!trimmed || trimmed === lastClip) return;
      lastClip = trimmed;
      showToast("Panoda yeni içerik var", {
        label: "Gönder",
        onClick: () => {
          shell.navigate("pano");
          pano?.setNote(trimmed);
        },
      });
    })
    .catch(() => undefined);
}, 4000);

// ---- A2: Android paylaş menüsünden gelen metin ----
function handleInbound(): void {
  const inbound = (window as unknown as { sunshareInboundText?: string }).sunshareInboundText;
  if (!inbound) return;
  shell.navigate("pano");
  window.setTimeout(() => pano?.setNote(inbound), 300);
  pushLog("info", "Paylaş menüsünden metin alındı");
  (window as unknown as { sunshareInboundText?: string }).sunshareInboundText = undefined;
}

handleInbound();
window.addEventListener("sunshare-inbound", handleInbound);

// ---- Doğrudan yapıştırma: karşı cihaz kabul ederse panoya yaz + yapıştır ----
const seenOffers = new Set<string>();
let pasteDialogOpen = false;

function showPasteOffer(base: string, offer: {
  id: string;
  text: string;
  fromName: string;
}): void {
  if (pasteDialogOpen) return;
  pasteDialogOpen = true;
  const overlay = document.createElement("div");
  overlay.className = "sheet-overlay";
  overlay.innerHTML = `
    <div class="sheet" role="dialog">
      <div class="sheet-head"><strong>Yapıştırma isteği</strong></div>
      <p class="lede tight"><strong>${escapeHtml(offer.fromName)}</strong> metin gönderdi. Kabul edersen bu cihazın panosuna yapışır.</p>
      <pre class="preview-text"></pre>
      <div class="btn-row">
        <button type="button" class="btn ghost" id="paste-no">Reddet</button>
        <button type="button" class="btn primary" id="paste-yes">Kabul et ve yapıştır</button>
      </div>
    </div>
  `;
  overlay.querySelector("pre")!.textContent = offer.text;
  document.body.appendChild(overlay);
  const finish = async (action: "accept" | "reject") => {
    overlay.remove();
    pasteDialogOpen = false;
    const item = await resolveInbox(base, offer.id, action);
    if (action !== "accept" || !item) return;
    const extra = nativeExtras();
    if (extra.pasteText) {
      const result = await extra.pasteText(item.text);
      showToast(result.method === "clipboard"
        ? "Panoya kopyalandı — Ctrl+V ile yapıştır"
        : "Metin yapıştırıldı");
    } else {
      const ok = await writeNativeClipboard(item.text);
      showToast(ok ? "Panoya yapıştırıldı" : "Pano yazılamadı");
    }
    pushLog("ok", `Yapıştırma kabul: ${offer.fromName}`);
  };
  overlay.querySelector("#paste-yes")!.addEventListener("click", () => void finish("accept"));
  overlay.querySelector("#paste-no")!.addEventListener("click", () => void finish("reject"));
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

async function pollInbox(): Promise<void> {
  const base = getApiBase() || (isElectron() ? "http://127.0.0.1:8787" : "");
  if (!base) return;
  try {
    const { items, hostId } = await listInbox(base);
    const myId = isElectron() ? hostId || getClientId() : getClientId();
    const mine = offersForMe(items, myId, hostId);
    for (const offer of mine) {
      if (seenOffers.has(offer.id)) continue;
      seenOffers.add(offer.id);
      showPasteOffer(base, offer);
      break;
    }
  } catch {
    /* sessiz */
  }
}

window.setInterval(() => void pollInbox(), 2000);
void pollInbox();
