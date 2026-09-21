export type ThemeVars = {
  bg: string;
  bgSoft: string;
  card: string;
  ink: string;
  muted: string;
  line: string;
  primary: string;
  primarySoft: string;
  onPrimary: string;
  accent: string;
  danger: string;
  ok: string;
  shadow: string;
};

export type Theme = { name: string; label: string; swatch: string; vars: ThemeVars };

export const THEMES: Record<string, Theme> = {
  gunes: {
    name: "gunes",
    label: "Güneş",
    swatch: "#FFB300",
    vars: {
      bg: "#FFF7EA",
      bgSoft: "#FFEFD2",
      card: "#FFFFFF",
      ink: "#3B2A10",
      muted: "#8A7554",
      line: "#F1E3C6",
      primary: "#FFB300",
      primarySoft: "#FFE9B8",
      onPrimary: "#3B2A10",
      accent: "#2D9CDB",
      danger: "#D64545",
      ok: "#2E9E5B",
      shadow: "0 10px 30px rgba(180, 130, 30, 0.12)",
    },
  },
  gece: {
    name: "gece",
    label: "Gece",
    swatch: "#1B2230",
    vars: {
      bg: "#141922",
      bgSoft: "#1B2230",
      card: "#1E2634",
      ink: "#F4EFE4",
      muted: "#9AA3B2",
      line: "#2C3648",
      primary: "#FFD54F",
      primarySoft: "#3A3421",
      onPrimary: "#241C05",
      accent: "#5BB8F5",
      danger: "#F26D6D",
      ok: "#4CC38A",
      shadow: "0 10px 30px rgba(0, 0, 0, 0.45)",
    },
  },
  okyanus: {
    name: "okyanus",
    label: "Okyanus",
    swatch: "#0EA5E9",
    vars: {
      bg: "#F0F8FF",
      bgSoft: "#DDEFFB",
      card: "#FFFFFF",
      ink: "#0E2A3A",
      muted: "#5F7C8C",
      line: "#D3E6F2",
      primary: "#0EA5E9",
      primarySoft: "#CFEFFB",
      onPrimary: "#FFFFFF",
      accent: "#FFB300",
      danger: "#D64545",
      ok: "#2E9E5B",
      shadow: "0 10px 30px rgba(14, 90, 140, 0.12)",
    },
  },
  ates: {
    name: "ates",
    label: "Ateş",
    swatch: "#F2542D",
    vars: {
      bg: "#FFF4EF",
      bgSoft: "#FFE3D6",
      card: "#FFFFFF",
      ink: "#3A1C10",
      muted: "#96705C",
      line: "#F5D9C8",
      primary: "#F2542D",
      primarySoft: "#FFD9CB",
      onPrimary: "#FFFFFF",
      accent: "#FFB300",
      danger: "#C22F2F",
      ok: "#2E9E5B",
      shadow: "0 10px 30px rgba(200, 80, 30, 0.14)",
    },
  },
};

export type Settings = {
  theme: string;
  pin: string;
  ttlSec: number;
  autoOpen: boolean;
  autoStart: boolean;
  compressPhotos: boolean;
  watchClipboard: boolean;
  notifyDone: boolean;
  closeToTray: boolean;
};

const KEY = "sunshare.settings";

export function defaultSettings(): Settings {
  return {
    theme: "gunes",
    pin: "",
    ttlSec: 86400,
    autoOpen: false,
    autoStart: false,
    compressPhotos: true,
    watchClipboard: false,
    notifyDone: true,
    closeToTray: true,
  };
}

export function mergeSettings(base: Settings, patch: Partial<Settings>): Settings {
  const next: Settings = { ...base, ...patch };
  if (!THEMES[next.theme]) next.theme = "gunes";
  if (![0, 3600, 86400, 604800].includes(next.ttlSec)) next.ttlSec = 86400;
  next.pin = String(next.pin || "").slice(0, 12);
  return next;
}

export function loadSettings(): Settings {
  try {
    return mergeSettings(defaultSettings(), JSON.parse(localStorage.getItem(KEY) || "{}"));
  } catch {
    return defaultSettings();
  }
}

export function saveSettings(patch: Partial<Settings>): Settings {
  const next = mergeSettings(loadSettings(), patch);
  localStorage.setItem(KEY, JSON.stringify(next));
  applyTheme(next.theme);
  return next;
}

export function applyThemeName(name: string): string {
  return THEMES[name] ? name : "gunes";
}

export function applyTheme(name: string): void {
  const theme = THEMES[applyThemeName(name)];
  const root = document.documentElement;
  for (const [k, v] of Object.entries(theme.vars)) {
    root.style.setProperty(`--${k}`, v);
  }
  root.dataset.theme = theme.name;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", theme.vars.bg);
}
