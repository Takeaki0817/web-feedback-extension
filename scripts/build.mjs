import { access, readFile, rm } from "node:fs/promises";
import { resolve } from "node:path";
import { build } from "vite";

const root = resolve(import.meta.dirname, "..");
const outDir = resolve(root, "dist");

await rm(outDir, { recursive: true, force: true });

await build({
  root,
  base: "./",
  build: {
    outDir,
    emptyOutDir: true,
    rolldownOptions: {
      input: resolve(root, "options.html"),
    },
  },
});

const scriptEntries = [
  {
    entry: "src/service-worker/index.ts",
    fileName: "service-worker",
    formats: ["es"],
    name: "WebFeedbackServiceWorker",
  },
  {
    entry: "src/content/index.ts",
    fileName: "content",
    formats: ["iife"],
    name: "WebFeedbackContent",
  },
  {
    entry: "src/github-attachment-adapter/index.ts",
    fileName: "github-attachment",
    formats: ["iife"],
    name: "WebFeedbackGithubAttachment",
  },
];

for (const script of scriptEntries) {
  await build({
    root,
    publicDir: false,
    build: {
      outDir,
      emptyOutDir: false,
      lib: {
        entry: script.entry,
        formats: script.formats,
        name: script.name,
        fileName: () => `${script.fileName}.js`,
      },
      rolldownOptions: {
        output: {
          codeSplitting: false,
        },
      },
    },
  });
}

await Promise.all([
  rm(resolve(outDir, "test-image.png"), { force: true }),
  rm(resolve(outDir, "test-image.svg"), { force: true }),
]);

const requiredFiles = [
  "manifest.json",
  "options.html",
  "service-worker.js",
  "content.js",
  "github-attachment.js",
  "icons/icon16.png",
  "icons/icon32.png",
  "icons/icon48.png",
  "icons/icon128.png",
];
await Promise.all(requiredFiles.map((file) => access(resolve(outDir, file))));

const manifest = JSON.parse(await readFile(resolve(outDir, "manifest.json"), "utf8"));
if (
  manifest.background?.service_worker !== "service-worker.js" ||
  manifest.options_page !== "options.html"
) {
  throw new Error("Built manifest entry paths do not match the generated files");
}
