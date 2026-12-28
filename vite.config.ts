import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { fileURLToPath, URL } from "node:url";

const path = (file: string) => fileURLToPath(new URL(file, import.meta.url));
/** News comes from the CMS. While `npm run admin` runs, the dev server shows its articles. */
const cms = process.env.CMS_ORIGIN ?? "http://localhost:8788";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { "@": path("./src") } },
  server: {
    proxy: { "^/((ko|ja)/)?news(/|$|\\?)": cms, "^/media/": cms, "^/sitemap": cms },
  },
  build: {
    sourcemap: false,
    outDir: process.env.SITE_OUT_DIR ?? "dist",
    emptyOutDir: true,
    modulePreload: { polyfill: false },
  },
});
