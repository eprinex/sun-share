import "./style.css";
import { ExplorerController } from "./explorer";
import { SharedFoldersController } from "./sharedFolders";
import { DevicesController } from "./devices";

type Tab = "explorer" | "shared" | "devices";

const app = document.querySelector<HTMLDivElement>("#app");
if (!app) throw new Error("#app bulunamadı");

app.innerHTML = `
  <div class="shell">
    <header class="brand">
      <div class="brand-mark" aria-hidden="true">
        <span class="sun-core"></span>
      </div>
      <div>
        <h1>Sun-Share</h1>
        <p>Aynı Wi‑Fi’de paylaş · ağa veya cihaza gönder · istediğini çek</p>
      </div>
    </header>
    <nav class="tabs" role="tablist">
      <button type="button" class="tab active" data-tab="explorer">Gönder</button>
      <button type="button" class="tab" data-tab="shared">Ortak</button>
      <button type="button" class="tab" data-tab="devices">Cihazlar</button>
    </nav>
    <p class="status" id="status" aria-live="polite"></p>
    <main id="panel"></main>
  </div>
`;

const panel = app.querySelector<HTMLElement>("#panel")!;
const statusEl = app.querySelector<HTMLElement>("#status")!;
const tabs = Array.from(app.querySelectorAll<HTMLButtonElement>("[data-tab]"));

let tab: Tab = "explorer";
let explorer: ExplorerController | null = null;
let shared: SharedFoldersController | null = null;
let devices: DevicesController | null = null;
let pendingCode: string | null = null;

function setStatus(text: string): void {
  statusEl.textContent = text;
}

function destroy(): void {
  explorer?.destroy();
  shared?.destroy();
  devices?.destroy();
  explorer = null;
  shared = null;
  devices = null;
}

function mount(): void {
  destroy();
  panel.innerHTML = "";

  if (tab === "explorer") {
    explorer = new ExplorerController(panel, {
      onStatus: setStatus,
      onShared: (code) => {
        pendingCode = code;
        selectTab("shared");
      },
    });
    setStatus("Foto · pano · dosya → ağa veya cihaza gönder");
    return;
  }
  if (tab === "shared") {
    shared = new SharedFoldersController(panel, { onStatus: setStatus });
    if (pendingCode) {
      shared.focusCode(pendingCode);
      pendingCode = null;
    } else {
      setStatus("Ağdaki tüm paylaşımlar");
    }
    return;
  }
  devices = new DevicesController(panel, {
    onStatus: setStatus,
    onSendToDevice: () => selectTab("explorer"),
  });
}

function selectTab(next: Tab): void {
  tab = next;
  for (const btn of tabs) {
    btn.classList.toggle("active", btn.dataset.tab === tab);
  }
  mount();
}

for (const btn of tabs) {
  btn.addEventListener("click", () => selectTab(btn.dataset.tab as Tab));
}

selectTab("explorer");
