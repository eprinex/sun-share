let toastEl: HTMLElement | null = null;
let toastTimer: ReturnType<typeof setTimeout> | null = null;

export function showToast(
  message: string,
  action?: { label: string; onClick: () => void },
  durationMs = 5000,
): void {
  toastEl?.remove();
  if (toastTimer) clearTimeout(toastTimer);
  toastEl = document.createElement("div");
  toastEl.className = "toast";
  const span = document.createElement("span");
  span.textContent = message;
  toastEl.appendChild(span);
  if (action) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = action.label;
    btn.addEventListener("click", () => {
      action.onClick();
      toastEl?.remove();
      toastEl = null;
    });
    toastEl.appendChild(btn);
  }
  document.body.appendChild(toastEl);
  toastTimer = setTimeout(() => {
    toastEl?.remove();
    toastEl = null;
  }, durationMs);
}
