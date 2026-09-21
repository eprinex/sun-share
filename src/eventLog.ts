export type LogLevel = "info" | "ok" | "error";

export type LogEntry = {
  t: number;
  level: LogLevel;
  msg: string;
};

const MAX = 40;
let entries: LogEntry[] = [];
const listeners = new Set<() => void>();

export function pushLog(level: LogLevel, msg: string): LogEntry {
  const entry: LogEntry = {
    t: Date.now(),
    level,
    msg: String(msg || "").slice(0, 400),
  };
  entries = [...entries, entry].slice(-MAX);
  for (const fn of listeners) fn();
  return entry;
}

export function listLogs(): LogEntry[] {
  return entries;
}

export function clearLogs(): void {
  entries = [];
  for (const fn of listeners) fn();
}

export function subscribeLogs(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function formatLogLine(entry: LogEntry): string {
  const d = new Date(entry.t);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  const ss = String(d.getSeconds()).padStart(2, "0");
  const tag = entry.level === "error" ? "ERR" : entry.level === "ok" ? "OK" : "INFO";
  return `${hh}:${mm}:${ss} ${tag} ${entry.msg}`;
}
