// Shared logic for the Pages app (API + MCP) and the cron worker.
import { buildPushPayload } from '@block65/webcrypto-web-push';

export const REMIND_OPTIONS = { at: 0, '10m': 10, '1h': 60, '1d': 1440 };
export const REMIND_LABELS = { at: '정각', '10m': '10분 전', '1h': '1시간 전', '1d': '하루 전' };
// 시간이 없는 일정은 그날 오전 9시(한국 시간)를 기준으로 알림 시각을 계산한다.
export const DEFAULT_TIME_FOR_DATE_ONLY = '09:00';
const KST_OFFSET_MIN = 9 * 60;

export class UserError extends Error {}

export function nowIso() {
  return new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
}

export function todayKst() {
  return new Date(Date.now() + KST_OFFSET_MIN * 60000).toISOString().slice(0, 10);
}

export function nowKstTime() {
  return new Date(Date.now() + KST_OFFSET_MIN * 60000).toISOString().slice(11, 16);
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

export function validDate(d) {
  if (!DATE_RE.test(d)) return false;
  const t = new Date(d + 'T00:00:00Z');
  return !isNaN(t) && t.toISOString().slice(0, 10) === d;
}

export function computeNotifyAt(date, time, remind) {
  const t = time || DEFAULT_TIME_FOR_DATE_ONLY;
  const utcMs = Date.parse(`${date}T${t}:00Z`) - KST_OFFSET_MIN * 60000;
  const ms = utcMs - (REMIND_OPTIONS[remind] ?? 0) * 60000;
  return new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

// 이미 지난 알림 시각이면 다시 울리지 않도록 notified=1 로 둔다.
function notifiedFlag(notifyAt) {
  return Date.parse(notifyAt) < Date.now() - 60000 ? 1 : 0;
}

function cleanText(v, max = 20000) {
  if (v === undefined || v === null) return '';
  return String(v).slice(0, max);
}

function normTime(v) {
  if (v === undefined || v === null || v === '') return null;
  const s = String(v).trim();
  const m = s.match(/^(\d{1,2}):(\d{2})$/);
  const fixed = m ? m[1].padStart(2, '0') + ':' + m[2] : s;
  if (!TIME_RE.test(fixed)) throw new UserError(`시간 형식이 올바르지 않습니다: "${v}" (HH:MM, 24시간제)`);
  return fixed;
}

function normDate(v) {
  const s = String(v ?? '').trim();
  if (!validDate(s)) throw new UserError(`날짜 형식이 올바르지 않습니다: "${v}" (YYYY-MM-DD)`);
  return s;
}

function normRemind(v) {
  if (v === undefined || v === null || v === '') return 'at';
  if (!(v in REMIND_OPTIONS)) throw new UserError(`알림 값이 올바르지 않습니다: "${v}" (at, 10m, 1h, 1d 중 하나)`);
  return v;
}

// ---------- projects ----------

export async function listProjects(db) {
  const { results } = await db.prepare('SELECT * FROM projects ORDER BY sort_order, id').all();
  const { results: cats } = await db.prepare('SELECT * FROM categories ORDER BY sort_order, id').all();
  for (const p of results) p.categories = cats.filter((c) => c.project_id === p.id);
  return results;
}

// ---------- 카테고리 (프로젝트 안의 세부 갈래: 예) 카페24, Shopify) ----------

export async function createCategory(db, projectId, name) {
  const p = await getProject(db, projectId);
  if (!p) throw new UserError('프로젝트를 찾을 수 없습니다.');
  name = cleanText(name, 100).trim();
  if (!name) throw new UserError('카테고리 이름이 비어 있습니다.');
  const dup = await db.prepare('SELECT id FROM categories WHERE project_id = ? AND lower(name) = lower(?)').bind(p.id, name).first();
  if (dup) throw new UserError(`이 프로젝트에 같은 이름의 카테고리가 이미 있습니다: ${name}`);
  const max = await db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS m FROM categories WHERE project_id = ?').bind(p.id).first();
  return db
    .prepare('INSERT INTO categories (project_id, name, sort_order) VALUES (?, ?, ?) RETURNING *')
    .bind(p.id, name, (max?.m ?? 0) + 1)
    .first();
}

export async function updateCategory(db, id, patch) {
  const c = await db.prepare('SELECT * FROM categories WHERE id = ?').bind(id).first();
  if (!c) throw new UserError('카테고리를 찾을 수 없습니다.');
  let name = c.name;
  if (patch.name !== undefined) {
    name = cleanText(patch.name, 100).trim();
    if (!name) throw new UserError('카테고리 이름이 비어 있습니다.');
    const dup = await db.prepare('SELECT id FROM categories WHERE project_id = ? AND lower(name) = lower(?) AND id != ?').bind(c.project_id, name, id).first();
    if (dup) throw new UserError(`같은 이름의 카테고리가 이미 있습니다: ${name}`);
  }
  const order = patch.sort_order !== undefined ? Number(patch.sort_order) || 0 : c.sort_order;
  return db.prepare('UPDATE categories SET name = ?, sort_order = ? WHERE id = ? RETURNING *').bind(name, order, id).first();
}

// 카테고리를 지워도 일정은 지우지 않는다(카테고리만 비운다).
export async function deleteCategory(db, id) {
  await db.batch([
    db.prepare('UPDATE schedules SET category_id = NULL WHERE category_id = ?').bind(id),
    db.prepare('DELETE FROM categories WHERE id = ?').bind(id),
  ]);
}

async function checkCategory(db, projectId, categoryId) {
  if (categoryId === undefined || categoryId === null || categoryId === '') return null;
  const c = await db.prepare('SELECT id FROM categories WHERE id = ? AND project_id = ?').bind(Number(categoryId), projectId).first();
  if (!c) throw new UserError('그 카테고리는 이 프로젝트에 없습니다.');
  return c.id;
}

export async function getProject(db, id) {
  return db.prepare('SELECT * FROM projects WHERE id = ?').bind(id).first();
}

export async function createProject(db, name) {
  name = cleanText(name, 200).trim();
  if (!name) throw new UserError('프로젝트 이름이 비어 있습니다.');
  const exists = await db.prepare('SELECT id FROM projects WHERE lower(name) = lower(?)').bind(name).first();
  if (exists) throw new UserError(`같은 이름의 프로젝트가 이미 있습니다: ${name}`);
  const max = await db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS m FROM projects').first();
  const row = await db
    .prepare('INSERT INTO projects (name, sort_order) VALUES (?, ?) RETURNING *')
    .bind(name, (max?.m ?? 0) + 1)
    .first();
  return row;
}

const HANDOFF_FIELDS = ['current_status', 'next_steps', 'decisions', 'current_chat_link'];

export async function updateProject(db, id, patch, by) {
  const p = await getProject(db, id);
  if (!p) throw new UserError('프로젝트를 찾을 수 없습니다.');
  const sets = [];
  const vals = [];
  if (patch.name !== undefined) {
    const name = cleanText(patch.name, 200).trim();
    if (!name) throw new UserError('프로젝트 이름이 비어 있습니다.');
    const dup = await db.prepare('SELECT id FROM projects WHERE lower(name) = lower(?) AND id != ?').bind(name, id).first();
    if (dup) throw new UserError(`같은 이름의 프로젝트가 이미 있습니다: ${name}`);
    sets.push('name = ?');
    vals.push(name);
  }
  if (patch.color !== undefined) {
    const c = String(patch.color || '').trim();
    if (c && !/^#[0-9a-fA-F]{6}$/.test(c)) throw new UserError('색 값이 올바르지 않습니다 (#RRGGBB).');
    sets.push('color = ?');
    vals.push(c || null);
  }
  let handoffChanged = false;
  for (const f of HANDOFF_FIELDS) {
    if (patch[f] !== undefined) {
      sets.push(`${f} = ?`);
      vals.push(cleanText(patch[f]));
      handoffChanged = true;
    }
  }
  if (handoffChanged) {
    sets.push('handoff_updated_at = ?', 'handoff_updated_by = ?');
    vals.push(nowIso(), by);
  }
  if (!sets.length) return p;
  return db
    .prepare(`UPDATE projects SET ${sets.join(', ')} WHERE id = ? RETURNING *`)
    .bind(...vals, id)
    .first();
}

// ---------- schedules ----------

export async function getSchedule(db, id, { includeDeleted = false } = {}) {
  const s = await db
    .prepare(`SELECT s.*, p.name AS project_name, c.name AS category_name FROM schedules s JOIN projects p ON p.id = s.project_id LEFT JOIN categories c ON c.id = s.category_id WHERE s.id = ?${includeDeleted ? '' : ' AND s.deleted_at IS NULL'}`)
    .bind(id)
    .first();
  if (s) await attachItems(db, [s]);
  return s;
}

// ---------- schedule items (세부 일정: 체크리스트 + 선택 시간) ----------

async function attachItems(db, schedules) {
  const byId = new Map(schedules.map((s) => [s.id, s]));
  for (const s of schedules) s.items = [];
  const ids = [...byId.keys()];
  for (let i = 0; i < ids.length; i += 90) {
    const chunk = ids.slice(i, i + 90);
    const { results } = await db
      .prepare(`SELECT * FROM schedule_items WHERE schedule_id IN (${chunk.map(() => '?').join(',')}) ORDER BY sort_order, id`)
      .bind(...chunk)
      .all();
    for (const it of results) byId.get(it.schedule_id)?.items.push(it);
  }
  for (const s of schedules) s.progress_effective = effectiveProgress(s);
  await attachNotes(db, schedules);
  return schedules;
}

export function effectiveProgress(s) {
  if (s.status === 'done') return 100;
  const n = (s.items || []).length;
  if (n) return Math.round((s.items.filter((i) => i.done).length / n) * 100);
  return s.progress || 0;
}

async function attachNotes(db, schedules) {
  const byId = new Map(schedules.map((s) => [s.id, s]));
  for (const s of schedules) s.notes = [];
  const ids = [...byId.keys()];
  for (let i = 0; i < ids.length; i += 90) {
    const chunk = ids.slice(i, i + 90);
    const { results } = await db
      .prepare(`SELECT * FROM schedule_notes WHERE schedule_id IN (${chunk.map(() => '?').join(',')}) ORDER BY created_at DESC, id DESC`)
      .bind(...chunk)
      .all();
    for (const n of results) byId.get(n.schedule_id)?.notes.push(n);
  }
}

// ---------- 진행 메모 / 이어서 하기 ----------

export async function addNote(db, scheduleId, { kind = 'note', body = '', progress = null, from_date = null, to_date = null }, by) {
  const s = await db.prepare('SELECT id FROM schedules WHERE id = ? AND deleted_at IS NULL').bind(scheduleId).first();
  if (!s) throw new UserError(`일정을 찾을 수 없습니다: id ${scheduleId}`);
  body = cleanText(body).trim();
  if (kind === 'note' && !body) throw new UserError('메모가 비어 있습니다.');
  return db
    .prepare('INSERT INTO schedule_notes (schedule_id, kind, body, progress, from_date, to_date, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING *')
    .bind(scheduleId, kind, body, progress, from_date, to_date, by, nowIso())
    .first();
}

export async function carryOver(db, id, { to_date, progress, note }, by) {
  const s = await getSchedule(db, id);
  if (!s) throw new UserError(`일정을 찾을 수 없습니다: id ${id}`);
  if (s.status === 'done') throw new UserError('완료한 일정은 이어서 할 수 없습니다. 먼저 상태를 바꾸세요.');
  const to = normDate(to_date);
  // 기간이 있는 일정은 끝날짜를 미루고, 하루짜리는 날짜를 옮긴다.
  const ranged = !!s.end_date;
  const from = ranged ? s.end_date : s.date;
  if (to === from) throw new UserError('지금과 같은 날짜입니다. 다른 날짜를 고르세요.');
  if (ranged && to < s.date) throw new UserError(`새 끝날짜(${to})가 시작일(${s.date})보다 앞입니다.`);
  const patch = ranged ? { end_date: to } : { date: to };
  patch.status = s.status === 'todo' ? 'doing' : s.status;
  if (progress !== undefined && progress !== null && progress !== '') patch.progress = progress;
  const u = await updateSchedule(db, id, patch, by);
  await addNote(db, id, { kind: 'carry', body: note ?? '', progress: u.progress_effective, from_date: from, to_date: to }, by);
  return getSchedule(db, id);
}

export async function getItem(db, id) {
  return db.prepare('SELECT * FROM schedule_items WHERE id = ?').bind(id).first();
}

export async function addItems(db, scheduleId, items) {
  const s = await db.prepare('SELECT id FROM schedules WHERE id = ? AND deleted_at IS NULL').bind(scheduleId).first();
  if (!s) throw new UserError(`일정을 찾을 수 없습니다: id ${scheduleId}`);
  if (!Array.isArray(items) || !items.length) throw new UserError('세부 일정이 비어 있습니다.');
  const max = await db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS m FROM schedule_items WHERE schedule_id = ?').bind(scheduleId).first();
  let order = max?.m ?? 0;
  // 모두 먼저 검사해서, 하나라도 틀리면 아무것도 저장하지 않는다.
  const clean = items.map((it) => {
    const title = cleanText(it?.title, 500).trim();
    if (!title) throw new UserError('세부 일정 제목이 비어 있습니다.');
    return { title, time: normTime(it?.time), done: it?.done ? 1 : 0 };
  });
  const out = [];
  for (const it of clean) {
    out.push(
      await db
        .prepare('INSERT INTO schedule_items (schedule_id, title, time, done, sort_order) VALUES (?, ?, ?, ?, ?) RETURNING *')
        .bind(scheduleId, it.title, it.time, it.done, ++order)
        .first()
    );
  }
  return out;
}

export async function updateItem(db, id, patch) {
  const it = await getItem(db, id);
  const parent = it && (await db.prepare('SELECT id FROM schedules WHERE id = ? AND deleted_at IS NULL').bind(it.schedule_id).first());
  if (!it || !parent) throw new UserError(`세부 일정을 찾을 수 없습니다: id ${id}`);
  const next = { ...it };
  if (patch.title !== undefined) {
    next.title = cleanText(patch.title, 500).trim();
    if (!next.title) throw new UserError('세부 일정 제목이 비어 있습니다.');
  }
  if (patch.time !== undefined) next.time = normTime(patch.time);
  if (patch.done !== undefined) next.done = patch.done ? 1 : 0;
  if (patch.sort_order !== undefined) next.sort_order = Number(patch.sort_order) || 0;
  const row = await db
    .prepare('UPDATE schedule_items SET title = ?, time = ?, done = ?, sort_order = ? WHERE id = ? RETURNING *')
    .bind(next.title, next.time, next.done, next.sort_order, id)
    .first();
  if (next.done) await db.prepare("UPDATE schedules SET status = 'doing' WHERE id = ? AND status = 'todo'").bind(it.schedule_id).run();
  return row;
}

export const STATUS = { todo: '할 일', doing: '진행 중', done: '완료' };

function normStatus(v) {
  if (v === undefined || v === null || v === '') return undefined;
  if (!(v in STATUS)) throw new UserError(`상태 값이 올바르지 않습니다: "${v}" (todo, doing, done 중 하나)`);
  return v;
}

function normProgress(v) {
  if (v === undefined || v === null || v === '') return undefined;
  const n = Math.round(Number(v));
  if (!Number.isFinite(n) || n < 0 || n > 100) throw new UserError(`진척율은 0~100 사이 숫자여야 합니다: "${v}"`);
  return n;
}

function daysBetween(a, b) {
  return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);
}
function shiftDate(d, n) {
  const t = new Date(d + 'T00:00:00Z');
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
}
// 끝날짜: 비우면 하루짜리(NULL), 시작일과 같아도 NULL, 시작일보다 앞이면 오류
function normEndDate(v, start) {
  if (v === undefined) return undefined;
  if (v === null || String(v).trim() === '') return null;
  const e = normDate(v);
  if (e < start) throw new UserError(`끝날짜(${e})가 시작일(${start})보다 앞입니다.`);
  return e === start ? null : e;
}

export async function createSchedule(db, input, by) {
  const project = await getProject(db, input.project_id);
  if (!project) throw new UserError('프로젝트를 찾을 수 없습니다.');
  const title = cleanText(input.title, 500).trim();
  if (!title) throw new UserError('일정 제목이 비어 있습니다.');
  const date = normDate(input.date);
  const endDate = normEndDate(input.end_date, date) ?? null;
  const time = normTime(input.time);
  const remind = normRemind(input.remind);
  let status = normStatus(input.status) ?? (input.done ? 'done' : 'todo');
  const progress = normProgress(input.progress) ?? 0;
  if (status === 'todo' && progress > 0) status = 'doing';
  const done = status === 'done' ? 1 : 0;
  const notifyAt = computeNotifyAt(date, time, remind);
  const ts = nowIso();
  const row = await db
    .prepare(
      `INSERT INTO schedules (project_id, title, date, time, content, done, done_note, done_at, remind, notify_at, notified, created_by, created_at, updated_at, status, progress, category_id, end_date)
       VALUES (?, ?, ?, ?, ?, ?, '', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`
    )
    .bind(
      project.id, title, date, time, cleanText(input.content), done,
      done ? ts : null, remind, notifyAt, notifiedFlag(notifyAt), by, ts, ts, status, progress,
      await checkCategory(db, project.id, input.category_id), endDate
    )
    .first();
  const memo = cleanText(input.done_note ?? input.note).trim();
  if (memo) await addNote(db, row.id, { kind: done ? 'done' : 'note', body: memo }, by);
  return getSchedule(db, row.id);
}

export async function updateSchedule(db, id, patch, by = 'web') {
  const s = await getSchedule(db, id);
  if (!s) throw new UserError(`일정을 찾을 수 없습니다: id ${id}`);
  const next = { ...s };
  if (patch.project_id !== undefined) {
    const p = await getProject(db, patch.project_id);
    if (!p) throw new UserError('프로젝트를 찾을 수 없습니다.');
    next.project_id = p.id;
  }
  if (patch.title !== undefined) {
    next.title = cleanText(patch.title, 500).trim();
    if (!next.title) throw new UserError('일정 제목이 비어 있습니다.');
  }
  if (patch.category_id !== undefined) next.category_id = await checkCategory(db, next.project_id, patch.category_id);
  else if (next.project_id !== s.project_id && next.category_id) {
    const ok = await db.prepare('SELECT id FROM categories WHERE id = ? AND project_id = ?').bind(next.category_id, next.project_id).first();
    if (!ok) next.category_id = null;
  }
  if (patch.date !== undefined) {
    next.date = normDate(patch.date);
    // 시작일만 옮기면 기간 길이는 그대로 두고 끝날짜도 함께 옮긴다.
    if (patch.end_date === undefined && s.end_date) next.end_date = shiftDate(s.end_date, daysBetween(s.date, next.date));
  }
  if (patch.end_date !== undefined) next.end_date = normEndDate(patch.end_date, next.date);
  if (patch.time !== undefined) next.time = normTime(patch.time);
  if (patch.remind !== undefined) next.remind = normRemind(patch.remind);
  if (patch.content !== undefined) next.content = cleanText(patch.content);
  const prog = normProgress(patch.progress);
  if (prog !== undefined) next.progress = prog;
  let st = normStatus(patch.status);
  if (st === undefined && patch.done !== undefined) {
    st = patch.done ? 'done' : s.status === 'done' ? (next.progress > 0 ? 'doing' : 'todo') : s.status;
  }
  if (st !== undefined) next.status = st;
  if (next.status === 'todo' && prog !== undefined && prog > 0) next.status = 'doing';
  const d = next.status === 'done' ? 1 : 0;
  if (d !== s.done) next.done_at = d ? nowIso() : null;
  next.done = d;
  const timingChanged = next.date !== s.date || next.time !== s.time || next.remind !== s.remind;
  if (timingChanged) {
    next.notify_at = computeNotifyAt(next.date, next.time, next.remind);
    next.notified = notifiedFlag(next.notify_at);
  }
  await db
    .prepare(
      `UPDATE schedules SET project_id=?, title=?, date=?, time=?, content=?, done=?, done_at=?, remind=?, notify_at=?, notified=?, updated_at=?, status=?, progress=?, category_id=?, end_date=? WHERE id=?`
    )
    .bind(
      next.project_id, next.title, next.date, next.time, next.content, next.done,
      next.done_at, next.remind, next.notify_at, next.notified, nowIso(), next.status, next.progress, next.category_id ?? null, next.end_date ?? null, id
    )
    .run();
  const memo = cleanText(patch.done_note ?? patch.note).trim();
  if (memo) await addNote(db, id, { kind: d && !s.done ? 'done' : 'note', body: memo }, by);
  return getSchedule(db, id);
}

// 기간이 있는 일정은 시작일~끝날짜가 조회 기간과 겹치면 나온다.
export async function listSchedules(db, { from, to, project_id, include_done = true, end_before } = {}) {
  const where = ['s.deleted_at IS NULL'];
  const vals = [];
  if (from) { where.push('COALESCE(s.end_date, s.date) >= ?'); vals.push(normDate(from)); }
  if (to) { where.push('s.date <= ?'); vals.push(normDate(to)); }
  if (end_before) { where.push('COALESCE(s.end_date, s.date) < ?'); vals.push(normDate(end_before)); }
  if (project_id) { where.push('s.project_id = ?'); vals.push(project_id); }
  if (!include_done) where.push('s.done = 0');
  const sql = `SELECT s.*, p.name AS project_name, c.name AS category_name FROM schedules s JOIN projects p ON p.id = s.project_id LEFT JOIN categories c ON c.id = s.category_id
    WHERE ${where.join(' AND ')}
    ORDER BY s.date, (s.time IS NULL), s.time, s.id LIMIT 2000`;
  const { results } = await db.prepare(sql).bind(...vals).all();
  return attachItems(db, results);
}

// ---------- 휴지통 (지운 일정 되살리기) ----------

export async function trashSchedule(db, id) {
  const r = await db.prepare('UPDATE schedules SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL').bind(nowIso(), id).run();
  if (!r.meta.changes) throw new UserError(`일정을 찾을 수 없습니다: id ${id}`);
}

export async function restoreSchedule(db, id) {
  const r = await db.prepare('UPDATE schedules SET deleted_at = NULL WHERE id = ? AND deleted_at IS NOT NULL').bind(id).run();
  if (!r.meta.changes) throw new UserError('휴지통에서 그 일정을 찾을 수 없습니다.');
  return getSchedule(db, id);
}

export async function listTrash(db) {
  const { results } = await db
    .prepare(`SELECT s.*, p.name AS project_name, c.name AS category_name FROM schedules s JOIN projects p ON p.id = s.project_id LEFT JOIN categories c ON c.id = s.category_id
              WHERE s.deleted_at IS NOT NULL ORDER BY s.deleted_at DESC LIMIT 500`)
    .all();
  return attachItems(db, results);
}

// ---------- push ----------

export async function sendPushToAll(env, message) {
  const { results: subs } = await env.DB.prepare('SELECT * FROM push_subs').all();
  const vapid = {
    subject: env.SITE_URL,
    publicKey: env.VAPID_PUBLIC_KEY,
    privateKey: env.VAPID_PRIVATE_KEY,
  };
  let sent = 0;
  const errors = [];
  for (const sub of subs) {
    try {
      const payload = await buildPushPayload(
        { data: JSON.stringify(message), options: { ttl: 3600, urgency: 'high' } },
        { endpoint: sub.endpoint, expirationTime: null, keys: { p256dh: sub.p256dh, auth: sub.auth } },
        vapid
      );
      const res = await fetch(sub.endpoint, payload);
      if (res.status === 404 || res.status === 410) {
        await env.DB.prepare('DELETE FROM push_subs WHERE id = ?').bind(sub.id).run();
      } else if (!res.ok) {
        errors.push(`${res.status} ${(await res.text()).slice(0, 200)}`);
      } else {
        sent++;
      }
    } catch (e) {
      errors.push(String(e?.message || e));
    }
  }
  return { sent, total: subs.length, errors };
}

export function scheduleNotification(s) {
  const when = s.time ? `${s.date} ${s.time}` : `${s.date} (시간 미정)`;
  const prefix = s.remind === 'at' ? '' : `[${REMIND_LABELS[s.remind]}] `;
  return {
    title: `${prefix}${s.project_name} · ${s.title}`,
    body: [when, s.content].filter(Boolean).join('\n').slice(0, 300),
    url: `/#/project/${s.project_id}`,
    tag: `schedule-${s.id}`,
  };
}

export async function runDueNotifications(env) {
  const now = nowIso();
  const { results } = await env.DB.prepare(
    `SELECT s.*, p.name AS project_name, c.name AS category_name FROM schedules s JOIN projects p ON p.id = s.project_id LEFT JOIN categories c ON c.id = s.category_id
     WHERE s.notified = 0 AND s.done = 0 AND s.deleted_at IS NULL AND s.notify_at <= ? ORDER BY s.notify_at LIMIT 50`
  )
    .bind(now)
    .all();
  const out = [];
  for (const s of results) {
    // 먼저 표시해서 중복 발송을 막는다.
    const upd = await env.DB.prepare('UPDATE schedules SET notified = 1 WHERE id = ? AND notified = 0').bind(s.id).run();
    if (!upd.meta.changes) continue;
    out.push({ id: s.id, ...(await sendPushToAll(env, scheduleNotification(s))) });
  }
  return out;
}
