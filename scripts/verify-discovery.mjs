import {
  dhcpFastOctets,
  normalizeBaseUrl,
  pickNetworkHost,
  probeTimeouts,
  seedProbeUrls,
} from "../src/scanPlan.ts";

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

const fast = dhcpFastOctets();
assert(fast.includes(111), "fast scan must include typical DHCP .111");
assert(fast.includes(150), "fast scan must include .150");
assert(fast.includes(1) && fast.includes(254), "fast scan must include gateway/broadcast-ish .1 and .254");

assert(normalizeBaseUrl("192.168.1.111") === "http://192.168.1.111:8787", "bare IP");
assert(normalizeBaseUrl("http://192.168.1.20") === "http://192.168.1.20:8787", "url without port");
assert(normalizeBaseUrl("http://192.168.1.20:8787/") === "http://192.168.1.20:8787", "trailing slash");

const seeds = seedProbeUrls({
  apiBase: "192.168.1.111",
  manual: ["http://192.168.0.5"],
  cached: ["http://192.168.1.111:8787"],
});
assert(seeds[0] === "http://192.168.1.111:8787", "saved PC must be probed first");
assert(seeds.includes("http://127.0.0.1:8787"), "loopback seed");
assert(new Set(seeds).size === seeds.length, "no duplicate seeds");

const mobile = probeTimeouts(true);
const desktop = probeTimeouts(false);
assert(mobile.fast > desktop.fast, "phone probe timeout must be longer than PC");
assert(mobile.full >= 600, "phone full-pass timeout too short for Wi‑Fi");

assert(
  pickNetworkHost({
    locationPort: "8787",
    locationProtocol: "http:",
    locationHostname: "192.168.1.111",
    apiBase: "",
    cached: [],
  }) === "http://192.168.1.111:8787",
  "PC UI uses its own host",
);
assert(
  pickNetworkHost({
    locationPort: "",
    locationProtocol: "https:",
    locationHostname: "localhost",
    apiBase: "http://192.168.1.111:8787",
    cached: [],
  }) === "http://192.168.1.111:8787",
  "phone uses saved PC before scanning",
);
assert(
  pickNetworkHost({
    locationPort: "",
    locationProtocol: "https:",
    locationHostname: "localhost",
    apiBase: "",
    cached: ["http://192.168.1.20:8787"],
  }) === "http://192.168.1.20:8787",
  "phone uses cached host before scanning",
);
assert(
  pickNetworkHost({
    locationPort: "",
    locationProtocol: "https:",
    locationHostname: "localhost",
    apiBase: "",
    cached: [],
  }) === null,
  "no known host → scan",
);

console.log("Discovery checks passed.");
