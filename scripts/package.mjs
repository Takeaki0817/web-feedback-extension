import { rm } from "node:fs/promises";
import { resolve } from "node:path";
import { spawn } from "node:child_process";

const root = resolve(import.meta.dirname, "..");
const outDir = resolve(root, "dist");
const archive = resolve(root, "web-feedback-extension.zip");

await import("./build.mjs");
await rm(archive, { force: true });

await new Promise((resolvePromise, reject) => {
  const process = spawn("zip", ["-qr", archive, "."], {
    cwd: outDir,
    stdio: "inherit",
  });
  process.once("error", reject);
  process.once("exit", (code) => {
    if (code === 0) {
      resolvePromise();
      return;
    }
    reject(new Error(`zip exited with code ${code ?? "unknown"}`));
  });
});

console.log(`Created ${archive}`);
