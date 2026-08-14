export type HistoryItem = {
  id: string;
  kind: "send" | "pull";
  title: string;
  detail: string;
  code?: string;
  path?: string;
  at: number;
};

const KEY = "sunshare.history";

export function loadHistory(): HistoryItem[] {
  try {
    return (JSON.parse(localStorage.getItem(KEY) || "[]") as HistoryItem[]).slice(
      0,
      20,
    );
  } catch {
    return [];
  }
}

export function pushHistory(item: Omit<HistoryItem, "id" | "at">): void {
  const next: HistoryItem = {
    ...item,
    id: `${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
    at: Date.now(),
  };
  const list = [next, ...loadHistory()].slice(0, 20);
  localStorage.setItem(KEY, JSON.stringify(list));
}
