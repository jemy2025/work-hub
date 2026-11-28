// Cron worker: every minute, send push notifications for due schedules.
import { runDueNotifications } from './shared.js';

export default {
  async scheduled(event, env, ctx) {
    const out = await runDueNotifications(env);
    if (out.length) console.log(JSON.stringify(out));
  },
  async fetch() {
    return new Response('work-hub notifier', { status: 200 });
  },
};
