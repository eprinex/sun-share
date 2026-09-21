const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("kodkopru", {
  beginSave: (fileName) =>
    ipcRenderer.invoke("kodkopru:begin-save", fileName),
  appendSave: (filePath, base64) =>
    ipcRenderer.invoke("kodkopru:append-save", filePath, base64),
  downloadUrl: (url, fileName) =>
    ipcRenderer.invoke("kodkopru:download-url", url, fileName),
  openPath: (filePath) => ipcRenderer.invoke("kodkopru:open-path", filePath),
  showInFolder: (filePath) =>
    ipcRenderer.invoke("kodkopru:show-in-folder", filePath),
  screenshot: () => ipcRenderer.invoke("kodkopru:screenshot"),
  captureScreens: () => ipcRenderer.invoke("kodkopru:capture-screens"),
  beacons: () => ipcRenderer.invoke("kodkopru:beacons"),
  readClipboard: () => ipcRenderer.invoke("kodkopru:read-clipboard"),
  writeClipboard: (text) => ipcRenderer.invoke("kodkopru:write-clipboard", text),
  pasteText: (text) => ipcRenderer.invoke("kodkopru:paste-text", text),
  getAutoStart: () => ipcRenderer.invoke("kodkopru:get-autostart"),
  setAutoStart: (enabled) =>
    ipcRenderer.invoke("kodkopru:set-autostart", enabled),
  setCloseToTray: (enabled) =>
    ipcRenderer.invoke("kodkopru:set-close-to-tray", enabled),
});
