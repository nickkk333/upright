#!/usr/bin/env node
/**
 * Builds the Capacitor Android app and copies the debug APK into release/.
 *
 * Usage: pnpm build:android
 *
 * Requires a JDK 21 and an Android SDK with the platform version from
 * android/variables.gradle. The CI workflow (.github/workflows/android.yml) has both.
 */

import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, appendFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const androidDir = join(root, "android");
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));

const windows = process.platform === "win32";
const command = windows ? "gradlew.bat" : "sh";
const args = windows
  ? ["assembleDebug", "--no-daemon"]
  : ["gradlew", "assembleDebug", "--no-daemon"];

const build = spawnSync(command, args, {
  cwd: androidDir,
  stdio: "inherit",
  shell: windows,
});

if (build.error) {
  console.error(`Could not run the Gradle wrapper: ${build.error.message}`);
  console.error("Install JDK 21 and the Android SDK, then set ANDROID_HOME.");
  process.exit(1);
}
if (build.status !== 0) process.exit(build.status ?? 1);

const apk = join(androidDir, "app", "build", "outputs", "apk", "debug", "app-debug.apk");
if (!existsSync(apk)) {
  console.error(`Gradle did not produce ${apk}`);
  process.exit(1);
}

const outDir = join(root, "release");
mkdirSync(outDir, { recursive: true });
const out = join(outDir, `Upright-${pkg.version}-debug.apk`);
copyFileSync(apk, out);

console.log(`\nAPK: ${out}`);
console.log(`Version: ${pkg.version}`);

if (process.env.GITHUB_OUTPUT) {
  appendFileSync(process.env.GITHUB_OUTPUT, `apk=${out}\n`);
}
