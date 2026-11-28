// Single-user password auth with PBKDF2 + session cookies.
const enc = new TextEncoder();
const COOKIE = 'wh_session';
const SESSION_DAYS = 180;

function b64u(buf) {
  let s = '';
  for (const b of new Uint8Array(buf)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function fromB64u(s) {
  s = s.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(s + '==='.slice((s.length + 3) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

export function randomToken(bytes = 32) {
  return b64u(crypto.getRandomValues(new Uint8Array(bytes)));
}

export async function sha256(s) {
  return b64u(await crypto.subtle.digest('SHA-256', enc.encode(s)));
}

export function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

async function pbkdf2(password, salt, iterations) {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256);
  return b64u(bits);
}

export async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const it = 100000;
  return `pbkdf2$${it}$${b64u(salt)}$${await pbkdf2(password, salt, it)}`;
}

export async function verifyPassword(password, stored) {
  const [, it, salt, hash] = stored.split('$');
  return safeEqual(await pbkdf2(password, fromB64u(salt), Number(it)), hash);
}

export async function getSetting(db, key) {
  const r = await db.prepare('SELECT value FROM settings WHERE key = ?').bind(key).first();
  return r ? r.value : null;
}
export async function setSetting(db, key, value) {
  await db
    .prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .bind(key, value)
    .run();
}

function readCookie(req, name) {
  const c = req.headers.get('Cookie') || '';
  for (const part of c.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return v.join('=');
  }
  return null;
}

export async function createSession(db) {
  const token = randomToken();
  const exp = new Date(Date.now() + SESSION_DAYS * 86400000).toISOString();
  await db.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(new Date().toISOString()).run();
  await db.prepare('INSERT INTO sessions (token_hash, expires_at) VALUES (?, ?)').bind(await sha256(token), exp).run();
  return `${COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}`;
}

export async function destroySession(db, req) {
  const t = readCookie(req, COOKIE);
  if (t) await db.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha256(t)).run();
  return `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
}

export async function isLoggedIn(db, req) {
  const t = readCookie(req, COOKIE);
  if (!t) return false;
  const r = await db
    .prepare('SELECT expires_at FROM sessions WHERE token_hash = ?')
    .bind(await sha256(t))
    .first();
  return !!r && r.expires_at > new Date().toISOString();
}

// Simple lockout: 10 failed attempts → 15 min lock.
export async function checkLock(db) {
  const v = await getSetting(db, 'login_fail');
  if (!v) return null;
  const { count, until } = JSON.parse(v);
  if (until && Date.parse(until) > Date.now()) return until;
  return null;
}
export async function recordFail(db) {
  const v = await getSetting(db, 'login_fail');
  let { count = 0 } = v ? JSON.parse(v) : {};
  count++;
  const until = count >= 10 ? new Date(Date.now() + 15 * 60000).toISOString() : null;
  await setSetting(db, 'login_fail', JSON.stringify({ count: until ? 0 : count, until }));
}
export async function clearFails(db) {
  await db.prepare("DELETE FROM settings WHERE key = 'login_fail'").run();
}
