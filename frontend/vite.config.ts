import preact from "@preact/preset-vite";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import type { Plugin } from "vite";
import { defineConfig } from "vitest/config";

// Content Security Policy for the production build. There is no server that
// could send headers (GitHub Pages), so it is delivered as a <meta> tag.
// 'wasm-unsafe-eval' is required to run SQLite (WebAssembly); no inline
// scripts or styles, nothing from other origins, no network connections
// except to the app's own files.
const CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self'",
  "img-src 'self' data: blob:",
  "connect-src 'self'",
  "worker-src 'self'",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");

const csp = (): Plugin => ({
  name: "mfp-csp",
  apply: "build", // the dev server injects styles inline, so only the build gets the CSP
  transformIndexHtml: (html) =>
    html.replace(`<meta charset="UTF-8" />`, `<meta charset="UTF-8" />\n    <meta http-equiv="Content-Security-Policy" content="${CSP}" />`),
});

// Offline: writes the complete file list of this build and a content hash into
// dist/sw.js, so the service worker caches everything at install and a new build
// is a new cache version.
const precache = (): Plugin => {
  let outDir = "dist";
  return {
    name: "mfp-precache",
    apply: "build",
    configResolved: (c) => { outDir = c.build.outDir; },
    writeBundle() {
      const files: string[] = [];
      const walk = (d: string) => {
        for (const f of readdirSync(d)) {
          const p = join(d, f);
          if (statSync(p).isDirectory()) walk(p);
          else files.push(relative(outDir, p).split("\\").join("/"));
        }
      };
      walk(outDir);
      const list = files.filter((f) => f !== "sw.js" && f !== "index.html").sort();
      const hash = createHash("sha256");
      for (const f of ["index.html", ...list]) hash.update(f).update(readFileSync(join(outDir, f)));
      const swPath = join(outDir, "sw.js");
      const sw = readFileSync(swPath, "utf8")
        .replace("__MFP_VERSION__", hash.digest("hex").slice(0, 12))
        .replace(/\/\*__MFP_PRECACHE__\*\/ \[[^\]]*\]/, JSON.stringify(["./", ...list.map((f) => "./" + f)]));
      if (sw.includes("__MFP_")) throw new Error("sw.js placeholders not replaced");
      writeFileSync(swPath, sw);
    },
  };
};

export default defineConfig({
  base: "./", // works at / and in a sub-folder such as /MyFitnessPal/
  plugins: [preact(), csp(), precache()],
  build: { target: "es2022", sourcemap: false, assetsInlineLimit: 0 },
  test: { environment: "node" },
});
