import { globSync } from "node:fs"
import { resolve } from "node:path"
import { defineConfig } from "vite"

const siteRoot = resolve(import.meta.dirname, "site")

const toolPages = globSync("*/index.html", { cwd: siteRoot }).map((page) =>
  resolve(siteRoot, page),
)

export default defineConfig({
  root: siteRoot,
  // GitHub Pages serves this repository under /<repo>/, so absolute URLs would break.
  base: "./",
  build: {
    outDir: resolve(import.meta.dirname, "dist"),
    emptyOutDir: true,
    license: { fileName: "third-party-licenses.txt" },
    chunkSizeWarningLimit: 1000,
    rolldownOptions: {
      input: [resolve(siteRoot, "index.html"), ...toolPages],
    },
  },
})
