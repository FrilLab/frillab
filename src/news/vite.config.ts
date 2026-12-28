import { readFileSync } from 'node:fs';
import { fileURLToPath, URL } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';

const path = (file: string) => fileURLToPath(new URL(file, import.meta.url));

/** Shell, styles and script of the News pages. The Worker that serves News deploys them with its code. */
export default defineConfig({
  root: path('.'),
  base: '/news/',
  publicDir: false,
  plugins: [
    tailwindcss(),
    // The same page as for every other missing address.
    { name: 'not-found', generateBundle() { this.emitFile({ type: 'asset', fileName: '404.html', source: readFileSync(path('../../public/404.html')) }); } },
  ],
  build: {
    outDir: path('../../dist-admin/news'),
    emptyOutDir: true,
    sourcemap: false,
    modulePreload: { polyfill: false },
    rollupOptions: { input: path('page.html') },
  },
});
