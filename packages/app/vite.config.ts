import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "path";
import { createHash } from "node:crypto";
import { realpathSync, readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";

// Keep PDF fonts, CMaps and decoders local, including offline native builds and
// Pages subpaths. These assets are fetched only when a PDF needs them.
const pdfRoot = path.dirname(
  createRequire(import.meta.url).resolve("pdfjs-dist/package.json"),
);
const pdfAssets = new Map<string, string>(
  ["cmaps", "standard_fonts", "wasm"].flatMap((folder) =>
    readdirSync(path.join(pdfRoot, folder))
      .filter((name) => /\.(bcmap|pfb|ttf|wasm)$/.test(name))
      .map(
        (name) =>
          [
            `pdf-assets/${folder}/${name}`,
            path.join(pdfRoot, folder, name),
          ] as const,
      ),
  ),
);

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => ({
  base: mode === "pages" ? process.env.GITPULSE_WEB_BASE || "/git-pulse/" : "/",
  envDir: path.resolve(__dirname, "../.."),
  plugins: [
    react(),
    {
      name: "gitpulse-pdf-assets",
      generateBundle() {
        for (const [fileName, location] of pdfAssets)
          this.emitFile({
            type: "asset",
            fileName,
            source: readFileSync(location),
          });
      },
      configureServer(server) {
        server.middlewares.use((request, response, next) => {
          const key = request.url?.split("?")[0].replace(/^\//, "");
          const location = key && pdfAssets.get(key);
          if (!location) return next();
          response.setHeader(
            "Content-Type",
            location.endsWith(".wasm")
              ? "application/wasm"
              : "application/octet-stream",
          );
          response.end(readFileSync(location));
        });
      },
    },
    {
      name: "gitpulse-dev-identity",
      apply: "serve",
      configureServer(server) {
        const workspace = createHash("sha256")
          .update(realpathSync(__dirname))
          .digest("hex")
          .slice(0, 20);
        server.middlewares.use("/__gitpulse_dev__", (_request, response) => {
          response.setHeader("Content-Type", "application/json");
          response.setHeader("Cache-Control", "no-store");
          response.end(JSON.stringify({ name: "gitpulse", workspace }));
        });
      },
    },
  ],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
      "@components": path.resolve(__dirname, "./src/components"),
      "@services": path.resolve(__dirname, "./src/services"),
      "@hooks": path.resolve(__dirname, "./src/hooks"),
      "@types": path.resolve(__dirname, "./src/types"),
      "@utils": path.resolve(__dirname, "./src/utils"),
    },
  },

  // Vite options tailored for Tauri to prevent too much memory consumption
  build: {
    target: ["es2020", "chrome97"],
    minify: !process.env.TAURI_DEBUG ? "esbuild" : false,
    sourcemap: !!process.env.TAURI_DEBUG,
    rollupOptions: {
      output: {
        manualChunks: {
          react: ["react", "react-dom", "react-router-dom"],
          arco: ["@arco-design/web-react"],
        },
      },
    },
  },

  // Prevent vite from obscuring rust errors
  clearScreen: false,

  // Tauri expects a fixed port, fail if that port is not available
  server: {
    host: process.env.TAURI_DEV_HOST || "0.0.0.0",
    port: 1420,
    strictPort: true,
    proxy: {
      "^/api/github/login/(device/code|oauth/access_token)$": {
        target: "https://github.com",
        changeOrigin: true,
        rewrite: (url) => url.replace("/api/github", ""),
        timeout: 20000,
        proxyTimeout: 20000,
      },
    },
    watch: {
      // Using polling since fsEvents doesn't work on all platforms
      usePolling: true,
      // Tauri watches Rust itself; polling native build outputs wastes CPU.
      ignored: ["**/src-tauri/**"],
    },
  },
}));
