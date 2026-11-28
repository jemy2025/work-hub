import { build } from 'esbuild';
import fs from 'node:fs';
fs.rmSync('dist', { recursive: true, force: true });
fs.mkdirSync('dist', { recursive: true });
const common = { bundle: true, format: 'esm', platform: 'neutral', target: 'es2022',
  mainFields: ['module', 'main'], conditions: ['worker', 'browser'] };
// One worker: API + MCP + embedded static files + cron
await build({ ...common, entryPoints: ['src/worker.js'], outfile: 'dist/worker.js',
  loader: { '.html': 'text', '.css': 'text', '.webmanifest': 'text', '.svg': 'text', '.png': 'binary' },
  // public/app.js and sw.js are browser files embedded as text, not bundled as code
  plugins: [{ name: 'raw-js', setup(b) {
    b.onResolve({ filter: /public\/(app|sw)\.js$/ }, (a) => ({ path: new URL(a.path, 'file://' + a.resolveDir + '/').pathname, namespace: 'raw' }));
    b.onLoad({ filter: /.*/, namespace: 'raw' }, (a) => ({ contents: fs.readFileSync(a.path, 'utf8'), loader: 'text' }));
  } }],
});
console.log('built dist/worker.js', fs.statSync('dist/worker.js').size, 'bytes');
