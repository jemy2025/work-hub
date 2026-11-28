// Single Cloudflare Worker: website + API + Claude connector (fetch)
// and the every-minute notification check (scheduled).
import app from './pages.js';
import { runDueNotifications } from './shared.js';

export default {
  fetch: app.fetch,
  async scheduled(event, env, ctx) {
    const out = await runDueNotifications(env);
    if (out.length) console.log(JSON.stringify(out));
  },
};
