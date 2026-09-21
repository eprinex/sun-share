import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, existsSync, readdirSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const androidDir = path.join(root, "android");

function findJdk() {
  if (process.env.JAVA_HOME) return process.env.JAVA_HOME;
  const home = os.homedir();
  const candidates = [
    path.join(home, ".local", "jdk-21"),
    "/usr/lib/jvm/java-21-openjdk",
    "/usr/lib/jvm/java-17-openjdk",
    "/usr/lib/jvm/default",
  ];
  const winBase = "C:\\Program Files\\Microsoft";
  if (existsSync(winBase)) {
    const hit = readdirSync(winBase).find((n) => n.startsWith("jdk-21") || n.startsWith("jdk-17"));
    if (hit) candidates.unshift(path.join(winBase, hit));
  }
  return candidates.find((p) => existsSync(p)) || "";
}

const jdk = findJdk();
const env = { ...process.env };
if (jdk) {
  env.JAVA_HOME = jdk;
  env.PATH = `${path.join(jdk, "bin")}${path.delimiter}${env.PATH || ""}`;
}
const sdkGuesses = [
  env.ANDROID_HOME,
  env.ANDROID_SDK_ROOT,
  path.join(os.homedir(), "Android", "Sdk"),
  path.join(env.LOCALAPPDATA || "", "Android", "Sdk"),
].filter(Boolean);
const sdk = sdkGuesses.find((p) => existsSync(p));
if (sdk) {
  env.ANDROID_HOME = sdk;
  env.ANDROID_SDK_ROOT = sdk;
}

const gradlew = process.platform === "win32" ? "gradlew.bat" : "./gradlew";

// Web paketini Android varlıklarına tazele — yoksa eski arayüz paketlenir
const npx = process.platform === "win32" ? "npx.cmd" : "npx";
const sync = spawnSync(npx, ["cap", "sync", "android"], {
  cwd: root,
  env,
  stdio: "inherit",
  shell: process.platform === "win32",
});
if (sync.status !== 0) {
  console.error("cap sync başarısız");
  process.exit(sync.status || 1);
}

const result = spawnSync(gradlew, ["assembleDebug", "--no-daemon"], {
  cwd: androidDir,
  env,
  stdio: "inherit",
  shell: process.platform === "win32",
});

if (result.status !== 0) {
  process.exit(result.status || 1);
}

const apk = path.join(
  androidDir,
  "app",
  "build",
  "outputs",
  "apk",
  "debug",
  "app-debug.apk",
);
const outDir = path.join(root, "release", "android");
mkdirSync(outDir, { recursive: true });
const pkg = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
const dest = path.join(outDir, `SunShare-${pkg.version}-debug.apk`);
copyFileSync(apk, dest);
console.log("\nAPK hazır:", dest);
