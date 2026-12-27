import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { fileURLToPath, URL } from "node:url";

const path = (file: string) => fileURLToPath(new URL(file, import.meta.url));

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { "@": path("./src") } },
  build: {
    sourcemap: false,
    outDir: process.env.SITE_OUT_DIR ?? "dist",
    emptyOutDir: true,
    modulePreload: { polyfill: false },
    rollupOptions: { input: [path("index.html"), path("news.html")] },
  },
});
