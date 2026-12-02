#!/usr/bin/env node
/**
 * Starts Vite and launches the Electron shell against it, so the desktop app can be
 * developed with hot reload instead of rebuilding the installer every time.
 *
 * Usage: pnpm dev:desktop
 */

import { spawn } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import electron from "electron";
import { createServer } from "vite";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const vite = await createServer({ root });
await vite.listen();
const url = vite.resolvedUrls?.local?.[0];
if (!url) {
  console.error("Vite did not report a local address.");
  await vite.close();
  process.exit(1);
}

console.log(`Vite dev server: ${url}`);
const child = spawn(electron, ["."], {
  cwd: root,
  stdio: "inherit",
  env: { ...process.env, UPRIGHT_DEV_URL: url },
});

const shutdown = async (code) => {
  await vite.close();
  process.exit(code ?? 0);
};

child.on("exit", (code) => void shutdown(code));
process.on("SIGINT", () => child.kill());
process.on("SIGTERM", () => child.kill());
