// HTTP handler: JSON API, MCP endpoint, embedded static files.
import {
  UserError, listProjects, getProject, createProject, updateProject, createSchedule, updateSchedule,
  listSchedules, getSchedule, sendPushToAll, nowIso, addItems, updateItem, trashSchedule, restoreSchedule, listTrash, addNote, carryOver, createCategory, updateCategory, deleteCategory,
} from './shared.js';
import {
  hashPassword, verifyPassword, getSetting, setSetting, createSession, destroySession, isLoggedIn,
  checkLock, recordFail, clearFails, randomToken, safeEqual,
} from './auth.js';
import { handleMcp } from './mcp.js';
import { serveStatic } from './static.js';

const json = (data, init = {}) =>
  Response.json(data, { ...init, headers: { 'Cache-Control': 'no-store', ...(init.headers || {}) } });
const err = (status, message) => json({ error: message }, { status });

async function body(req) {
  const ct = req.headers.get('Content-Type') || '';
  if (!ct.includes('application/json')) throw new UserError('Content-Type must be application/json');
  return req.json();
}

async function ensureMcpToken(db) {
  let t = await getSetting(db, 'mcp_token');
  if (!t) {
    t = randomToken(24);
    await setSetting(db, 'mcp_token', t);
  }
  return t;
}

function id(v) {
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) throw new UserError('잘못된 id');
  return n;
}

async function api(req, env, url) {
  const db = env.DB;
  const path = url.pathname.replace(/^\/api/, '');
  const m = req.method;

  // ---- auth (no session required) ----
  if (path === '/auth/state' && m === 'GET') {
    const pw = await getSetting(db, 'password_hash');
    return json({ setup_needed: !pw, logged_in: pw ? await isLoggedIn(db, req) : false });
  }
  if (path === '/auth/setup' && m === 'POST') {
    if (await getSetting(db, 'password_hash')) return err(400, '이미 비밀번호가 설정되어 있습니다.');
    const { code, password } = await body(req);
    if (!env.SETUP_CODE || !safeEqual(String(code || '').trim(), env.SETUP_CODE)) {
      return err(403, '설정 코드가 올바르지 않습니다.');
    }
    if (!password || String(password).length < 8) return err(400, '비밀번호는 8자 이상이어야 합니다.');
    await setSetting(db, 'password_hash', await hashPassword(String(password)));
    await ensureMcpToken(db);
    return json({ ok: true }, { headers: { 'Set-Cookie': await createSession(db) } });
  }
  if (path === '/auth/login' && m === 'POST') {
    const until = await checkLock(db);
    if (until) return err(429, '로그인 시도가 너무 많습니다. 15분 뒤에 다시 시도하세요.');
    const stored = await getSetting(db, 'password_hash');
    if (!stored) return err(400, '먼저 비밀번호를 설정하세요.');
    const { password } = await body(req);
    if (!(await verifyPassword(String(password || ''), stored))) {
      await recordFail(db);
      return err(401, '비밀번호가 올바르지 않습니다.');
    }
    await clearFails(db);
    return json({ ok: true }, { headers: { 'Set-Cookie': await createSession(db) } });
  }
  if (path === '/auth/logout' && m === 'POST') {
    return json({ ok: true }, { headers: { 'Set-Cookie': await destroySession(db, req) } });
  }

  // ---- everything else requires a session ----
  if (!(await isLoggedIn(db, req))) return err(401, '로그인이 필요합니다.');

  if (path === '/auth/password' && m === 'POST') {
    const { current, password } = await body(req);
    const stored = await getSetting(db, 'password_hash');
    if (!(await verifyPassword(String(current || ''), stored))) return err(401, '현재 비밀번호가 올바르지 않습니다.');
    if (!password || String(password).length < 8) return err(400, '비밀번호는 8자 이상이어야 합니다.');
    await setSetting(db, 'password_hash', await hashPassword(String(password)));
    return json({ ok: true });
  }

  // projects
  if (path === '/projects' && m === 'GET') return json(await listProjects(db));
  if (path === '/projects' && m === 'POST') {
    const b = await body(req);
    return json(await createProject(db, b.name));
  }
  if (path === '/projects/reorder' && m === 'POST') {
    const { ids } = await body(req);
    if (!Array.isArray(ids)) throw new UserError('ids 배열이 필요합니다.');
    await db.batch(ids.map((pid, i) => db.prepare('UPDATE projects SET sort_order = ? WHERE id = ?').bind(i + 1, id(pid))));
    return json({ ok: true });
  }
  let mm;
  if ((mm = path.match(/^\/projects\/(\d+)$/))) {
    const pid = id(mm[1]);
    if (m === 'GET') {
      const p = (await listProjects(db)).find((x) => x.id === pid);
      return p ? json(p) : err(404, '프로젝트를 찾을 수 없습니다.');
    }
    if (m === 'PATCH') return json(await updateProject(db, pid, await body(req), 'web'));
    if (m === 'DELETE') {
      await db.prepare('DELETE FROM projects WHERE id = ?').bind(pid).run();
      return json({ ok: true });
    }
  }

  // categories
  if ((mm = path.match(/^\/projects\/(\d+)\/categories$/)) && m === 'POST') {
    return json(await createCategory(db, id(mm[1]), (await body(req)).name));
  }
  if ((mm = path.match(/^\/categories\/(\d+)$/))) {
    if (m === 'PATCH') return json(await updateCategory(db, id(mm[1]), await body(req)));
    if (m === 'DELETE') {
      await deleteCategory(db, id(mm[1]));
      return json({ ok: true });
    }
  }

  // schedules
  if (path === '/schedules' && m === 'GET') {
    const q = url.searchParams;
    return json(
      await listSchedules(db, {
        from: q.get('from') || undefined,
        to: q.get('to') || undefined,
        project_id: q.get('project_id') ? id(q.get('project_id')) : undefined,
        include_done: q.get('include_done') !== '0',
        end_before: q.get('end_before') || undefined,
      })
    );
  }
  if (path === '/schedules' && m === 'POST') return json(await createSchedule(db, await body(req), 'web'));
  if ((mm = path.match(/^\/schedules\/(\d+)$/))) {
    const sid = id(mm[1]);
    if (m === 'GET') {
      const s = await getSchedule(db, sid);
      return s ? json(s) : err(404, '일정을 찾을 수 없습니다.');
    }
    if (m === 'PATCH') return json(await updateSchedule(db, sid, await body(req)));
    if (m === 'DELETE') {
      await trashSchedule(db, sid); // 휴지통으로 (되살릴 수 있음)
      return json({ ok: true, trashed: true });
    }
  }
  if ((mm = path.match(/^\/schedules\/(\d+)\/notes$/)) && m === 'POST') {
    const b = await body(req);
    await addNote(db, id(mm[1]), { kind: 'note', body: b.body }, 'web');
    return json(await getSchedule(db, id(mm[1])));
  }
  if ((mm = path.match(/^\/schedules\/(\d+)\/carry$/)) && m === 'POST') {
    const b = await body(req);
    return json(await carryOver(db, id(mm[1]), { to_date: b.to_date, progress: b.progress, note: b.note }, 'web'));
  }
  if ((mm = path.match(/^\/schedules\/(\d+)\/restore$/)) && m === 'POST') {
    return json(await restoreSchedule(db, id(mm[1])));
  }
  if (path === '/trash' && m === 'GET') return json(await listTrash(db));
  if ((mm = path.match(/^\/trash\/(\d+)$/)) && m === 'DELETE') {
    // 영구 삭제: 휴지통에 있는 것만
    await db.prepare('DELETE FROM schedules WHERE id = ? AND deleted_at IS NOT NULL').bind(id(mm[1])).run();
    return json({ ok: true });
  }

  // schedule items (세부 일정)
  if ((mm = path.match(/^\/schedules\/(\d+)\/items$/)) && m === 'POST') {
    const b = await body(req);
    return json(await addItems(db, id(mm[1]), Array.isArray(b.items) ? b.items : [b]));
  }
  if ((mm = path.match(/^\/items\/(\d+)$/))) {
    const iid = id(mm[1]);
    if (m === 'PATCH') return json(await updateItem(db, iid, await body(req)));
    if (m === 'DELETE') {
      await db.prepare('DELETE FROM schedule_items WHERE id = ?').bind(iid).run();
      return json({ ok: true });
    }
  }

  // links
  if (path === '/links' && m === 'GET') {
    const pid = url.searchParams.get('project_id');
    const stmt = pid
      ? db.prepare('SELECT * FROM links WHERE project_id = ? ORDER BY id').bind(id(pid))
      : db.prepare('SELECT * FROM links ORDER BY project_id, id');
    return json((await stmt.all()).results);
  }
  if (path === '/links' && m === 'POST') {
    const b = await body(req);
    if (!(await getProject(db, id(b.project_id)))) throw new UserError('프로젝트를 찾을 수 없습니다.');
    if (!String(b.name || '').trim() || !String(b.url || '').trim()) throw new UserError('이름과 주소를 입력하세요.');
    return json(
      await db
        .prepare('INSERT INTO links (project_id, name, url, memo) VALUES (?, ?, ?, ?) RETURNING *')
        .bind(id(b.project_id), String(b.name).trim(), String(b.url).trim(), String(b.memo || ''))
        .first()
    );
  }
  if ((mm = path.match(/^\/links\/(\d+)$/))) {
    const lid = id(mm[1]);
    if (m === 'PATCH') {
      const b = await body(req);
      if (!String(b.name || '').trim() || !String(b.url || '').trim()) throw new UserError('이름과 주소를 입력하세요.');
      return json(
        await db
          .prepare('UPDATE links SET name = ?, url = ?, memo = ? WHERE id = ? RETURNING *')
          .bind(String(b.name).trim(), String(b.url).trim(), String(b.memo || ''), lid)
          .first()
      );
    }
    if (m === 'DELETE') {
      await db.prepare('DELETE FROM links WHERE id = ?').bind(lid).run();
      return json({ ok: true });
    }
  }

  // accounts (web only, never exposed through MCP)
  if (path === '/accounts' && m === 'GET') {
    return json((await db.prepare('SELECT * FROM accounts ORDER BY service COLLATE NOCASE, id').all()).results);
  }
  if (path === '/accounts' && m === 'POST') {
    const b = await body(req);
    if (!String(b.service || '').trim()) throw new UserError('서비스명을 입력하세요.');
    return json(
      await db
        .prepare('INSERT INTO accounts (service, url, login_id, memo) VALUES (?, ?, ?, ?) RETURNING *')
        .bind(String(b.service).trim(), String(b.url || '').trim(), String(b.login_id || '').trim(), String(b.memo || ''))
        .first()
    );
  }
  if ((mm = path.match(/^\/accounts\/(\d+)$/))) {
    const aid = id(mm[1]);
    if (m === 'PATCH') {
      const b = await body(req);
      if (!String(b.service || '').trim()) throw new UserError('서비스명을 입력하세요.');
      return json(
        await db
          .prepare('UPDATE accounts SET service = ?, url = ?, login_id = ?, memo = ? WHERE id = ? RETURNING *')
          .bind(String(b.service).trim(), String(b.url || '').trim(), String(b.login_id || '').trim(), String(b.memo || ''), aid)
          .first()
      );
    }
    if (m === 'DELETE') {
      await db.prepare('DELETE FROM accounts WHERE id = ?').bind(aid).run();
      return json({ ok: true });
    }
  }

  // push
  if (path === '/push/key' && m === 'GET') return json({ publicKey: env.VAPID_PUBLIC_KEY });
  if (path === '/push/subscribe' && m === 'POST') {
    const { subscription, label } = await body(req);
    const s = subscription || {};
    if (!s.endpoint || !s.keys?.p256dh || !s.keys?.auth) throw new UserError('구독 정보가 올바르지 않습니다.');
    await db
      .prepare(
        `INSERT INTO push_subs (endpoint, p256dh, auth, label) VALUES (?, ?, ?, ?)
         ON CONFLICT(endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth, label = excluded.label`
      )
      .bind(s.endpoint, s.keys.p256dh, s.keys.auth, String(label || '').slice(0, 100))
      .run();
    return json({ ok: true });
  }
  if (path === '/push/unsubscribe' && m === 'POST') {
    const { endpoint } = await body(req);
    await db.prepare('DELETE FROM push_subs WHERE endpoint = ?').bind(String(endpoint || '')).run();
    return json({ ok: true });
  }
  if (path === '/push/devices' && m === 'GET') {
    return json((await db.prepare('SELECT id, label, created_at FROM push_subs ORDER BY id').all()).results);
  }
  if ((mm = path.match(/^\/push\/devices\/(\d+)$/)) && m === 'DELETE') {
    await db.prepare('DELETE FROM push_subs WHERE id = ?').bind(id(mm[1])).run();
    return json({ ok: true });
  }
  if (path === '/push/test' && m === 'POST') {
    return json(
      await sendPushToAll(env, { title: 'Work Hub 테스트 알림', body: `알림이 정상적으로 도착했습니다. (${nowIso()})`, url: '/#/settings', tag: 'test' })
    );
  }

  // MCP connector info
  if (path === '/mcp' && m === 'GET') {
    return json({ url: `${url.origin}/mcp/${await ensureMcpToken(db)}` });
  }
  if (path === '/mcp/rotate' && m === 'POST') {
    const t = randomToken(24);
    await setSetting(db, 'mcp_token', t);
    return json({ url: `${url.origin}/mcp/${t}` });
  }

  return err(404, 'Not found');
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    try {
      if (url.pathname.startsWith('/api/')) return await api(req, env, url);
      const mcp = url.pathname.match(/^\/mcp\/([A-Za-z0-9_-]+)\/?$/);
      if (mcp) {
        const token = await getSetting(env.DB, 'mcp_token');
        if (!token || !safeEqual(mcp[1], token)) return new Response('Not found', { status: 404 });
        return await handleMcp(req, env);
      }
      if (url.pathname.startsWith('/mcp')) return new Response('Not found', { status: 404 });
      return serveStatic(req);
    } catch (e) {
      if (e instanceof UserError) return err(400, e.message);
      console.error(e);
      return err(500, '서버 오류가 발생했습니다.');
    }
  },
};
