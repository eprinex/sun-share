export type DeviceLike = {
  deviceId: string;
  deviceName: string;
  baseUrl: string;
};

export type DevicePrefs = {
  pinned: string;
  aliases: Record<string, string>;
};

const KEY = "sunshare.devicePrefs";

export function loadDevicePrefs(): DevicePrefs {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || "{}");
    return {
      pinned: String(raw.pinned || ""),
      aliases: (raw.aliases || {}) as Record<string, string>,
    };
  } catch {
    return { pinned: "", aliases: {} };
  }
}

export function saveDevicePrefs(patch: Partial<DevicePrefs>): DevicePrefs {
  const next = { ...loadDevicePrefs(), ...patch };
  localStorage.setItem(KEY, JSON.stringify(next));
  return next;
}

export function setAlias(deviceId: string, alias: string): void {
  const prefs = loadDevicePrefs();
  const aliases = { ...prefs.aliases };
  if (alias.trim()) aliases[deviceId] = alias.trim().slice(0, 40);
  else delete aliases[deviceId];
  saveDevicePrefs({ aliases });
}

export function togglePin(deviceId: string): boolean {
  const prefs = loadDevicePrefs();
  const pinned = prefs.pinned === deviceId ? "" : deviceId;
  saveDevicePrefs({ pinned });
  return pinned === deviceId;
}

export type DecoratedDevice<T extends DeviceLike> = T & {
  displayName: string;
  pinned: boolean;
};

export function orderDevices<T extends DeviceLike>(
  devices: T[],
  prefs: DevicePrefs,
): DecoratedDevice<T>[] {
  const decorated = devices.map((d) => ({
    ...d,
    displayName: prefs.aliases[d.deviceId] || d.deviceName,
    pinned: prefs.pinned === d.deviceId,
  }));
  decorated.sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    return a.displayName.localeCompare(b.displayName, "tr");
  });
  return decorated;
}
