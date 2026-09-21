import { THEMES, loadSettings, saveSettings } from "./theme";
import { APP_VERSION } from "./version";

export type ScreenId =
  | "gonder"
  | "ortak"
  | "cihazlar"
  | "pano"
  | "gecmis"
  | "ayarlar"
  | "kayitlar";

export type ScreenDef = {
  id: ScreenId;
  title: string;
  icon: string;
  mount: (el: HTMLElement) => void;
};

export type ConnState = { state: "ok" | "err" | "warn"; text: string };

const NAV: { id: ScreenId; title: string; icon: string }[] = [
  { id: "gonder", title: "Gönder", icon: "📤" },
  { id: "ortak", title: "Ortak", icon: "📂" },
  { id: "cihazlar", title: "Cihazlar", icon: "📡" },
  { id: "pano", title: "Pano & Not", icon: "📋" },
  { id: "gecmis", title: "Geçmiş", icon: "🕘" },
  { id: "ayarlar", title: "Ayarlar", icon: "⚙️" },
  { id: "kayitlar", title: "Hata Kaydı", icon: "🧾" },
];

export type Shell = {
  navigate: (id: ScreenId) => void;
  setConn: (state: ConnState) => void;
  setStatus: (text: string) => void;
  current: () => ScreenId;
  onNavigate: (fn: (id: ScreenId) => void) => void;
};

export function buildShell(
  root: HTMLElement,
  screens: Partial<Record<ScreenId, (el: HTMLElement) => void>>,
): Shell {
  root.innerHTML = "";
  root.className = "app-shell";

  const topbar = document.createElement("header");
  topbar.className = "topbar";
  topbar.innerHTML = `
    <button type="button" class="hamburger" aria-label="Menü">
      <svg viewBox="0 0 24 24" fill="none" stroke-width="2.4" stroke-linecap="round">
        <line x1="4" y1="7" x2="20" y2="7"></line>
        <line x1="4" y1="12" x2="20" y2="12"></line>
        <line x1="4" y1="17" x2="20" y2="17"></line>
      </svg>
    </button>
    <div class="topbar-title"><span id="shell-title">Sun-Share</span></div>
    <button type="button" class="conn-badge warn" id="conn-badge">
      <span class="conn-dot"></span><span id="conn-text">Bağlanıyor…</span>
    </button>
  `;

  const overlay = document.createElement("div");
  overlay.className = "drawer-overlay";

  const drawer = document.createElement("aside");
  drawer.className = "drawer";
  drawer.innerHTML = `
    <div class="drawer-head">
      <div class="drawer-logo">☀️</div>
      <div>
        <div class="drawer-title">Sun-Share</div>
        <div class="drawer-sub" id="drawer-sub">Ağ içi paylaşım</div>
      </div>
    </div>
    <nav class="drawer-nav" id="drawer-nav"></nav>
    <div class="drawer-foot">
      <span id="drawer-version">v${APP_VERSION}</span>
      <div class="theme-dots" id="theme-dots"></div>
    </div>
  `;

  const main = document.createElement("main");
  main.className = "screen";

  const statusLine = document.createElement("div");
  statusLine.className = "muted";
  statusLine.style.cssText = "padding:0.35rem 1rem 0;min-height:1.4em;font-size:0.8rem";

  root.append(topbar, overlay, drawer, statusLine, main);

  const navEl = drawer.querySelector("#drawer-nav")!;
  const views = new Map<ScreenId, HTMLElement>();
  const listeners: ((id: ScreenId) => void)[] = [];
  let active: ScreenId = "gonder";

  const settings = loadSettings();

  for (const item of NAV) {
    if (!screens[item.id]) continue;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.dataset.screen = item.id;
    btn.innerHTML = `<span class="nav-icon">${item.icon}</span><span>${item.title}</span>`;
    btn.addEventListener("click", () => {
      shell.navigate(item.id);
      closeDrawer();
    });
    navEl.appendChild(btn);

    const view = document.createElement("div");
    view.className = "view hidden";
    view.dataset.screen = item.id;
    main.appendChild(view);
    screens[item.id]!(view);
    views.set(item.id, view);
  }

  const dots = drawer.querySelector("#theme-dots")!;
  for (const theme of Object.values(THEMES)) {
    const dot = document.createElement("button");
    dot.type = "button";
    dot.className = "theme-dot";
    dot.style.background = theme.swatch;
    dot.title = theme.label;
    dot.dataset.theme = theme.name;
    if (theme.name === settings.theme) dot.classList.add("active");
    dot.addEventListener("click", () => {
      saveSettings({ theme: theme.name });
      dots.querySelectorAll(".theme-dot").forEach((d) => d.classList.remove("active"));
      dot.classList.add("active");
    });
    dots.appendChild(dot);
  }

  function openDrawer(): void {
    drawer.classList.add("open");
    overlay.classList.add("open");
  }

  function closeDrawer(): void {
    drawer.classList.remove("open");
    overlay.classList.remove("open");
  }

  topbar.querySelector(".hamburger")!.addEventListener("click", openDrawer);
  overlay.addEventListener("click", closeDrawer);
  topbar.querySelector("#conn-badge")!.addEventListener("click", () => {
    shell.navigate("cihazlar");
  });

  const shell: Shell = {
    navigate(id) {
      if (!views.has(id)) return;
      active = id;
      for (const [vid, view] of views) view.classList.toggle("hidden", vid !== id);
      navEl.querySelectorAll("button").forEach((b) => {
        b.classList.toggle("active", (b as HTMLElement).dataset.screen === id);
      });
      const def = NAV.find((n) => n.id === id);
      const titleEl = topbar.querySelector("#shell-title");
      if (titleEl && def) titleEl.textContent = `${def.icon} ${def.title}`;
      for (const fn of listeners) fn(id);
    },
    setConn(state) {
      const badge = topbar.querySelector("#conn-badge")!;
      badge.classList.remove("ok", "err", "warn");
      badge.classList.add(state.state);
      const text = topbar.querySelector("#conn-text");
      if (text) text.textContent = state.text;
    },
    setStatus(text) {
      statusLine.textContent = text;
    },
    current: () => active,
    onNavigate(fn) {
      listeners.push(fn);
    },
  };

  shell.navigate("gonder");
  return shell;
}
