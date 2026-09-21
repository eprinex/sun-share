const { app, BrowserWindow, shell, ipcMain, Tray, Menu, Notification, nativeImage, desktopCapturer, clipboard, session } = require("electron");
const path = require("path");
const fs = require("fs");
const os = require("os");
const zlib = require("zlib");
const dgram = require("dgram");
const { spawn, execFile } = require("child_process");

let mainWindow = null;
let serverProc = null;
let tray = null;
let closeToTray = true;
let quitting = false;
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
      KODKOPRU_DEVICE_NAME: os.hostname(),
      ELECTRON_RUN_AS_NODE: "1",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  serverProc.stdout.on("data", (d) => process.stdout.write(d));
  serverProc.stderr.on("data", (d) => process.stderr.write(d));
}

// ---- Tray icon: 16x16 güneş (sarı daire) PNG'si runtime'da üretilir ----
function crc32buf(buf) {
  let table = crc32buf.table;
  if (!table) {
    table = crc32buf.table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) crc = table[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32buf(body));
  return Buffer.concat([len, body, crc]);
}

function sunIconPng(size = 16) {
  const raw = Buffer.alloc(size * (size * 4 + 1));
  const cx = size / 2 - 0.5;
  for (let y = 0; y < size; y++) {
    const rowStart = y * (size * 4 + 1);
    raw[rowStart] = 0;
    for (let x = 0; x < size; x++) {
      const dx = x - cx;
      const dy = y - cx;
      const dist = Math.sqrt(dx * dx + dy * dy);
      const o = rowStart + 1 + x * 4;
      if (dist <= size / 2 - 1) {
        raw[o] = 0xff; raw[o + 1] = 0xb3; raw[o + 2] = 0x00; raw[o + 3] = 0xff;
      } else if (dist <= size / 2) {
        raw[o] = 0xff; raw[o + 1] = 0xd5; raw[o + 2] = 0x4f; raw[o + 3] = 0x99;
      } else {
        raw[o + 3] = 0;
      }
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", zlib.deflateSync(raw)),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

function createTray() {
  if (tray) return;
  const icon = nativeImage.createFromBuffer(sunIconPng(16));
  tray = new Tray(icon);
  tray.setToolTip("Sun-Share");
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: "Sun-Share'ı aç", click: () => showWindow() },
      {
        label: "Ekran görüntüsü paylaş",
        click: () => void takeScreenshot(),
      },
      { type: "separator" },
      {
        label: "Çıkış",
        click: () => {
          quitting = true;
          app.quit();
        },
      },
    ]),
  );
  tray.on("click", () => showWindow());
}

function showWindow() {
  if (!mainWindow) {
    createWindow();
    return;
  }
  mainWindow.show();
  mainWindow.focus();
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1180,
    height: 780,
    minWidth: 860,
    minHeight: 620,
    title: "Sun-Share",
    autoHideMenuBar: true,
    backgroundColor: "#FFF7EA",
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
  mainWindow.on("close", (e) => {
    if (closeToTray && !quitting) {
      e.preventDefault();
      mainWindow.hide();
    }
  });
  mainWindow.on("closed", () => {
    mainWindow = null;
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

// ---- LAN beacon dinleyici (diğer Sun-Share cihazlarını gör) ----
const beacons = new Map();

function startBeaconListener() {
  try {
    const sock = dgram.createSocket({ type: "udp4", reuseAddr: true });
    sock.on("error", () => undefined);
    sock.on("message", (msg, rinfo) => {
      try {
        const data = JSON.parse(msg.toString("utf8"));
        if (data.app !== "sunshare") return;
        beacons.set(String(data.deviceId), {
          deviceId: String(data.deviceId),
          deviceName: String(data.deviceName || "Cihaz"),
          baseUrl: `http://${rinfo.address}:${data.port || 8787}`,
          version: String(data.version || ""),
          lastSeen: Date.now(),
        });
      } catch {
        /* ignore */
      }
    });
    sock.bind(8788);
    setInterval(() => {
      const now = Date.now();
      for (const [id, b] of beacons) {
        if (now - b.lastSeen > 20000) beacons.delete(id);
      }
    }, 10000).unref();
  } catch {
    /* beacon opsiyonel */
  }
}

async function takeScreenshot() {
  const sources = await desktopCapturer.getSources({
    types: ["screen"],
    thumbnailSize: { width: 1920, height: 1080 },
  });
  if (!sources.length) throw new Error("Ekran bulunamadı");
  const png = sources[0].thumbnail.toPNG();
  const dest = path.join(downloadsDir(), `ekran-${Date.now()}.png`);
  fs.writeFileSync(dest, png);
  if (Notification.isSupported()) {
    new Notification({
      title: "Ekran görüntüsü alındı",
      body: dest,
    }).show();
  }
  return { path: dest, size: png.length, base64: png.toString("base64") };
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

ipcMain.handle("kodkopru:screenshot", async () => takeScreenshot());

ipcMain.handle("kodkopru:capture-screens", async () => {
  const sources = await desktopCapturer.getSources({
    types: ["screen"],
    thumbnailSize: { width: 1920, height: 1080 },
  });
  return sources.map((s) => ({
    id: s.id,
    name: s.name,
    dataUrl: s.thumbnail.toDataURL(),
  }));
});

ipcMain.handle("kodkopru:read-clipboard", async () => clipboard.readText());

ipcMain.handle("kodkopru:write-clipboard", async (_e, text) => {
  clipboard.writeText(String(text || ""));
});

ipcMain.handle("kodkopru:paste-text", async (_e, text) => {
  clipboard.writeText(String(text || ""));
  await new Promise((r) => setTimeout(r, 80));
  const tryCmd = (cmd, args) =>
    new Promise((resolve) => {
      execFile(cmd, args, { timeout: 2000 }, (err) => resolve(!err));
    });
  if (await tryCmd("xdotool", ["key", "--clearmodifiers", "ctrl+v"])) {
    return { ok: true, method: "xdotool" };
  }
  if (await tryCmd("wtype", ["-M", "ctrl", "v", "-m", "ctrl"])) {
    return { ok: true, method: "wtype" };
  }
  return { ok: true, method: "clipboard" };
});

ipcMain.handle("kodkopru:beacons", async () => [...beacons.values()]);

ipcMain.handle("kodkopru:get-autostart", async () => {
  return app.getLoginItemSettings().openAtLogin;
});

ipcMain.handle("kodkopru:set-autostart", async (_e, enabled) => {
  app.setLoginItemSettings({ openAtLogin: Boolean(enabled) });
  return app.getLoginItemSettings().openAtLogin;
});

ipcMain.handle("kodkopru:set-close-to-tray", async (_e, enabled) => {
  closeToTray = Boolean(enabled);
});

app.whenReady().then(async () => {
  const grant = new Set(["media", "clipboard-read", "clipboard-sanitized-write", "display-capture", "notifications"]);
  session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => {
    callback(grant.has(permission));
  });
  session.defaultSession.setPermissionCheckHandler((_wc, permission) => grant.has(permission) || permission === "media");
  startServer();
  startBeaconListener();
  await waitForServer();
  createWindow();
  createTray();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (closeToTray && !quitting) return; // tepside yaşamaya devam et
  stopServer();
  if (process.platform !== "darwin") app.quit();
});

app.on("before-quit", () => {
  quitting = true;
  stopServer();
});
