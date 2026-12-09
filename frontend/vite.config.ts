import preact from "@preact/preset-vite";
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

export default defineConfig({
  base: "./", // works at / and in a sub-folder such as /MyFitnessPal/
  plugins: [preact(), csp()],
  build: { target: "es2022", sourcemap: false, assetsInlineLimit: 0 },
  test: { environment: "node" },
});
