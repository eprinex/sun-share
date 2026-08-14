const { app, BrowserWindow, shell, ipcMain } = require("electron");
const path = require("path");
const fs = require("fs");
const { spawn } = require("child_process");

let mainWindow = null;
let serverProc = null;
const PORT = process.env.PORT || 8787;

function appRoot() {
  if (app.isPackaged) return process.resourcesPath;
  return path.join(__dirname, "..");
}

function startServer() {
  const root = appRoot();
  const serverEntry = path.join(root, "server", "index.mjs");
  const tmpDir = path.join(app.getPath("userData"), "transfer-tmp");
  fs.mkdirSync(tmpDir, { recursive: true });

  serverProc = spawn(process.execPath, [serverEntry], {
    cwd: root,
    env: {
      ...process.env,
      PORT: String(PORT),
      KODKOPRU_ROOT: root,
      KODKOPRU_DIST: path.join(root, "dist"),
      KODKOPRU_TMP: tmpDir,
      KODKOPRU_DEVICE_NAME: require("os").hostname(),
      ELECTRON_RUN_AS_NODE: "1",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  serverProc.stdout.on("data", (d) => process.stdout.write(d));
  serverProc.stderr.on("data", (d) => process.stderr.write(d));
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1180,
    height: 780,
    minWidth: 860,
    minHeight: 620,
    title: "Sun-Share",
    autoHideMenuBar: true,
    backgroundColor: "#1a1208",
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  mainWindow.loadURL(`http://127.0.0.1:${PORT}`);
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url);
    return { action: "deny" };
  });
}

async function waitForServer(retries = 60) {
  for (let i = 0; i < retries; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/api/info`);
      if (res.ok) return;
    } catch {
      /* retry */
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error("Sunucu başlamadı");
}

function stopServer() {
  if (!serverProc) return;
  try {
    serverProc.kill();
  } catch {
    /* ignore */
  }
  serverProc = null;
}

function downloadsDir() {
  const dir = path.join(app.getPath("downloads"), "SunShare");
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function safeFileName(fileName) {
  return String(fileName || "dosya").replace(/[<>:"/\\|?*\x00-\x1F]/g, "_");
}

ipcMain.handle("kodkopru:begin-save", async (_e, fileName) => {
  const dest = path.join(downloadsDir(), safeFileName(fileName));
  fs.writeFileSync(dest, Buffer.alloc(0));
  return { path: dest };
});

ipcMain.handle("kodkopru:append-save", async (_e, filePath, base64) => {
  const dest = String(filePath || "");
  const root = downloadsDir();
  if (!dest.startsWith(root)) throw new Error("Geçersiz kayıt yolu");
  fs.appendFileSync(dest, Buffer.from(String(base64 || ""), "base64"));
});

ipcMain.handle("kodkopru:download-url", async (_e, url, fileName) => {
  const dest = path.join(downloadsDir(), safeFileName(fileName));
  const res = await fetch(String(url));
  if (!res.ok) throw new Error(`İndirme HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  fs.writeFileSync(dest, buf);
  return { path: dest, size: buf.length };
});

ipcMain.handle("kodkopru:open-path", async (_e, filePath) => {
  const err = await shell.openPath(String(filePath));
  if (err) throw new Error(err);
});

ipcMain.handle("kodkopru:show-in-folder", async (_e, filePath) => {
  shell.showItemInFolder(String(filePath));
});

app.whenReady().then(async () => {
  startServer();
  await waitForServer();
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  stopServer();
  if (process.platform !== "darwin") app.quit();
});

app.on("before-quit", () => stopServer());
