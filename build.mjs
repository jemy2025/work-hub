import { build } from 'esbuild';
import fs from 'node:fs';
fs.rmSync('dist', { recursive: true, force: true });
fs.mkdirSync('dist/notifier', { recursive: true });
const common = { bundle: true, format: 'esm', platform: 'neutral', target: 'es2022',
  mainFields: ['module', 'main'], conditions: ['worker', 'browser'] };
// Pages app (API + MCP + embedded static files)
await build({ ...common, entryPoints: ['src/pages.js'], outfile: 'dist/_worker.js',
  loader: { '.html': 'text', '.css': 'text', '.webmanifest': 'text', '.svg': 'text', '.png': 'binary' },
  // public/app.js and sw.js are browser files embedded as text, not bundled as code
  plugins: [{ name: 'raw-js', setup(b) {
    b.onResolve({ filter: /public\/(app|sw)\.js$/ }, (a) => ({ path: new URL(a.path, 'file://' + a.resolveDir + '/').pathname, namespace: 'raw' }));
    b.onLoad({ filter: /.*/, namespace: 'raw' }, (a) => ({ contents: fs.readFileSync(a.path, 'utf8'), loader: 'text' }));
  } }],
});
// Notifier worker (cron, every minute)
await build({ ...common, entryPoints: ['src/cron.js'], outfile: 'dist/notifier/index.js' });
for (const f of ['dist/_worker.js', 'dist/notifier/index.js']) console.log('built', f, fs.statSync(f).size, 'bytes');
