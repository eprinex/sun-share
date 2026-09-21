import { clearLogs, formatLogLine, listLogs, pushLog } from "../src/eventLog.ts";
import { describeFetchFail } from "../src/netError.ts";

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

clearLogs();
assert(listLogs().length === 0, "empty");
pushLog("error", "PC bulunamadı");
pushLog("ok", "bağlandı");
assert(listLogs().length === 2, "two entries");
assert(listLogs()[0].msg === "PC bulunamadı", "first msg");
assert(formatLogLine(listLogs()[0]).includes("PC bulunamadı"), "format includes msg");
assert(formatLogLine(listLogs()[0]).includes("ERR"), "error tag");

for (let i = 0; i < 50; i++) pushLog("info", `n${i}`);
assert(listLogs().length === 40, "cap at 40");
assert(listLogs()[0].msg === "n10", "drops oldest");

const fail = describeFetchFail("http://192.168.1.111:8787", new TypeError("Failed to fetch"));
assert(fail.includes("192.168.1.111"), "url in error");
assert(/Wi‑Fi|Wi-Fi|ağ/i.test(fail), "mentions network");

const http = describeFetchFail("http://192.168.1.20:8787", null, 500);
assert(http.includes("500"), "status");

console.log("Log checks passed.");
