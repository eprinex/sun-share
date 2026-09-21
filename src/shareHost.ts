import { getApiBase, isHostedOnTransferServer } from "./apiBase";
import {
  loadCachedDevices,
  probeKnownHosts,
  type LanDevice,
} from "./discovery";
import { isLanClientLocation, pickNetworkHost } from "./scanPlan";

export type ShareTarget =
  | { kind: "network" }
  | { kind: "device"; device: LanDevice };

/** Resolve which server will host the new share. */
export async function resolveShareHost(target?: ShareTarget): Promise<string> {
  if (target?.kind === "device") {
    return target.device.baseUrl;
  }

  const known = pickNetworkHost({
    locationPort: window.location.port,
    locationProtocol: window.location.protocol,
    locationHostname: window.location.hostname,
    apiBase: getApiBase(),
    cached: loadCachedDevices().map((d) => d.baseUrl),
  });
  if (known) return known;

  if (isHostedOnTransferServer()) {
    return `${window.location.protocol}//${window.location.hostname}:8787`;
  }

  const probed = await probeKnownHosts();
  if (probed[0]) return probed[0].baseUrl;

  if (isLanClientLocation(window.location.port)) {
    throw new Error(
      "PC bağlı değil. Cihazlar → PC ekranındaki IP’yi yaz → Ekle.",
    );
  }

  throw new Error(
    "Ağda Sun-Share yok. PC uygulamasını aç.",
  );
}

export async function listShareTargets(): Promise<LanDevice[]> {
  const known = await probeKnownHosts();
  if (known.length) return known;
  return loadCachedDevices();
}
