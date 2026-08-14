import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const androidDir = path.join(root, "android");

function findJdk21() {
  if (process.env.JAVA_HOME && process.env.JAVA_HOME.includes("21")) {
    return process.env.JAVA_HOME;
  }
  const base = "C:\\Program Files\\Microsoft";
  if (!existsSync(base)) return process.env.JAVA_HOME || "";
  const hit = readdirSync(base).find((n) => n.startsWith("jdk-21"));
  return hit ? path.join(base, hit) : process.env.JAVA_HOME || "";
}

const jdk = findJdk21();
const env = { ...process.env };
if (jdk) {
  env.JAVA_HOME = jdk;
  env.PATH = `${path.join(jdk, "bin")}${path.delimiter}${env.PATH || ""}`;
}
if (!env.ANDROID_HOME && existsSync(path.join(env.LOCALAPPDATA || "", "Android", "Sdk"))) {
  env.ANDROID_HOME = path.join(env.LOCALAPPDATA, "Android", "Sdk");
  env.ANDROID_SDK_ROOT = env.ANDROID_HOME;
}

const gradlew = process.platform === "win32" ? "gradlew.bat" : "./gradlew";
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
const dest = path.join(outDir, "SunShare-1.2.0-debug.apk");
copyFileSync(apk, dest);
console.log("\nAPK hazır:", dest);
