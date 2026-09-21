export type LanBeacon = {
  deviceId: string;
  deviceName: string;
  baseUrl: string;
  version: string;
  lastSeen: number;
};

export type NativeExtras = {
  screenshot?: () => Promise<{ path: string; size: number; base64?: string }>;
  beacons?: () => Promise<LanBeacon[]>;
  getAutoStart?: () => Promise<boolean>;
  setAutoStart?: (enabled: boolean) => Promise<boolean>;
  setCloseToTray?: (enabled: boolean) => Promise<void>;
  readClipboard?: () => Promise<string>;
  writeClipboard?: (text: string) => Promise<void>;
  pasteText?: (text: string) => Promise<{ ok: boolean; method: string }>;
  captureScreens?: () => Promise<{ id: string; name: string; dataUrl: string }[]>;
};

export function nativeExtras(): NativeExtras {
  return (window as unknown as { kodkopru?: NativeExtras }).kodkopru || {};
}

export function isElectron(): boolean {
  return Boolean((window as unknown as { kodkopru?: unknown }).kodkopru);
}

export async function isAndroidNative(): Promise<boolean> {
  try {
    const { Capacitor } = await import("@capacitor/core");
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

export type NativePickedFile = {
  uri: string;
  name: string;
  mime: string;
  size: number;
};

type CapNative = {
  requestMic: () => Promise<void>;
  requestCamera: () => Promise<void>;
  readClipboard: () => Promise<{ text: string }>;
  writeClipboard: (opts: { text: string }) => Promise<void>;
  pickFiles: () => Promise<{ files: NativePickedFile[] }>;
  uploadUri: (opts: {
    uri: string;
    url: string;
    mime?: string;
    size?: number;
    headers?: Record<string, string>;
  }) => Promise<{ bytes: number; status: number }>;
  addListener: (
    event: "uploadProgress",
    cb: (data: { sent: number; total: number }) => void,
  ) => Promise<{ remove: () => Promise<void> }>;
};

async function capNative(): Promise<CapNative | null> {
  try {
    const { Capacitor, registerPlugin } = await import("@capacitor/core");
    if (!Capacitor.isNativePlatform()) return null;
    return registerPlugin<CapNative>("SunShareNative");
  } catch {
    return null;
  }
}

export async function requestMicPermission(): Promise<void> {
  const plugin = await capNative();
  if (plugin) await plugin.requestMic();
}

export async function requestCameraPermission(): Promise<void> {
  const plugin = await capNative();
  if (plugin) await plugin.requestCamera();
}

export async function readNativeClipboard(): Promise<string> {
  const extra = nativeExtras();
  if (extra.readClipboard) {
    const text = await extra.readClipboard();
    return String(text || "");
  }
  const plugin = await capNative();
  if (plugin) {
    const { text } = await plugin.readClipboard();
    return String(text || "");
  }
  return "";
}

export async function writeNativeClipboard(text: string): Promise<boolean> {
  const extra = nativeExtras();
  if (extra.writeClipboard) {
    await extra.writeClipboard(text);
    return true;
  }
  const plugin = await capNative();
  if (plugin) {
    await plugin.writeClipboard({ text });
    return true;
  }
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export async function pickNativeFiles(): Promise<NativePickedFile[] | null> {
  const plugin = await capNative();
  if (!plugin?.pickFiles) return null;
  try {
    const { files } = await plugin.pickFiles();
    return Array.isArray(files) ? files : [];
  } catch {
    return null;
  }
}

export async function uploadNativeUri(
  opts: {
    uri: string;
    url: string;
    mime?: string;
    size?: number;
    headers?: Record<string, string>;
  },
  onProgress?: (sent: number, total: number) => void,
): Promise<void> {
  const plugin = await capNative();
  if (!plugin?.uploadUri) throw new Error("Native yükleme yok");
  let handle: { remove: () => Promise<void> } | undefined;
  if (onProgress && plugin.addListener) {
    handle = await plugin.addListener("uploadProgress", (data) => {
      onProgress(Number(data.sent) || 0, Number(data.total) || 0);
    });
  }
  try {
    await plugin.uploadUri(opts);
  } finally {
    await handle?.remove().catch(() => undefined);
  }
}

