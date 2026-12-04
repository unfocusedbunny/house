import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import fs from 'node:fs';
import { createHash } from 'node:crypto';

// Start downloading the house model at once, side by side with the app code
// (the file names change with each model version, so they're read from the manifest).
function preloadModel(): Plugin {
  return {
    name: 'preload-model',
    transformIndexHtml() {
      const m = JSON.parse(fs.readFileSync('public/model/manifest.json', 'utf8')) as { parts: { file: string; wait?: boolean; lazy?: boolean }[] };
      // (not the parts that only load when asked for, like the estate: that waits for a tap on the castle)
      return m.parts.filter(p => p.wait !== false && !p.lazy).map(p => ({
        tag: 'link', injectTo: 'head' as const,
        attrs: { rel: 'preload', href: `/model/${p.file}`, as: 'fetch', crossorigin: '' },
      }));
    },
  };
}

// The offline copy (scripts/sw.js): a list of every file the app needs, the house and the estate included,
// so it can open with no signal. Its version changes whenever any of them does.
function offlineCopy(): Plugin {
  return {
    name: 'offline-copy',
    apply: 'build',
    enforce: 'post',
    generateBundle(_, bundle) {
      const manifest = fs.readFileSync('public/model/manifest.json', 'utf8');
      const parts = (JSON.parse(manifest) as { parts: { file: string }[] }).parts.map(p => 'model/' + p.file);
      const built = Object.keys(bundle).filter(f => f !== 'index.html' && !f.endsWith('.map'));
      const fonts = fs.readdirSync('public/fonts').map(f => 'fonts/' + f);
      const files = ['/', ...[...built, 'model/manifest.json', ...parts, ...fonts, 'icon.svg'].map(f => '/' + f)];
      const page = bundle['index.html'];
      const hash = createHash('sha256').update(files.join('\n') + manifest + (page && 'source' in page ? String(page.source) : ''));
      for (const f of [...fonts, 'icon.svg']) hash.update(fs.readFileSync('public/' + f));   // (these keep their names when they change)
      const version = hash.digest('hex').slice(0, 12);
      const source = fs.readFileSync('scripts/sw.js', 'utf8').replace('__FILES__', JSON.stringify(files)).replace('__VERSION__', version);
      this.emitFile({ type: 'asset', fileName: 'sw.js', source });
    },
  };
}

export default defineConfig({
  plugins: [react(), preloadModel(), offlineCopy()],
  build: { chunkSizeWarningLimit: 1000 },
});
