// Build the desktop UI and the isolated component runtime as separate HTML entries.
import { resolve } from 'node:path';
import { cp, mkdir } from 'node:fs/promises';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  plugins: [tailwindcss(), {
    name: 'reader-pdf-resources',
    async closeBundle() {
      await mkdir('dist/ui/pdf', { recursive: true });
      await Promise.all(['cmaps', 'standard_fonts', 'wasm'].map(directory =>
        cp(`node_modules/pdfjs-dist/${directory}`, `dist/ui/pdf/${directory}`, { recursive: true })));
    },
  }],
  esbuild: { jsx: 'automatic' },
  build: {
    outDir: 'dist/ui',
    target: 'es2023',
    rollupOptions: { input: { reader: resolve('index.html'), widget: resolve('widget.html') } },
  },
});
