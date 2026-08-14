import { getApiBase } from "./apiBase";
import { discoverDevices, loadCachedDevices, type LanDevice } from "./discovery";
import { fetchInfo } from "./shareApi";

export type ShareTarget =
  | { kind: "network" }
  | { kind: "device"; device: LanDevice };

/** Resolve which server will host the new share. */
export async function resolveShareHost(target?: ShareTarget): Promise<string> {
  if (target?.kind === "device") {
    return target.device.baseUrl;
  }

  try {
    if (window.location.port === "8787") {
      return `${window.location.protocol}//${window.location.hostname}:8787`;
    }
    await fetchInfo("");
    const base = getApiBase();
    if (base) return base;
    if (window.location.port === "8787") {
      return `${window.location.protocol}//${window.location.hostname}:8787`;
    }
  } catch {
    /* continue */
  }

  const preferred = getApiBase();
  if (preferred) return preferred;

  const cached = loadCachedDevices();
  if (cached[0]) return cached[0].baseUrl;

  const found = await discoverDevices();
  if (found[0]) return found[0].baseUrl;

  throw new Error(
    "Ağda Sun-Share cihazı yok. PC uygulamasını açıp Cihazlar’dan tara.",
  );
}

export async function listShareTargets(): Promise<LanDevice[]> {
  const cached = loadCachedDevices();
  if (cached.length) return cached;
  try {
    return await discoverDevices();
  } catch {
    return [];
  }
}
