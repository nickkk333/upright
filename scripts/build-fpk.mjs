#!/usr/bin/env node
/**
 * Build a fnOS .fpk package from the fnos/ directory.
 *
 * Usage:
 *   UPRIGHT_IMAGE=ghcr.io/owner/upright:0.1.0 node scripts/build-fpk.mjs
 *
 * Environment:
 *   UPRIGHT_IMAGE  Docker image written into the packaged compose file.
 *                  Defaults to upright:local for on-device testing.
 *   FPK_VERSION    Package version. Defaults to package.json version.
 *   FNPACK         Path to the fnpack executable. Defaults to `fnpack`.
 */

import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const stageRoot = join(root, "build", "fpk");
const outDir = join(root, "dist-fpk");

const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const version = process.env.FPK_VERSION || pkg.version;
const image = process.env.UPRIGHT_IMAGE || "upright:local";

if (!/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.test(version)) {
  console.error(`FPK_VERSION is not a valid version: ${version}`);
  process.exit(1);
}

const sourceManifest = readFileSync(join(root, "fnos", "manifest"), "utf8");
const appnameMatch = sourceManifest.match(/^appname\s*=\s*(.+)$/m);
if (!appnameMatch) {
  console.error("fnos/manifest is missing appname");
  process.exit(1);
}
const appname = appnameMatch[1].trim();

for (const icon of ["ICON.PNG", "ICON_256.PNG"]) {
  if (!existsSync(join(root, "fnos", icon))) {
    console.error(`fnos/${icon} is missing; run scripts/make-fnos-icons.ps1 first`);
    process.exit(1);
  }
}

rmSync(stageRoot, { recursive: true, force: true });
mkdirSync(stageRoot, { recursive: true });
cpSync(join(root, "fnos"), join(stageRoot, appname), { recursive: true });

// The root go2rtc.yaml is the source of truth for both deployment methods.
cpSync(
  join(root, "go2rtc.yaml"),
  join(stageRoot, appname, "app", "docker", "go2rtc.yaml"),
);

const composePath = join(
  stageRoot,
  appname,
  "app",
  "docker",
  "docker-compose.yaml",
);
const compose = readFileSync(composePath, "utf8");
writeFileSync(composePath, compose.replaceAll("__UPRIGHT_IMAGE__", image));

const manifestPath = join(stageRoot, appname, "manifest");
const manifest = readFileSync(manifestPath, "utf8").replace(
  /^version\s*=.*$/m,
  `version=${version}`,
);
writeFileSync(manifestPath, manifest);

// fnpack preserves the executable bit when running on Linux. Set it
// explicitly so the cmd scripts are executable after installation.
for (const name of readdirSync(join(stageRoot, appname, "cmd"))) {
  try {
    chmodSync(join(stageRoot, appname, "cmd", name), 0o755);
  } catch {
    // chmod is a no-op on Windows; fnOS normalizes cmd permissions itself.
  }
}

rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });

const fnpack = process.env.FNPACK || "fnpack";
const result = spawnSync(
  fnpack,
  ["build", "--directory", join(stageRoot, appname)],
  { cwd: outDir, stdio: "inherit" },
);

if (result.error) {
  console.error(
    `Could not run fnpack (${fnpack}). Download it from https://developer.fnnas.com/docs/cli/fnpack/ and add it to PATH, or set FNPACK.`,
  );
  console.error(result.error.message);
  process.exit(1);
}
if (result.status !== 0) {
  process.exit(result.status ?? 1);
}

const built = join(outDir, `${appname}.fpk`);
const finalPath = join(outDir, `${appname}-${version}.fpk`);
if (!existsSync(built)) {
  console.error(`fnpack did not create ${built}`);
  process.exit(1);
}
if (existsSync(finalPath)) rmSync(finalPath, { force: true });
renameSync(built, finalPath);

console.log(`\nFPK: ${finalPath}`);
console.log(`Image: ${image}`);
console.log(`Version: ${version}`);

if (process.env.GITHUB_OUTPUT) {
  writeFileSync(
    process.env.GITHUB_OUTPUT,
    [
      `fpk_file=${finalPath}`,
      `version=${version}`,
      `appname=${appname}`,
      "",
    ].join("\n"),
    { flag: "a" },
  );
}
