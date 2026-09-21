let asked = false;

export async function notifyDone(title: string, body: string): Promise<void> {
  try {
    if (!("Notification" in window)) return;
    if (Notification.permission === "default" && !asked) {
      asked = true;
      await Notification.requestPermission();
    }
    if (Notification.permission !== "granted") return;
    new Notification(title, { body, silent: true });
  } catch {
    /* bildirim opsiyonel */
  }
}
