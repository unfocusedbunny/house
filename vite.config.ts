import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import fs from 'node:fs';

// Start downloading the house model at once, side by side with the app code
// (the file names change with each model version, so they're read from the manifest).
function preloadModel(): Plugin {
  return {
    name: 'preload-model',
    transformIndexHtml() {
      const m = JSON.parse(fs.readFileSync('public/model/manifest.json', 'utf8')) as { parts: { file: string; wait?: boolean }[] };
      return m.parts.filter(p => p.wait !== false).map(p => ({
        tag: 'link', injectTo: 'head' as const,
        attrs: { rel: 'preload', href: `/model/${p.file}`, as: 'fetch', crossorigin: '' },
      }));
    },
  };
}

export default defineConfig({
  plugins: [react(), preloadModel()],
  build: { chunkSizeWarningLimit: 1000 },
});
