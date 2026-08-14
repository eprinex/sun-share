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
});
