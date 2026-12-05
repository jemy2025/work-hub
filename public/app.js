// Work Hub front-end (vanilla JS, hash routing).
const $app = document.getElementById('app');
// 창(메인 / 항상 위 작은 창)마다 모달·알림 자리가 따로 있다. 마지막으로 누른 창의 것을 쓴다.
const MAIN_UI = { modal: document.getElementById('modal-root'), toast: document.getElementById('toast') };
let $modal = MAIN_UI.modal;
let $toast = MAIN_UI.toast;
function useUi(u) { $modal = u.modal; $toast = u.toast; }
document.addEventListener('pointerdown', () => useUi(MAIN_UI), true);
document.addEventListener('keydown', () => useUi(MAIN_UI), true);

const REMIND = [
  ['at', '정각'],
  ['10m', '10분 전'],
  ['1h', '1시간 전'],
  ['1d', '하루 전'],
];
const REMIND_LABEL = Object.fromEntries(REMIND);
const DOW = ['일', '월', '화', '수', '목', '금', '토'];
// 검은 화면에서 잘 보이는 짙은 색 (프로젝트 바탕색 기본값 · 고를 수 있는 색)
const PCOLORS = ['#2b3a67', '#2d4a3e', '#4a3b2a', '#4a2f4f', '#24494f', '#474a2c'];
const COLOR_CHOICES = [
  ['#2b3a67', '남색'], ['#2d4a3e', '짙은 초록'], ['#4a3b2a', '고동색'], ['#4a2f4f', '자주'], ['#24494f', '청록'],
  ['#474a2c', '올리브'], ['#3a414d', '슬레이트'], ['#4d2b33', '와인'], ['#3f3f3f', '회색'],
];
// 프로젝트 색: 사용자가 고른 색, 없으면 순서대로 기본색
function projectColor(p, all) {
  if (p?.color) return p.color;
  const list = all || state.projects || [];
  const i = Math.max(0, list.findIndex((x) => x.id === p?.id));
  return PCOLORS[i % PCOLORS.length];
}
const BY_LABEL = { web: '직접', claude: 'Claude' };

// ---------- utils ----------
const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function todayKst() {
  return new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);
}
function addDays(date, n) {
  const d = new Date(date + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
function dow(date) {
  return new Date(date + 'T00:00:00Z').getUTCDay();
}
function mondayOf(date) {
  const w = dow(date);
  return addDays(date, w === 0 ? -6 : 1 - w);
}
function fmtMD(date) {
  const [, m, d] = date.split('-');
  return `${Number(m)}/${Number(d)}`;
}
function fmtDateLong(date) {
  return `${fmtMD(date)} (${DOW[dow(date)]})`;
}
function fmtStamp(iso) {
  if (!iso) return '';
  const k = new Date(Date.parse(iso) + 9 * 3600000).toISOString();
  return `${k.slice(0, 10)} ${k.slice(11, 16)}`;
}
function safeUrl(u) {
  const s = String(u || '').trim();
  if (!s) return '';
  if (/^https?:\/\//i.test(s)) return s;
  if (/^[\w.-]+\.[a-z]{2,}(\/|$)/i.test(s)) return 'https://' + s;
  return '';
}
function linkHtml(u, text) {
  const href = safeUrl(u);
  return href
    ? `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer">${esc(text ?? u)}</a>`
    : esc(text ?? u);
}
function toast(msg, action) {
  $toast.textContent = msg;
  $toast.classList.toggle('has-action', !!action);
  if (action) {
    const b = document.createElement('button');
    b.className = 'toast-btn';
    b.textContent = action.label;
    b.onclick = async () => {
      $toast.classList.remove('show');
      await action.onClick();
    };
    $toast.appendChild(b);
  }
  $toast.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => $toast.classList.remove('show'), action ? 8000 : 2400);
}

async function trashWithUndo(s, after) {
  await run(() => api('DELETE', `/schedules/${s.id}`));
  after?.();
  toast(`"${s.title}" 일정을 휴지통으로 옮겼습니다.`, {
    label: '되살리기',
    onClick: async () => {
      await run(() => api('POST', `/schedules/${s.id}/restore`));
      toast('되살렸습니다.');
      after?.();
    },
  });
}
async function copy(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast('복사했습니다.');
  } catch {
    prompt('복사하세요:', text);
  }
}

async function api(method, path, data) {
  const res = await fetch('/api' + path, {
    method,
    headers: data !== undefined ? { 'Content-Type': 'application/json' } : {},
    body: data !== undefined ? JSON.stringify(data) : undefined,
    credentials: 'same-origin',
  });
  let out = null;
  try { out = await res.json(); } catch {}
  if (res.status === 401 && !path.startsWith('/auth/')) {
    boot();
    throw new Error('로그인이 필요합니다.');
  }
  if (!res.ok) throw new Error(out?.error || `오류 (${res.status})`);
  return out;
}

async function run(fn) {
  try {
    return await fn();
  } catch (e) {
    toast(e.message || String(e));
    throw e;
  }
}

// 기간 일정: 끝날짜(없으면 시작일)와 날짜 표시
const endOf = (s) => s.end_date || s.date;
function dateLabel(s) {
  return s.end_date ? `${fmtDateLong(s.date)} ~ ${fmtDateLong(s.end_date)}` : fmtDateLong(s.date);
}
function rangeTag(s, d) {
  if (!s.end_date) return '';
  const total = Math.round((Date.parse(s.end_date) - Date.parse(s.date)) / 86400000) + 1;
  const nth = d ? Math.round((Date.parse(d) - Date.parse(s.date)) / 86400000) + 1 : null;
  return `<span class="tag range" title="${esc(dateLabel(s))}">${fmtMD(s.date)}~${fmtMD(s.end_date)}${nth ? ` · ${nth}/${total}일` : ''}</span>`;
}

const STATUS_LABEL = { todo: '할 일', doing: '진행 중', done: '완료' };
const NOTE_KIND = { note: '메모', carry: '이어서 하기', done: '완료 메모', import: '이전 완료 내용' };

function noteHtml(n) {
  const head = n.kind === 'carry'
    ? `${fmtMD(n.from_date)} → ${fmtMD(n.to_date)}로 이어감${n.progress != null ? ` · ${n.progress}%` : ''}`
    : NOTE_KIND[n.kind] || '메모';
  return `<li class="note k-${n.kind}"><div class="note-head"><span class="note-kind">${esc(head)}</span>
    <span class="meta">${fmtStamp(n.created_at)} · ${BY_LABEL[n.created_by] || esc(n.created_by)}</span></div>
    ${n.body ? `<div class="note-body">${esc(n.body)}</div>` : ''}</li>`;
}

function progressBar(s) {
  const p = s.progress_effective ?? 0;
  if (s.status === 'done' || (s.status === 'todo' && !p)) return '';
  return `<div class="pbar" title="진척율 ${p}%"><span style="width:${p}%"></span></div>`;
}

function itemProgress(s) {
  const n = (s.items || []).length;
  if (!n) return '';
  const d = s.items.filter((i) => i.done).length;
  return `<span class="prog ${d === n ? 'full' : ''}" title="세부 일정 ${d}/${n} 완료">${d}/${n}</span>`;
}

// ---------- modal ----------
function openModal(html, onMount) {
  $modal.innerHTML = `<div class="modal-back"><div class="modal" role="dialog" aria-modal="true">${html}</div></div>`;
  const back = $modal.firstElementChild;
  back.addEventListener('mousedown', (e) => { if (e.target === back) closeModal(); });
  const first = back.querySelector('input:not([type=checkbox]), textarea, select');
  onMount?.(back.querySelector('.modal'));
  setTimeout(() => first?.focus(), 30);
}
function closeModal() {
  $modal.innerHTML = '';
}
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && $modal.innerHTML) closeModal();
});

function confirmModal(message, okLabel = '삭제') {
  return new Promise((resolve) => {
    openModal(
      `<h3>확인</h3><p style="white-space:pre-wrap">${esc(message)}</p>
       <div class="foot"><span class="spacer"></span>
       <button class="btn" data-a="no">취소</button><button class="btn primary" data-a="yes">${esc(okLabel)}</button></div>`,
      (m) => {
        m.querySelector('[data-a=no]').onclick = () => { closeModal(); resolve(false); };
        m.querySelector('[data-a=yes]').onclick = () => { closeModal(); resolve(true); };
      }
    );
  });
}

// ---------- state ----------
const state = {
  projects: [],
  gridStart: mondayOf(todayKst()),
  gridDays: 14,
};

async function loadProjects() {
  state.projects = await api('GET', '/projects');
  return state.projects;
}

// ---------- auth screens ----------
async function boot() {
  closeModal();
  let st;
  try {
    st = await api('GET', '/auth/state');
  } catch (e) {
    $app.innerHTML = `<div class="boot">서버에 연결할 수 없습니다. 잠시 후 새로고침하세요.<br><span class="small">${esc(e.message)}</span></div>`;
    return;
  }
  if (st.setup_needed) return renderSetup();
  if (!st.logged_in) return renderLogin();
  await loadProjects();
  if (!window.__routed) {
    window.addEventListener('hashchange', route);
    window.__routed = true;
  }
  route();
}

function renderSetup() {
  $app.innerHTML = `
    <div class="auth">
      <h1>Work Hub 처음 설정</h1>
      <p>전달받은 설정 코드를 입력하고, 앞으로 쓸 비밀번호를 정하세요.</p>
      <form id="f">
        <label class="field"><span>설정 코드</span><input type="text" name="code" autocomplete="off" required></label>
        <label class="field"><span>새 비밀번호 (8자 이상)</span><input type="password" name="password" autocomplete="new-password" minlength="8" required></label>
        <label class="field"><span>비밀번호 확인</span><input type="password" name="password2" autocomplete="new-password" minlength="8" required></label>
        <div class="err" id="err"></div>
        <button class="btn primary" style="width:100%">설정 완료</button>
      </form>
    </div>`;
  $app.querySelector('#f').onsubmit = async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    const $err = $app.querySelector('#err');
    if (f.get('password') !== f.get('password2')) return ($err.textContent = '비밀번호 확인이 일치하지 않습니다.');
    try {
      await api('POST', '/auth/setup', { code: f.get('code'), password: f.get('password') });
      location.hash = '#/';
      boot();
    } catch (er) {
      $err.textContent = er.message;
    }
  };
}

function renderLogin() {
  $app.innerHTML = `
    <div class="auth">
      <h1>Work Hub</h1>
      <p>비밀번호를 입력하세요.</p>
      <form id="f">
        <input type="text" name="username" value="owner" autocomplete="username" hidden>
        <label class="field"><span>비밀번호</span><input type="password" name="password" autocomplete="current-password" required autofocus></label>
        <div class="err" id="err"></div>
        <button class="btn primary" style="width:100%">로그인</button>
      </form>
    </div>`;
  $app.querySelector('#f').onsubmit = async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    try {
      await api('POST', '/auth/login', { password: f.get('password') });
      boot();
    } catch (er) {
      $app.querySelector('#err').textContent = er.message;
    }
  };
}

// ---------- layout ----------
function shell(active, inner, wide = false) {
  const nav = [
    ['grid', '#/', '일정표'],
    ['mini', '#/mini', '미니'],
    ['accounts', '#/accounts', '계정'],
    ['trash', '#/trash', '휴지통'],
    ['settings', '#/settings', '설정'],
  ];
  $app.innerHTML = `
    <header class="topbar">
      <a class="brand" href="#/"><span class="logo"></span>Work Hub</a>
      <nav class="nav">${nav
        .map(([k, h, l]) => `<a href="${h}" data-nav="${k}" class="${active === k ? 'active' : ''}">${l}</a>`)
        .join('')}</nav>
    </header>
    <main class="${wide ? 'wide' : ''}">${inner}</main>`;
  $app.querySelector('[data-nav=grid]')?.addEventListener('click', () => (state.forceGrid = true));
  $app.querySelector('[data-nav=mini]')?.addEventListener('click', () => (state.forceGrid = false));
  return $app.querySelector('main');
}

function route() {
  closeModal();
  const h = location.hash.replace(/^#/, '') || '/';
  let m;
  if ((m = h.match(/^\/project\/(\d+)/))) return run(() => renderProject(Number(m[1])));
  if (h.startsWith('/accounts')) return run(renderAccounts);
  if (h.startsWith('/trash')) return run(renderTrash);
  if (h.startsWith('/mini')) return run(renderMini);
  if (h === '/' && window.innerWidth < 560 && !state.forceGrid) return run(renderMini);
  if (h.startsWith('/settings')) return run(renderSettings);
  return run(renderGrid);
}

// ---------- schedule modal ----------
function scheduleModal({ schedule, projectId, categoryId, date, onSaved }) {
  const s = schedule || {};
  const isNew = !s.id;
  const projects = state.projects;
  if (!projects.length) {
    toast('먼저 프로젝트를 만드세요.');
    return;
  }
  const pid = s.project_id ?? projectId ?? projects[0].id;
  openModal(
    `<h3>${isNew ? '일정 등록' : '일정 수정'}</h3>
    <form id="sf">
      <label class="field"><span>프로젝트</span>
        <select name="project_id">${projects
          .map((p) => `<option value="${p.id}" ${p.id === pid ? 'selected' : ''}>${esc(p.name)}</option>`)
          .join('')}</select></label>
      <label class="field" id="catField"><span>카테고리</span><select name="category_id"></select></label>
      <label class="field"><span>제목</span><input type="text" name="title" value="${esc(s.title)}" required maxlength="500"></label>
      <div class="row wrap-sm">
        <label class="field"><span>시작일</span><input type="date" name="date" value="${esc(s.date || date || todayKst())}" required></label>
        <label class="field"><span>끝날짜 (선택)</span><input type="date" name="end_date" value="${esc(s.end_date || '')}" min="${esc(s.date || date || todayKst())}"></label>
        <label class="field"><span>시간 (선택)</span><input type="time" name="time" value="${esc(s.time || '')}"></label>
      </div>
      <p class="meta" style="margin:-6px 0 10px">끝날짜를 넣으면 시작일부터 끝날짜까지 날마다 일정표에 보입니다. 비워 두면 하루짜리입니다.</p>
      <label class="field"><span>알림</span>
        <select name="remind">${REMIND.map(
          ([v, l]) => `<option value="${v}" ${(s.remind || 'at') === v ? 'selected' : ''}>${l}</option>`
        ).join('')}</select>
        <span class="meta" style="margin-top:4px">시간을 비워 두면 그날 오전 9시를 기준으로 알립니다.</span></label>
      <label class="field"><span>내용</span><textarea name="content" rows="3">${esc(s.content)}</textarea></label>
      <div class="field"><span class="flabel">세부 일정</span>
        <div id="items"></div>
        <button type="button" class="btn small" id="additem">+ 세부 일정 추가</button></div>
      <div class="field"><span class="flabel">상태</span>
        <div class="seg">${Object.entries(STATUS_LABEL).map(([v, l]) => `<label><input type="radio" name="status" value="${v}" ${(s.status || 'todo') === v ? 'checked' : ''}><span>${l}</span></label>`).join('')}</div></div>
      <div class="field"><span class="flabel">진척율 <b id="pv"></b></span>
        <input type="range" name="progress" min="0" max="100" step="5" value="${s.progress || 0}" class="prange">
        <span class="meta" id="pauto" hidden>세부 일정이 있어서 체크한 비율로 자동 계산됩니다.</span></div>
      <label class="field" id="donememo" hidden><span>완료 메모 (선택)</span><textarea name="done_note" rows="2" placeholder="무엇을 했고 결과가 어떤지"></textarea></label>
      ${!isNew ? `<div class="field"><span class="flabel">진행 기록</span>
        <div class="note-add"><textarea id="newnote" rows="2" placeholder="진행 메모를 남기세요. 적은 시각이 자동으로 붙습니다."></textarea>
        <button type="button" class="btn small" id="addnote">메모 남기기</button></div>
        <ul class="notes" id="notes">${(s.notes || []).map(noteHtml).join('') || '<li class="empty">아직 기록이 없습니다.</li>'}</ul></div>
      <div class="carry" id="carry" hidden>
        <div class="row"><label class="field"><span>${s.end_date ? '끝날짜를 이 날짜로 미루기' : '이어서 할 날짜'}</span><input type="date" id="carryDate"></label>
        <label class="field"><span>지금까지 진척율</span><input type="text" id="carryProg" disabled></label></div>
        <label class="field"><span>어디까지 했고 무엇이 남았는지 (선택)</span><textarea id="carryNote" rows="2"></textarea></label>
        <div class="foot"><span class="spacer"></span><button type="button" class="btn" id="carryCancel">취소</button><button type="button" class="btn primary" id="carryGo">이 날짜로 넘기기</button></div>
      </div>` : ''}
      ${!isNew ? `<div class="meta" style="margin-bottom:8px">등록: ${BY_LABEL[s.created_by] || esc(s.created_by)} · ${fmtStamp(s.created_at)}${s.done_at ? ` · 완료: ${fmtStamp(s.done_at)}` : ''}</div>` : ''}
      <div class="foot">
        ${!isNew ? '<button type="button" class="btn danger" id="del">삭제</button>' : ''}
        ${!isNew && s.status !== 'done' ? '<button type="button" class="btn" id="carryOpen">이어서 하기 →</button>' : ''}
        <span class="spacer"></span>
        <button type="button" class="btn" id="cancel">취소</button>
        <button class="btn primary">저장</button>
      </div>
    </form>`,
    (m) => {
      const $pSel = m.querySelector('select[name=project_id]');
      const $cSel = m.querySelector('select[name=category_id]');
      const fillCats = (keep) => {
        const proj = state.projects.find((p) => p.id === Number($pSel.value));
        const cats = proj?.categories || [];
        m.querySelector('#catField').hidden = !cats.length;
        $cSel.innerHTML = `<option value="">(카테고리 없음)</option>` + cats.map((c) => `<option value="${c.id}" ${c.id === keep ? 'selected' : ''}>${esc(c.name)}</option>`).join('');
      };
      fillCats(s.category_id ?? categoryId ?? null);
      $pSel.addEventListener('change', () => fillCats(null));
      const $start = m.querySelector('input[name=date]');
      const $end = m.querySelector('input[name=end_date]');
      $start.addEventListener('change', () => {
        $end.min = $start.value;
        if ($end.value && $end.value < $start.value) $end.value = $start.value;
      });
      const $items = m.querySelector('#items');
      const itemRow = (it = {}) => {
        const row = document.createElement('div');
        row.className = 'item-row';
        if (it.id) row.dataset.id = it.id;
        row.innerHTML = `<input type="checkbox" class="i-done" ${it.done ? 'checked' : ''} aria-label="세부 일정 완료">
          <input type="time" class="i-time" value="${esc(it.time || '')}" aria-label="시간 (선택)">
          <input type="text" class="i-title" value="${esc(it.title || '')}" placeholder="세부 일정" maxlength="500">
          <button type="button" class="btn small ghost i-del" aria-label="세부 일정 삭제">✕</button>`;
        row.querySelector('.i-del').onclick = () => row.remove();
        $items.appendChild(row);
        return row;
      };
      (s.items || []).forEach((it) => itemRow(it));
      const $range = m.querySelector('input[name=progress]');
      const syncProgress = () => {
        const rows = [...$items.querySelectorAll('.item-row')].filter((r) => r.querySelector('.i-title').value.trim());
        const st = m.querySelector('input[name=status]:checked').value;
        let val = Number($range.value);
        if (rows.length) val = Math.round((rows.filter((r) => r.querySelector('.i-done').checked).length / rows.length) * 100);
        if (st === 'done') val = 100;
        $range.disabled = !!rows.length || st === 'done';
        if (rows.length || st === 'done') $range.value = val;
        m.querySelector('#pauto').hidden = !rows.length;
        m.querySelector('#pv').textContent = `${val}%`;
        m.querySelector('#donememo').hidden = !(st === 'done' && s.status !== 'done');
        return val;
      };
      $range.oninput = () => {
        const st = m.querySelector('input[name=status]:checked');
        if (st.value === 'todo' && Number($range.value) > 0) m.querySelector('input[name=status][value=doing]').checked = true;
        syncProgress();
      };
      m.querySelectorAll('input[name=status]').forEach((r) => (r.onchange = syncProgress));
      $items.addEventListener('input', syncProgress);
      $items.addEventListener('change', syncProgress);
      $items.addEventListener('click', () => setTimeout(syncProgress, 0));
      syncProgress();
      m.querySelector('#addnote')?.addEventListener('click', async () => {
        const body = m.querySelector('#newnote').value.trim();
        if (!body) return toast('메모를 적어 주세요.');
        const u = await run(() => api('POST', `/schedules/${s.id}/notes`, { body }));
        s.notes = u.notes;
        m.querySelector('#newnote').value = '';
        m.querySelector('#notes').innerHTML = u.notes.map(noteHtml).join('');
        toast('메모를 남겼습니다.');
        changed = true;
      });
      let changed = false;
      m.querySelector('#additem').onclick = () => itemRow().querySelector('.i-title').focus();
      m.querySelector('#cancel').onclick = closeModal;
      m.querySelector('#del')?.addEventListener('click', async () => {
        closeModal();
        await trashWithUndo(s, onSaved);
      });
      const save = async () => {
        const f = new FormData(m.querySelector('#sf'));
        const data = {
          project_id: Number(f.get('project_id')),
          title: f.get('title'),
          date: f.get('date'),
          end_date: f.get('end_date') || null,
          time: f.get('time') || null,
          remind: f.get('remind'),
          content: f.get('content'),
          category_id: f.get('category_id') ? Number(f.get('category_id')) : null,
          status: f.get('status'),
          progress: Number(m.querySelector('input[name=progress]').value),
          done_note: f.get('done_note') || '',
        };
        const rows = [...$items.querySelectorAll('.item-row')].map((r, i) => ({
          id: r.dataset.id ? Number(r.dataset.id) : null,
          title: r.querySelector('.i-title').value.trim(),
          time: r.querySelector('.i-time').value || null,
          done: r.querySelector('.i-done').checked,
          sort_order: i + 1,
        })).filter((r) => r.title);
        await run(async () => {
          const saved = isNew ? await api('POST', '/schedules', data) : await api('PATCH', `/schedules/${s.id}`, data);
          const keep = new Set(rows.filter((r) => r.id).map((r) => r.id));
          for (const old of s.items || []) if (!keep.has(old.id)) await api('DELETE', `/items/${old.id}`);
          for (const r of rows) {
            if (r.id) {
              const old = (s.items || []).find((o) => o.id === r.id);
              if (!old || old.title !== r.title || (old.time || null) !== r.time || !!old.done !== r.done || old.sort_order !== r.sort_order)
                await api('PATCH', `/items/${r.id}`, { title: r.title, time: r.time, done: r.done, sort_order: r.sort_order });
            } else {
              await api('POST', `/schedules/${saved.id}/items`, { items: [{ title: r.title, time: r.time, done: r.done }] });
            }
          }
        });
      };
      m.querySelector('#sf').onsubmit = async (e) => {
        e.preventDefault();
        await save();
        closeModal();
        toast('저장했습니다.');
        onSaved?.();
      };
      const $carry = m.querySelector('#carry');
      m.querySelector('#carryOpen')?.addEventListener('click', () => {
        const cur = s.end_date || s.date;
        const base = cur > todayKst() ? cur : todayKst();
        m.querySelector('#carryDate').value = addDays(base, 1);
        m.querySelector('#carryProg').value = `${syncProgress()}%`;
        $carry.hidden = false;
        $carry.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      });
      m.querySelector('#carryCancel')?.addEventListener('click', () => ($carry.hidden = true));
      m.querySelector('#carryGo')?.addEventListener('click', async () => {
        const to = m.querySelector('#carryDate').value;
        if (!to) return toast('날짜를 고르세요.');
        await save();
        await run(() => api('POST', `/schedules/${s.id}/carry`, { to_date: to, note: m.querySelector('#carryNote').value }));
        closeModal();
        toast(`${fmtMD(to)}로 넘겼습니다.`);
        onSaved?.();
      });
      const origClose = m.querySelector('#cancel').onclick;
      m.querySelector('#cancel').onclick = () => { origClose?.(); if (changed) onSaved?.(); };
    }
  );
}

function projectNameModal({ project, onSaved }) {
  const isNew = !project;
  openModal(
    `<h3>${isNew ? '새 프로젝트' : '프로젝트 이름 변경'}</h3>
     <form id="pf">
       <label class="field"><span>프로젝트 이름</span><input type="text" name="name" value="${esc(project?.name)}" required maxlength="200"></label>
       <div class="foot"><span class="spacer"></span><button type="button" class="btn" id="cancel">취소</button><button class="btn primary">저장</button></div>
     </form>`,
    (m) => {
      m.querySelector('#cancel').onclick = closeModal;
      m.querySelector('#pf').onsubmit = async (e) => {
        e.preventDefault();
        const name = new FormData(e.target).get('name');
        const p = await run(() =>
          isNew ? api('POST', '/projects', { name }) : api('PATCH', `/projects/${project.id}`, { name })
        );
        closeModal();
        await loadProjects();
        onSaved?.(p);
      };
    }
  );
}

// ---------- grid ----------
function listModal(title, list, onSaved) {
  openModal(
    `<h3>${esc(title)}</h3>
     ${list.length ? `<ul class="list">${list.map((s) => `<li class="item pick" data-s="${s.id}"><div class="main">
        <div class="ttl">${esc(s.title)} ${itemProgress(s)}</div>
        <div class="meta">${esc(s.project_name)} · ${dateLabel(s)}${s.time ? ' ' + s.time : ''}</div></div></li>`).join('')}</ul>`
       : '<div class="empty">없습니다.</div>'}
     <div class="foot"><span class="spacer"></span><button class="btn" id="close">닫기</button></div>`,
    (m) => {
      m.querySelector('#close').onclick = closeModal;
      const byId = Object.fromEntries(list.map((s) => [s.id, s]));
      m.querySelectorAll('li[data-s]').forEach((li) => (li.onclick = () => scheduleModal({ schedule: byId[li.dataset.s], onSaved })));
    }
  );
}

// 보기 설정: 숨긴 프로젝트·카테고리 (이 기기에서만 기억)
function viewPrefs() {
  try {
    const v = JSON.parse(localStorage.getItem('wh_hidden') || '{}');
    return { p: v.p || [], c: v.c || [] };
  } catch { return { p: [], c: [] }; }
}
function saveViewPrefs(v) {
  try { localStorage.setItem('wh_hidden', JSON.stringify(v)); } catch {}
}
// 숨긴 것을 뺀 프로젝트 목록. 카테고리를 모두 숨긴 프로젝트도 뺀다.
function visibleProjects(all) {
  const v = viewPrefs();
  return all
    .filter((p) => !v.p.includes(p.id))
    .map((p) => ({ ...p, _allCats: (p.categories || []).length, categories: (p.categories || []).filter((c) => !v.c.includes(c.id)) }))
    .filter((p) => !(p._allCats && !p.categories.length));
}
function visibleSchedule(s, shown) {
  const v = viewPrefs();
  if (!shown.some((p) => p.id === s.project_id)) return false;
  return !(s.category_id && v.c.includes(s.category_id));
}

function viewSettingsModal(all, onSaved) {
  const v = viewPrefs();
  openModal(
    `<h3>보기 설정</h3>
     <p class="meta" style="margin-top:-8px">체크한 것만 일정표와 미니 보기에 보입니다(이 기기에서만 기억). 오른쪽 색을 누르면 그 프로젝트의 바탕색이 바뀝니다(모든 기기에 저장).</p>
     <form id="vf"><ul class="vis-list">${all.map((p, i) => `<li>
        <div class="vis-row"><label class="check vis-p"><input type="checkbox" data-vp="${p.id}" ${v.p.includes(p.id) ? '' : 'checked'}><span class="dot" style="background:${projectColor(p, all)}"></span><b>${esc(p.name)}</b></label>
        <span class="spacer"></span>
        <span class="swatches" data-for="${p.id}">${COLOR_CHOICES.map(([c, n]) => `<button type="button" class="sw ${projectColor(p, all).toLowerCase() === c ? 'on' : ''}" data-color="${c}" title="${n}" aria-label="${n}" style="background:${c}"></button>`).join('')}<label class="sw custom" title="직접 고르기"><input type="color" value="${projectColor(p, all)}" data-custom="${p.id}">＋</label></span></div>
        ${(p.categories || []).length ? `<div class="vis-cats">${p.categories.map((c) => `<label class="check"><input type="checkbox" data-vc="${c.id}" data-of="${p.id}" ${v.c.includes(c.id) ? '' : 'checked'}>${esc(c.name)}</label>`).join('')}</div>` : ''}
      </li>`).join('')}</ul>
     <div class="foot"><button type="button" class="btn" id="vall">모두 보기</button><span class="spacer"></span><button type="button" class="btn" id="cancel">취소</button><button class="btn primary">적용</button></div></form>`,
    (m) => {
      m.querySelector('#cancel').onclick = closeModal;
      m.querySelector('#vall').onclick = () => m.querySelectorAll('input[type=checkbox]').forEach((x) => (x.checked = true));
      // 프로젝트를 끄면 그 카테고리 체크도 흐리게
      const sync = () => m.querySelectorAll('[data-vc]').forEach((x) => (x.disabled = !m.querySelector(`[data-vp="${x.dataset.of}"]`).checked));
      m.querySelectorAll('[data-vp]').forEach((x) => (x.onchange = sync));
      sync();
      // 색 고르기: 누르는 즉시 저장 (PC·휴대폰 같은 색)
      const setColor = async (pid, color) => {
        await run(() => api('PATCH', `/projects/${pid}`, { color }));
        const pr = all.find((x) => x.id === pid);
        if (pr) pr.color = color;
        const box = m.querySelector(`.swatches[data-for="${pid}"]`);
        box.querySelectorAll('.sw').forEach((b) => b.classList.toggle('on', b.dataset.color === color));
        box.closest('li').querySelector('.dot').style.background = color;
        changedColor = true;
      };
      let changedColor = false;
      m.querySelectorAll('.sw[data-color]').forEach((b) => (b.onclick = () => setColor(Number(b.closest('.swatches').dataset.for), b.dataset.color)));
      m.querySelectorAll('input[data-custom]').forEach((inp) => (inp.onchange = () => setColor(Number(inp.dataset.custom), inp.value)));
      m.querySelector('#cancel').onclick = () => { closeModal(); if (changedColor) onSaved?.(); };
      m.querySelector('#vf').onsubmit = (e) => {
        e.preventDefault();
        saveViewPrefs({
          p: [...m.querySelectorAll('[data-vp]')].filter((x) => !x.checked).map((x) => Number(x.dataset.vp)),
          c: [...m.querySelectorAll('[data-vc]')].filter((x) => !x.checked).map((x) => Number(x.dataset.vc)),
        });
        closeModal();
        onSaved?.();
      };
    }
  );
}

// 지금 고른 프로젝트 (버튼을 누르면 노란 테두리로 표시, 기억함)
function selectedProject() {
  try { return Number(localStorage.getItem('wh_selected_p')) || null; } catch { return null; }
}
function setSelectedProject(pid) {
  try { localStorage.setItem('wh_selected_p', String(pid)); } catch {}
}

function catMerged(pid) {
  try { return localStorage.getItem(`wh_cat_merged_${pid}`) === '1'; } catch { return false; }
}
function setCatMerged(pid, v) {
  try { localStorage.setItem(`wh_cat_merged_${pid}`, v ? '1' : '0'); } catch {}
}
// 카테고리 소제목으로 묶어서 그린다 (카테고리 순서, 없는 것은 '기타')
function groupByCategory(list, project, render) {
  const cats = project?.categories || [];
  if (!cats.length) return list.map(render).join('');
  const out = [];
  for (const c of cats) {
    const g = list.filter((s) => s.category_id === c.id);
    if (g.length) out.push(`<div class="sub-h">${esc(c.name)}</div>${g.map(render).join('')}`);
  }
  const rest = list.filter((s) => !s.category_id || !cats.some((c) => c.id === s.category_id));
  if (rest.length) out.push(`<div class="sub-h">기타</div>${rest.map(render).join('')}`);
  return out.join('');
}

function scheduleCard(s, today, d) {
  const overdue = !s.done && endOf(s) < today;
  const items = s.items || [];
  const shown = s.done ? [] : items.slice(0, 5);
  return `<div class="sc ${s.done ? 'is-done' : overdue ? 'is-overdue' : s.status === 'doing' ? 'is-doing' : 'is-open'}" data-s="${s.id}" title="${esc(s.content)}">
    <div class="sc-top">
      <input type="checkbox" class="cb" ${s.done ? 'checked' : ''} aria-label="완료">
      <div class="sc-body">
        <div class="sc-title">${esc(s.title)}</div>
        <div class="sc-meta">${s.time ? `<span class="sc-time">${s.time}</span>` : ''}${rangeTag(s, d)}${s.status === 'doing' ? `<span class="tag doing">진행 중 ${s.progress_effective}%</span>` : ''}${overdue ? '<span class="tag warn">밀림</span>' : ''}${(s.notes || []).some((n) => n.kind === 'carry') ? '<span class="tag" title="다른 날에서 이어온 일정">↪ 이어짐</span>' : ''}${itemProgress(s)}${s.created_by === 'claude' ? '<span class="tag">Claude</span>' : ''}${(s.notes || []).length ? `<span class="tag" title="진행 기록">메모 ${s.notes.length}</span>` : ''}</div>
        ${progressBar(s)}
      </div>
    </div>
    ${shown.length ? `<ul class="sc-items">${shown.map((it) => `<li class="${it.done ? 'done' : ''}"><input type="checkbox" class="cb sm" data-item="${it.id}" ${it.done ? 'checked' : ''} aria-label="세부 일정 완료"><span>${it.time ? `<b>${it.time}</b> ` : ''}${esc(it.title)}</span></li>`).join('')}${items.length > shown.length ? `<li class="more">외 ${items.length - shown.length}개</li>` : ''}</ul>` : ''}
  </div>`;
}

async function renderGrid() {
  const prevWrap = $app.querySelector('.grid-wrap');
  const keep = prevWrap && !state.freshGrid ? { top: prevWrap.scrollTop, left: prevWrap.scrollLeft } : null;
  state.freshGrid = false;
  const start = state.gridStart;
  const end = addDays(start, state.gridDays - 1);
  const today = todayKst();
  const main = shell(
    'grid',
    `<div class="board-head">
      <div class="range">
        <button class="btn icon" id="prev" aria-label="이전 주">‹</button>
        <button class="btn" id="today">오늘</button>
        <button class="btn icon" id="next" aria-label="다음 주">›</button>
        <h1 class="range-title">${fmtMD(start)} – ${fmtMD(end)}</h1>
      </div>
      <div class="summary" id="summary"></div>
      <div class="actions">
        <button class="btn icon" id="boardRefresh" title="새로고침" aria-label="새로고침">⟳</button>
        <button class="btn" id="newp">+ 프로젝트</button>
        <button class="btn primary" id="news">+ 일정</button>
      </div>
    </div>
    <div class="proj-nav" id="projnav"></div>
    <div id="gridbox"><div class="muted">불러오는 중…</div></div>`,
    true
  );
  main.querySelector('#prev').onclick = () => { state.freshGrid = true; state.gridStart = addDays(state.gridStart, -7); renderGrid(); };
  main.querySelector('#next').onclick = () => { state.freshGrid = true; state.gridStart = addDays(state.gridStart, 7); renderGrid(); };
  main.querySelector('#today').onclick = () => { state.freshGrid = true; state.gridStart = mondayOf(todayKst()); renderGrid(); };
  main.querySelector('#boardRefresh').onclick = () => location.reload();
  main.querySelector('#newp').onclick = () => projectNameModal({ onSaved: () => renderGrid() });
  main.querySelector('#news').onclick = () => scheduleModal({ onSaved: renderGrid });

  const [allProjects, allSchedules, allOverdue, allToday] = await Promise.all([
    loadProjects(),
    api('GET', `/schedules?from=${start}&to=${end}`),
    api('GET', `/schedules?end_before=${today}&include_done=0`),
    api('GET', `/schedules?from=${today}&to=${today}&include_done=0`),
  ]);
  const projects = visibleProjects(allProjects);
  const keepS = (x) => visibleSchedule(x, projects);
  const schedules = allSchedules.filter(keepS);
  const overdueAll = allOverdue.filter(keepS);
  const todayOpen = allToday.filter(keepS);
  const hiddenCount = allProjects.length - projects.length + viewPrefs().c.length;
  const pColor = (p) => projectColor(p, allProjects);
  const nav = main.querySelector('#projnav');
  const selP = selectedProject();
  nav.innerHTML = `${projects.map((p) => `<button class="pchip ${selP === p.id ? 'selected' : ''}" aria-pressed="${selP === p.id}" data-jump="${p.id}" style="--pc:${pColor(p)}"><span class="dot" style="background:${pColor(p)}"></span>${esc(p.name)}</button>`).join('')}
    <button class="pchip settings" id="viewset">⚙ 보기 설정${hiddenCount ? ` <span class="hid">숨김 ${hiddenCount}</span>` : ''}</button>`;
  nav.querySelector('#viewset').onclick = () => viewSettingsModal(allProjects, () => { state.freshGrid = true; renderGrid(); });
  const sum = main.querySelector('#summary');
  sum.innerHTML = `<button class="pill" id="sumToday"><span class="pill-n">${todayOpen.length}</span>오늘 할 일</button>
    <button class="pill ${overdueAll.length ? 'warn' : ''}" id="sumOver" title="오늘 줄로 이동: 각 프로젝트 칸 맨 위에 밀린 일이 있습니다"><span class="pill-n">${overdueAll.length}</span>밀린 일</button>`;
  sum.querySelector('#sumToday').onclick = () => listModal('오늘 할 일', todayOpen, renderGrid);
  sum.querySelector('#sumOver').onclick = () => {
    // 따로 목록을 띄우지 않고 오늘 줄(각 칸 맨 위에 밀린 일이 있는 곳)로 이동
    if (today < start || today > end) { state.freshGrid = true; state.gridStart = mondayOf(today); return renderGrid(); }
    const wrap = main.querySelector('.grid-wrap');
    const row = main.querySelector('tr.today');
    if (wrap && row) wrap.scrollTo({ top: Math.max(0, row.offsetTop - wrap.querySelector('thead').offsetHeight), behavior: 'smooth' });
  };

  const box = main.querySelector('#gridbox');
  if (!projects.length) {
    box.innerHTML = `<div class="card empty-grid"><p>아직 프로젝트가 없습니다.</p><button class="btn primary" id="first">첫 프로젝트 만들기</button></div>`;
    box.querySelector('#first').onclick = () => projectNameModal({ onSaved: () => renderGrid() });
    return;
  }
  // 열 만들기: 카테고리가 있는 프로젝트는 카테고리마다 한 칸(+ 카테고리 없는 일정이 있으면 '기타' 칸)
  const cols = [];
  projects.forEach((p) => {
    const pi = allProjects.findIndex((x) => x.id === p.id);
    const pc = projectColor(p, allProjects);
    const cats = p.categories || [];
    if (!cats.length || catMerged(p.id)) return cols.push({ p, pi, pc, ck: 'all', cat: null, label: null, merged: cats.length > 0 });
    for (const c of cats) cols.push({ p, pi, pc, ck: String(c.id), cat: c, label: c.name });
    if (schedules.some((s) => s.project_id === p.id && !s.category_id)) cols.push({ p, pi, pc, ck: 'none', cat: null, label: '기타' });
  });
  const split = (p) => (p.categories || []).length && !catMerged(p.id);
  const colKey = (s, p) => (split(p) ? (s.category_id ? String(s.category_id) : 'none') : 'all');
  const pById = Object.fromEntries(projects.map((p) => [p.id, p]));
  const byKey = {};
  for (const s of schedules) {
    // 기간 일정은 시작일부터 끝날짜까지 보이는 날마다 넣는다.
    for (let d = s.date < start ? start : s.date; d <= endOf(s) && d <= end; d = addDays(d, 1)) {
      (byKey[`${s.project_id}|${colKey(s, pById[s.project_id])}|${d}`] ||= []).push(s);
    }
  }
  // 밀린 일: 오늘 줄의 해당 칸 맨 위에 함께 보여 준다
  const overByKey = {};
  for (const s of overdueAll) {
    const pr = pById[s.project_id];
    if (pr) (overByKey[`${s.project_id}|${colKey(s, pr)}`] ||= []).push(s);
  }
  const openCount = {};
  for (const s of schedules) if (!s.done) openCount[s.project_id] = (openCount[s.project_id] || 0) + 1;
  const days = Array.from({ length: state.gridDays }, (_, i) => addDays(start, i));
  state.openDone ||= new Set();
  const twoRows = projects.some((p) => split(p));
  const span = (p) => cols.filter((c) => c.p.id === p.id).length;

  box.innerHTML = `<div class="grid-wrap"><table class="grid">
    <thead><tr><th class="corner" ${twoRows ? 'rowspan="2"' : ''}></th>${projects
      .map((p) => {
        const i = allProjects.findIndex((x) => x.id === p.id);
        const pc = projectColor(p, allProjects);
        const hasCats = split(p);
        const toggle = (p.categories || []).length
          ? `<button class="view-toggle" data-merge="${p.id}" title="${hasCats ? '한 칸에 카테고리 소제목으로 모아 봅니다' : '카테고리별 칸으로 나눠 봅니다'}">${hasCats ? '모아 보기' : '넓게 보기'}</button>`
          : '';
        return `<th class="proj-th ${hasCats ? 'has-cats' : ''} ${projects.indexOf(p) % 2 ? 'alt' : ''} ${selectedProject() === p.id ? 'selected' : ''}" data-pid="${p.id}" style="--pc:${pc}" ${hasCats ? `colspan="${span(p)}"` : twoRows ? 'rowspan="2"' : ''}><div class="ph-wrap"><a class="ph" href="#/project/${p.id}" title="${esc(p.name)}"><span class="dot" style="background:${pc}"></span><span class="pn">${esc(p.name)}</span><span class="pc">${openCount[p.id] || 0}</span></a>${toggle}</div></th>`;
      })
      .join('')}</tr>${twoRows ? `<tr class="cat-row">${cols.filter((c) => c.label).map((c) => `<th class="cat-th ${cols.find((x) => x.p.id === c.p.id) === c ? 'p-start' : ''} ${projects.indexOf(c.p) % 2 ? 'alt' : ''}" style="--pc:${c.pc}"><span>${esc(c.label)}</span></th>`).join('')}</tr>` : ''}</thead>
    <tbody>${days
      .map((d) => {
        const w = dow(d);
        const [, mo, da] = d.split('-');
        const cls = [w === 0 ? 'sun' : '', w === 6 ? 'sat' : '', w === 0 || w === 6 ? 'weekend' : '', d === today ? 'today' : '', d < today ? 'past' : ''].join(' ');
        return `<tr class="${cls}"><th class="dcell"><div class="dnum">${Number(da)}</div><div class="dsub">${Number(mo)}월 · ${DOW[w]}</div>${d === today ? '<div class="today-badge">오늘</div>' : ''}</th>${cols
          .map((c) => {
            const key = `${c.p.id}|${c.ck}|${d}`;
            const list = byKey[key] || [];
            const open = list.filter((s) => !s.done);
            const done = list.filter((s) => s.done);
            const expanded = state.openDone.has(key);
            const draw = (arr) => (c.merged ? groupByCategory(arr, c.p, (x) => scheduleCard(x, today, d)) : arr.map((x) => scheduleCard(x, today, d)).join(''));
            const overList = d === today ? (overByKey[`${c.p.id}|${c.ck}`] || []).sort((a, b) => endOf(a).localeCompare(endOf(b))) : [];
            const overHtml = overList.length ? `<div class="sub-h over-h">밀린 일 ${overList.length}</div>${overList.map((x) => scheduleCard(x, today, null)).join('')}${open.length ? '<div class="sub-h">오늘</div>' : ''}` : '';
            return `<td class="cell ${c.label ? 'cat-cell' : ''} ${c.merged ? 'merged-cell' : ''} ${cols.find((x) => x.p.id === c.p.id) === c ? 'p-start' : ''} ${projects.indexOf(c.p) % 2 ? 'alt' : ''}" data-p="${c.p.id}" data-c="${c.cat ? c.cat.id : ''}" data-d="${d}" style="--pc:${c.pc}">${overHtml}${draw(open)}${
              done.length
                ? `<button class="done-toggle" data-key="${key}">${expanded ? '▾' : '▸'} 완료 ${done.length}개</button>${expanded ? `<div class="done-list">${draw(done)}</div>` : ''}`
                : ''
            }<div class="add-hint">+ 일정 추가</div></td>`;
          })
          .join('')}</tr>`;
      })
      .join('')}</tbody></table></div>`;
  nav.querySelectorAll('[data-jump]').forEach((b) =>
    b.addEventListener('click', () => {
      const wrap = box.querySelector('.grid-wrap');
      const th = box.querySelector(`th[data-pid="${b.dataset.jump}"]`);
      if (!wrap || !th) return;
      setSelectedProject(Number(b.dataset.jump));
      nav.querySelectorAll('.pchip[data-jump]').forEach((x) => { x.classList.toggle('selected', x === b); x.setAttribute('aria-pressed', String(x === b)); });
      box.querySelectorAll('th.proj-th').forEach((x) => x.classList.toggle('selected', x === th));
      const dateW = box.querySelector('th.corner').getBoundingClientRect().width;
      wrap.scrollTo({ left: Math.max(0, th.offsetLeft - dateW), behavior: 'smooth' });
      th.classList.remove('flash');
      void th.offsetWidth;
      th.classList.add('flash');
    })
  );
  box.querySelectorAll('[data-merge]').forEach((b) =>
    b.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const pid = Number(b.dataset.merge);
      setCatMerged(pid, !catMerged(pid));
      state.freshGrid = false;
      renderGrid();
    })
  );
  // 두 번째 머리줄(카테고리)도 위에 붙어 있게
  if (twoRows) {
    const h1 = box.querySelector('thead tr').getBoundingClientRect().height;
    box.querySelectorAll('.cat-th').forEach((th) => (th.style.top = `${h1}px`));
  }

  const sMap = Object.fromEntries([...overdueAll, ...schedules].map((s) => [s.id, s]));
  const table = box.querySelector('table');
  table.addEventListener('click', async (e) => {
    const toggle = e.target.closest('.done-toggle');
    if (toggle) {
      const k = toggle.dataset.key;
      state.openDone.has(k) ? state.openDone.delete(k) : state.openDone.add(k);
      renderGrid();
      return;
    }
    const itemCb = e.target.closest('input[data-item]');
    if (itemCb) {
      e.stopPropagation();
      await run(() => api('PATCH', `/items/${itemCb.dataset.item}`, { done: itemCb.checked }));
      renderGrid();
      return;
    }
    const card = e.target.closest('.sc');
    if (card) {
      const s = sMap[card.dataset.s];
      if (e.target.matches('input.cb')) {
        e.stopPropagation();
        await run(() => api('PATCH', `/schedules/${s.id}`, { done: e.target.checked }));
        toast(e.target.checked ? '완료 처리했습니다.' : '미완료로 바꿨습니다.');
        renderGrid();
        return;
      }
      if (e.target.closest('.sc-items')) return;
      scheduleModal({ schedule: s, onSaved: renderGrid });
      return;
    }
    const cell = e.target.closest('td.cell');
    if (cell) scheduleModal({ projectId: Number(cell.dataset.p), categoryId: cell.dataset.c ? Number(cell.dataset.c) : null, date: cell.dataset.d, onSaved: renderGrid });
  });
  const wrap = box.querySelector('.grid-wrap');
  if (keep) {
    wrap.scrollTop = keep.top;
    wrap.scrollLeft = keep.left;
  } else {
    const todayRow = table.querySelector('tr.today');
    if (todayRow) wrap.scrollTop = Math.max(0, todayRow.offsetTop - table.tHead.offsetHeight);
  }
}

// ---------- project page ----------
async function renderProject(pid) {
  const main = shell('grid', '<div class="muted">불러오는 중…</div>');
  const [project, schedules, links] = await Promise.all([
    api('GET', `/projects/${pid}`).catch(() => null),
    api('GET', `/schedules?project_id=${pid}`),
    api('GET', `/links?project_id=${pid}`),
  ]);
  if (!project) {
    main.innerHTML = '<div class="card">프로젝트를 찾을 수 없습니다. <a href="#/">일정표로</a></div>';
    return;
  }
  await loadProjects();
  const idx = state.projects.findIndex((p) => p.id === pid);
  const today = todayKst();
  const open = schedules.filter((s) => !s.done);
  const done = schedules.filter((s) => s.done).sort((a, b) => String(b.done_at).localeCompare(String(a.done_at)));
  const reload = () => renderProject(pid);

  const schedItem = (s) => {
    const overdue = !s.done && endOf(s) < today;
    return `<li class="item ${s.done ? 'done' : ''}" data-s="${s.id}">
      <input type="checkbox" ${s.done ? 'checked' : ''} aria-label="완료">
      <div class="main">
        <div class="ttl">${s.category_name ? `<span class="cat-tag">${esc(s.category_name)}</span>` : ''}${esc(s.title)} ${itemProgress(s)}${s.status === 'doing' ? `<span class="badge doing">진행 중 ${s.progress_effective}%</span>` : ''}${overdue ? '<span class="badge warn">지남</span>' : ''}${s.created_by === 'claude' ? '<span class="badge">Claude</span>' : ''}</div>
        <div class="meta">${dateLabel(s)}${s.time ? ' ' + s.time : ''} · 알림 ${REMIND_LABEL[s.remind] || ''}</div>
        ${s.content ? `<div class="desc">${esc(s.content)}</div>` : ''}
        ${(s.items || []).length ? `<ul class="sublist">${s.items.map((it) => `<li><label class="check"><input type="checkbox" data-item="${it.id}" ${it.done ? 'checked' : ''}>${it.time ? `<span class="t">${it.time}</span>` : ''}<span class="${it.done ? 'ttl-done' : ''}">${esc(it.title)}</span></label></li>`).join('')}</ul>` : ''}
        ${progressBar(s)}
        ${(s.notes || [])[0] ? `<div class="desc"><b>${esc(NOTE_KIND[s.notes[0].kind] || '메모')}:</b> ${esc(s.notes[0].kind === 'carry' ? `${fmtMD(s.notes[0].from_date)} → ${fmtMD(s.notes[0].to_date)} ${s.notes[0].body}` : s.notes[0].body)}</div>` : ''}
      </div>
      <div class="acts"><button class="btn small" data-edit>수정</button></div>
    </li>`;
  };

  main.innerHTML = `
    <div class="page-title">
      <a href="#/" class="btn small ghost">← 일정표</a>
      <h1>${esc(project.name)}</h1>
      <span class="spacer"></span>
      <button class="btn small" id="left" ${idx <= 0 ? 'disabled' : ''} title="일정표에서 왼쪽으로">◀ 순서</button>
      <button class="btn small" id="right" ${idx >= state.projects.length - 1 ? 'disabled' : ''} title="일정표에서 오른쪽으로">순서 ▶</button>
      <button class="btn small" id="rename">이름 변경</button>
      <button class="btn small danger" id="delp">삭제</button>
    </div>
    <div class="cols">
      <div>
        <section class="card">
          <h2>인수인계 카드<span class="spacer"></span><span class="meta">${
            project.handoff_updated_at
              ? `마지막 갱신 ${fmtStamp(project.handoff_updated_at)} · ${BY_LABEL[project.handoff_updated_by] || esc(project.handoff_updated_by)}`
              : '아직 작성 전'
          }</span></h2>
          <form id="hf">
            <label class="field"><span>현재 상태 — 지금 어디까지 진행됐는지</span><textarea name="current_status" rows="4">${esc(project.current_status)}</textarea></label>
            <label class="field"><span>다음 할 일 — 다음 세션이 바로 이어서 할 작업</span><textarea name="next_steps" rows="4">${esc(project.next_steps)}</textarea></label>
            <label class="field"><span>결정 사항 / 하지 말 것</span><textarea name="decisions" rows="4">${esc(project.decisions)}</textarea></label>
            <label class="field"><span>현재 대화 링크</span><input type="text" name="current_chat_link" value="${esc(project.current_chat_link)}" placeholder="https://claude.ai/…">
              ${safeUrl(project.current_chat_link) ? `<span class="meta" style="margin-top:4px">${linkHtml(project.current_chat_link, '대화 열기 ↗')}</span>` : ''}</label>
            <div class="foot" style="display:flex"><span class="spacer" style="flex:1"></span><button class="btn primary">카드 저장</button></div>
          </form>
        </section>
        <section class="card">
          <h2>사이트 링크<span class="spacer"></span><button class="btn small" id="addl">+ 링크</button></h2>
          ${
            links.length
              ? `<ul class="list">${links
                  .map(
                    (l) => `<li class="item" data-l="${l.id}"><div class="main">
                      <div class="ttl">${linkHtml(l.url, l.name)}</div>
                      <div class="meta" style="overflow-wrap:anywhere">${esc(l.url)}</div>
                      ${l.memo ? `<div class="desc">${esc(l.memo)}</div>` : ''}</div>
                      <div class="acts"><button class="btn small" data-edit>수정</button></div></li>`
                  )
                  .join('')}</ul>`
              : '<div class="empty">등록된 링크가 없습니다.</div>'
          }
        </section>
      </div>
      <div>
        <section class="card">
          <h2>카테고리<span class="spacer"></span></h2>
          <p class="meta" style="margin-top:-6px">카테고리를 만들면 일정표에서 이 프로젝트 칸이 카테고리별로 나뉩니다. 예: 카페24, Shopify</p>
          <ul class="cat-list">${(project.categories || []).map((c, i, arr) => `<li data-c="${c.id}"><span class="cat-name">${esc(c.name)}</span>
            <span class="spacer"></span>
            <button class="btn small ghost" data-up ${i === 0 ? 'disabled' : ''} title="앞으로">↑</button>
            <button class="btn small ghost" data-down ${i === arr.length - 1 ? 'disabled' : ''} title="뒤로">↓</button>
            <button class="btn small ghost" data-rename>이름 변경</button>
            <button class="btn small ghost danger" data-del>삭제</button></li>`).join('') || '<li class="empty">아직 카테고리가 없습니다.</li>'}</ul>
          <form id="cf" class="cat-add"><input type="text" name="name" placeholder="새 카테고리 이름" maxlength="100" required><button class="btn small">추가</button></form>
        </section>
        <section class="card">
          <h2>일정<span class="spacer"></span><button class="btn small primary" id="adds">+ 일정</button></h2>
          ${open.length ? `<ul class="list" id="openlist">${open.map(schedItem).join('')}</ul>` : '<div class="empty">남은 일정이 없습니다.</div>'}
          ${
            done.length
              ? `<details><summary>완료한 일정 ${done.length}개</summary><ul class="list" id="donelist">${done.map(schedItem).join('')}</ul></details>`
              : ''
          }
        </section>
      </div>
    </div>`;

  const sMap = Object.fromEntries([...overdueAll, ...schedules].map((s) => [s.id, s]));
  main.querySelectorAll('li[data-s]').forEach((li) => {
    const s = sMap[li.dataset.s];
    li.querySelector('[data-edit]').onclick = () => scheduleModal({ schedule: s, onSaved: reload });
    li.querySelectorAll('input[data-item]').forEach((cb) => {
      cb.onchange = async () => {
        await run(() => api('PATCH', `/items/${cb.dataset.item}`, { done: cb.checked }));
        reload();
      };
    });
    li.querySelector('input[type=checkbox]:not([data-item])').onchange = async (e) => {
      await run(() => api('PATCH', `/schedules/${s.id}`, { done: e.target.checked }));
      toast(e.target.checked ? '완료 처리했습니다. 메모는 일정을 눌러 남길 수 있습니다.' : '완료를 취소했습니다.');
      reload();
    };
  });
  main.querySelector('#adds').onclick = () => scheduleModal({ projectId: pid, onSaved: reload });
  main.querySelector('#cf').onsubmit = async (e) => {
    e.preventDefault();
    const name = new FormData(e.target).get('name');
    await run(() => api('POST', `/projects/${pid}/categories`, { name }));
    toast('카테고리를 만들었습니다.');
    reload();
  };
  const cats = project.categories || [];
  main.querySelectorAll('.cat-list li[data-c]').forEach((li) => {
    const c = cats.find((x) => x.id === Number(li.dataset.c));
    const idx = cats.indexOf(c);
    const swap = async (j) => {
      const o = cats[j];
      await run(async () => {
        await api('PATCH', `/categories/${c.id}`, { sort_order: j + 1 });
        await api('PATCH', `/categories/${o.id}`, { sort_order: idx + 1 });
      });
      reload();
    };
    li.querySelector('[data-up]').onclick = () => swap(idx - 1);
    li.querySelector('[data-down]').onclick = () => swap(idx + 1);
    li.querySelector('[data-rename]').onclick = () =>
      openModal(
        `<h3>카테고리 이름 변경</h3><form id="rf"><label class="field"><span>이름</span><input type="text" name="name" value="${esc(c.name)}" required maxlength="100"></label>
         <div class="foot"><span class="spacer"></span><button type="button" class="btn" id="cancel">취소</button><button class="btn primary">저장</button></div></form>`,
        (m) => {
          m.querySelector('#cancel').onclick = closeModal;
          m.querySelector('#rf').onsubmit = async (e) => {
            e.preventDefault();
            await run(() => api('PATCH', `/categories/${c.id}`, { name: new FormData(e.target).get('name') }));
            closeModal();
            reload();
          };
        }
      );
    li.querySelector('[data-del]').onclick = async () => {
      if (!(await confirmModal(`"${c.name}" 카테고리를 삭제할까요?\n이 카테고리의 일정은 지워지지 않고, 카테고리만 비워집니다.`))) return;
      await run(() => api('DELETE', `/categories/${c.id}`));
      toast('카테고리를 삭제했습니다. 일정은 그대로 있습니다.');
      reload();
    };
  });

  main.querySelector('#hf').onsubmit = async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    await run(() =>
      api('PATCH', `/projects/${pid}`, {
        current_status: f.get('current_status'),
        next_steps: f.get('next_steps'),
        decisions: f.get('decisions'),
        current_chat_link: f.get('current_chat_link'),
      })
    );
    toast('인수인계 카드를 저장했습니다.');
    reload();
  };

  const linkModal = (l) => {
    const isNew = !l;
    openModal(
      `<h3>${isNew ? '사이트 링크 추가' : '사이트 링크 수정'}</h3>
       <form id="lf">
         <label class="field"><span>이름</span><input type="text" name="name" value="${esc(l?.name)}" required></label>
         <label class="field"><span>주소</span><input type="text" name="url" value="${esc(l?.url)}" placeholder="https://" required></label>
         <label class="field"><span>메모</span><textarea name="memo" rows="2">${esc(l?.memo)}</textarea></label>
         <div class="foot">${!isNew ? '<button type="button" class="btn danger" id="del">삭제</button>' : ''}<span class="spacer"></span>
           <button type="button" class="btn" id="cancel">취소</button><button class="btn primary">저장</button></div>
       </form>`,
      (m) => {
        m.querySelector('#cancel').onclick = closeModal;
        m.querySelector('#del')?.addEventListener('click', async () => {
          if (!(await confirmModal(`"${l.name}" 링크를 삭제할까요?`))) return;
          await run(() => api('DELETE', `/links/${l.id}`));
          reload();
        });
        m.querySelector('#lf').onsubmit = async (e) => {
          e.preventDefault();
          const f = new FormData(e.target);
          const data = { project_id: pid, name: f.get('name'), url: f.get('url'), memo: f.get('memo') };
          await run(() => (isNew ? api('POST', '/links', data) : api('PATCH', `/links/${l.id}`, data)));
          closeModal();
          reload();
        };
      }
    );
  };
  main.querySelector('#addl').onclick = () => linkModal(null);
  const lMap = Object.fromEntries(links.map((l) => [l.id, l]));
  main.querySelectorAll('li[data-l] [data-edit]').forEach((b) => {
    b.onclick = () => linkModal(lMap[b.closest('li').dataset.l]);
  });

  main.querySelector('#rename').onclick = () => projectNameModal({ project, onSaved: reload });
  main.querySelector('#delp').onclick = async () => {
    if (
      !(await confirmModal(
        `"${project.name}" 프로젝트를 삭제할까요?\n이 프로젝트의 일정 ${schedules.length}개, 사이트 링크 ${links.length}개, 인수인계 카드가 모두 함께 삭제되며 되돌릴 수 없습니다.`
      ))
    )
      return;
    await run(() => api('DELETE', `/projects/${pid}`));
    toast('프로젝트를 삭제했습니다.');
    location.hash = '#/';
  };
  const move = async (dir) => {
    const ids = state.projects.map((p) => p.id);
    const j = idx + dir;
    [ids[idx], ids[j]] = [ids[j], ids[idx]];
    await run(() => api('POST', '/projects/reorder', { ids }));
    reload();
  };
  main.querySelector('#left').onclick = () => move(-1);
  main.querySelector('#right').onclick = () => move(1);
}

// ---------- mini (좁은 창용: 프로젝트별 오늘 할 일) ----------
// 미니 보기 프로젝트 칸 접기: 사용자가 고른 것을 기억하고, 고른 적이 없으면 오늘 일을 다 끝낸 프로젝트는 접는다.
function miniFoldPrefs() {
  try { return JSON.parse(localStorage.getItem('wh_mini_fold') || '{}'); } catch { return {}; }
}
function miniSectionCollapsed(pid, openN, doneN) {
  const pref = miniFoldPrefs()[pid];
  if (pref === 'open') return false;
  if (pref === 'closed') return true;
  return openN === 0 && doneN > 0;
}
function setMiniFold(pid, collapsed) {
  const prefs = miniFoldPrefs();
  prefs[pid] = collapsed ? 'closed' : 'open';
  try { localStorage.setItem('wh_mini_fold', JSON.stringify(prefs)); } catch {}
}

function miniItemHtml(s, pcol, over = false) {
  return `<div class="mi ${s.done ? 'is-done' : over ? 'is-overdue' : s.status === 'doing' ? 'is-doing' : ''}" data-s="${s.id}" style="--pc:${pcol}">
      <input type="checkbox" class="cb" ${s.done ? 'checked' : ''} aria-label="완료">
      <div class="mi-body">
        <div class="mi-title">${s.time ? `<b>${s.time}</b> ` : ''}${esc(s.title)}${over ? ` <span class="tag warn">밀림 · ${fmtMD(endOf(s))}</span>` : ''}</div>
        ${!s.done && (s.status === 'doing' || (s.items || []).length || s.end_date) ? `<div class="mi-meta">${rangeTag(s, todayKst())}${s.status === 'doing' ? `<span class="tag doing">진행 중 ${s.progress_effective}%</span>` : ''}${itemProgress(s)}</div>${progressBar(s)}` : ''}
        ${!s.done && (s.items || []).length ? `<ul class="sc-items mi-items">${s.items.map((it) => `<li class="${it.done ? 'done' : ''}"><input type="checkbox" class="cb sm" data-item="${it.id}" ${it.done ? 'checked' : ''} aria-label="세부 일정 완료"><span>${it.time ? `<b>${it.time}</b> ` : ''}${esc(it.title)}</span></li>`).join('')}</ul>` : ''}
      </div>
    </div>`;
}

async function loadMiniData() {
  const today = todayKst();
  const [projects, todays, overdue] = await Promise.all([
    loadProjects(),
    api('GET', `/schedules?from=${today}&to=${today}`),
    api('GET', `/schedules?end_before=${today}&include_done=0`),
  ]);
  const shown = visibleProjects(projects);
  const keepS = (x) => visibleSchedule(x, shown);
  return { today, projects: shown, todays: todays.filter(keepS), overdue: overdue.filter(keepS), allProjects: projects };
}

function miniHtml({ today, projects, todays, overdue, allProjects }, { pip = false } = {}) {
  state.miniOpenDone ||= new Set();
  const byP = {};
  for (const s of todays) (byP[s.project_id] ||= []).push(s);
  const overP = {};
  for (const s of overdue) (overP[s.project_id] ||= []).push(s);
  const openTotal = todays.filter((s) => !s.done).length;
  return `
    ${pip ? `<div class="pip-bar">
      <span class="pip-sum"><b>${fmtMD(today)}</b> · 남은 <b>${openTotal}</b>${overdue.length ? ` · <span class="warn-t">밀림 ${overdue.length}</span>` : ''}</span>
      <button class="btn small" id="pipToggle" title="${pipCollapsed() ? '펼치기' : '접기'}">${pipCollapsed() ? '▾' : '접기 ▴'}</button></div>` : ''}
    <div class="mini-head">
      <div><div class="mini-date">${fmtMD(today)} <span>${DOW[dow(today)]}요일</span></div>
      <div class="meta">오늘 남은 일 ${openTotal}개${overdue.length ? ` · <span class="warn-t">밀린 일 ${overdue.length}개</span>` : ''}</div></div>
      <span class="spacer"></span>
      ${!pip && 'documentPictureInPicture' in window ? '<button class="btn" id="pinTop" title="다른 프로그램 위에 항상 떠 있는 작은 창으로 엽니다">📌 항상 위</button>' : ''}
      <button class="btn icon" id="miniRefresh" title="새로고침" aria-label="새로고침">⟳</button>
      <button class="btn icon" id="miniView" title="보기 설정: 볼 프로젝트·카테고리 고르기, 색 고르기" aria-label="보기 설정">⚙</button>
      <button class="btn icon" id="miniAdd" title="오늘 일정 추가" aria-label="오늘 일정 추가">+</button>
    </div>
    <div class="mini-chips">${projects.map((p) => `<button class="mchip ${selectedProject() === p.id ? 'selected' : ''}" aria-pressed="${selectedProject() === p.id}" data-jump-p="${p.id}" title="${esc(p.name)}(으)로 이동"><span class="dot" style="background:${projectColor(p, allProjects || projects)}"></span>${esc(p.name)}</button>`).join('')}</div>
    ${projects.map((p) => {
      const pi = (allProjects || projects).findIndex((x) => x.id === p.id);
      const pcol = projectColor(p, allProjects || projects);
      const list = byP[p.id] || [];
      const open = list.filter((s) => !s.done);
      const done = list.filter((s) => s.done);
      const exp = state.miniOpenDone.has(p.id);
      const over = (overP[p.id] || []).sort((a, b) => endOf(a).localeCompare(endOf(b)));
      const openN = open.length + over.length;
      const collapsed = miniSectionCollapsed(p.id, openN, done.length);
      return `<section class="mini-proj ${collapsed ? 'is-collapsed' : ''} ${selectedProject() === p.id ? 'selected' : ''}" data-pid="${p.id}" style="--pc:${pcol}">
        <div class="ph mini-ph" data-fold="${p.id}" role="button" tabindex="0" aria-expanded="${!collapsed}" title="${collapsed ? '펼치기' : '접기'}">
          <span class="fold">${collapsed ? '▸' : '▾'}</span><span class="dot" style="background:${pcol}"></span><span class="pn">${esc(p.name)}</span>
          ${over.length ? `<span class="pc has-over" title="밀린 일">밀림 ${over.length}</span>` : ''}
          ${open.length ? `<span class="pc" title="오늘 남은 일">오늘 ${open.length}</span>` : ''}
          ${!openN ? `<span class="pc ${done.length ? 'all-done' : ''}">${done.length ? `✓ 모두 완료 ${done.length}` : '일정 없음'}</span>` : ''}
          ${pip ? '' : `<a class="goto" href="#/project/${p.id}" title="프로젝트 화면 열기" aria-label="프로젝트 화면 열기">↗</a>`}
        </div>
        ${collapsed ? '' : `${over.length ? `<div class="sub-h over-h">밀린 일</div>${over.map((s) => miniItemHtml(s, pcol, true)).join('')}${open.length ? '<div class="sub-h">오늘</div>' : ''}` : ''}${groupByCategory(open, p, (s) => miniItemHtml(s, pcol)) || (done.length || over.length ? '' : '<div class="mini-empty">오늘 일정 없음</div>')}
        ${done.length ? `<button class="done-toggle" data-p="${p.id}">${exp ? '▾' : '▸'} 완료 ${done.length}개</button>${exp ? groupByCategory(done, p, (s) => miniItemHtml(s, pcol)) : ''}` : ''}`}
      </section>`;
    }).join('') || '<div class="card">아직 프로젝트가 없습니다.</div>'}
    ${pip ? '<div class="mini-foot"><span class="meta">1분마다 자동 새로고침</span></div>' : '<div class="mini-foot"><a href="#/" id="fullGrid">전체 일정표 보기</a> · <span class="meta">1분마다 자동 새로고침</span></div>'}`;
}

function bindMini(root, data, rerender) {
  const { today, todays, overdue } = data;
  const all = Object.fromEntries([...todays, ...overdue].map((s) => [s.id, s]));
  root.querySelector('#miniAdd').onclick = () => scheduleModal({ date: today, onSaved: rerender });
  root.querySelector('#miniView').onclick = () => viewSettingsModal(data.allProjects || state.projects, refreshAllMini);
  root.querySelector('#fullGrid')?.addEventListener('click', () => { state.forceGrid = true; });
  root.querySelector('#pinTop')?.addEventListener('click', openPinnedWindow);
  root.querySelector('#pipToggle')?.addEventListener('click', (e) => { e.stopPropagation(); setPipCollapsed(!pipCollapsed()); });
  // 접혀 있을 때는 줄 아무 곳이나 눌러도 펼친다.
  root.querySelector('.pip-bar')?.addEventListener('click', () => { if (pipCollapsed()) setPipCollapsed(false); });
  root.querySelectorAll('[data-fold]').forEach((el) => el.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); el.click(); } }));
  root.addEventListener('click', async (e) => {
    if (e.target.closest('.goto')) return;
    const chip = e.target.closest('[data-jump-p]');
    if (chip) {
      const pid = Number(chip.dataset.jumpP);
      setSelectedProject(pid);
      root.querySelectorAll('.mchip').forEach((x) => { x.classList.toggle('selected', x === chip); x.setAttribute('aria-pressed', String(x === chip)); });
      root.querySelectorAll('.mini-proj').forEach((x) => x.classList.toggle('selected', Number(x.dataset.pid) === pid));
      const sec = root.querySelector(`.mini-proj[data-pid="${pid}"]`);
      if (sec?.classList.contains('is-collapsed')) {
        setMiniFold(pid, false);
        await rerender();
      }
      const target = (rerender === renderPip ? pip?.root : root.ownerDocument).querySelector(`.mini-proj[data-pid="${pid}"]`);
      if (target) {
        target.scrollIntoView({ behavior: 'smooth', block: 'start' });
        target.classList.remove('flash');
        void target.offsetWidth;
        target.classList.add('flash');
      }
      return;
    }
    if (e.target.closest('#miniRefresh')) {
      if (rerender === renderPip) return renderPip();
      return location.reload();
    }
    const fold = e.target.closest('[data-fold]');
    if (fold) {
      const sec = fold.closest('.mini-proj');
      setMiniFold(Number(fold.dataset.fold), !sec.classList.contains('is-collapsed'));
      return rerender();
    }
    const t = e.target.closest('.done-toggle');
    if (t) {
      const id = Number(t.dataset.p);
      state.miniOpenDone.has(id) ? state.miniOpenDone.delete(id) : state.miniOpenDone.add(id);
      return rerender();
    }
    const itemCb = e.target.closest('input[data-item]');
    if (itemCb) {
      await run(() => api('PATCH', `/items/${itemCb.dataset.item}`, { done: itemCb.checked }));
      return refreshAllMini();
    }
    const row = e.target.closest('.mi');
    if (!row) return;
    const s = all[row.dataset.s];
    if (e.target.matches('input.cb')) {
      await run(() => api('PATCH', `/schedules/${s.id}`, { done: e.target.checked }));
      toast(e.target.checked ? '완료 처리했습니다.' : '완료를 취소했습니다.');
      return refreshAllMini();
    }
    if (e.target.closest('.mi-items')) return;
    scheduleModal({ schedule: s, onSaved: refreshAllMini });
  });
}

async function renderMini() {
  const prev = $app.querySelector('main.mini');
  const keepTop = prev ? document.scrollingElement.scrollTop : 0;
  const data = await loadMiniData();
  const main = shell('mini', miniHtml(data));
  main.classList.add('mini');
  window.scrollTo(0, keepTop);
  bindMini(main, data, renderMini);
}

// ---------- 항상 위 작은 창 (Document Picture-in-Picture) ----------
// 작은 창 안에 미니 보기를 직접 그린다. 모달·알림도 그 창 안에 띄운다.
const PIP_COLLAPSED_H = 64;
const PIP_COLLAPSED_W = 220;
let pip = null; // { win, ui, root }

function pipCollapsed() {
  try { return localStorage.getItem('wh_pip_collapsed') === '1'; } catch { return false; }
}
function pipSaved(key, fallback) {
  try { return Number(localStorage.getItem(key)) || fallback; } catch { return fallback; }
}
function pipSave(key, v) {
  try { localStorage.setItem(key, String(Math.round(v))); } catch {}
}
// 창 크기를 바꾸되, 사용자가 놓아둔 쪽 모서리(가까운 화면 가장자리)는 그대로 둔다.
function pipResizeKeepingCorner(win, w, h) {
  const x = win.screenX, y = win.screenY, ow = win.outerWidth, oh = win.outerHeight;
  const sl = screen.availLeft ?? 0, st = screen.availTop ?? 0;
  const right = x + ow / 2 > sl + screen.availWidth / 2;
  const bottom = y + oh / 2 > st + screen.availHeight / 2;
  try { win.resizeTo(w, h); } catch {}
  // 크롬이 실제로 맞춘 크기 기준으로 다시 계산
  const nw = win.outerWidth, nh = win.outerHeight;
  const nx = right ? x + ow - nw : x;
  const ny = bottom ? y + oh - nh : y;
  if (nx !== win.screenX || ny !== win.screenY) {
    try { win.moveTo(nx, ny); } catch {}
  }
}
function setPipCollapsed(v) {
  try { localStorage.setItem('wh_pip_collapsed', v ? '1' : '0'); } catch {}
  if (!pip) return;
  pip.win.document.documentElement.classList.toggle('pip-collapsed', v);
  const btn = pip.win.document.getElementById('pipToggle');
  if (btn) { btn.textContent = v ? '▾' : '접기 ▴'; btn.title = v ? '펼치기' : '접기'; }
  pip.resizing = true;
  if (v) {
    pipSave('wh_pip_w', pip.win.outerWidth);
    pipSave('wh_pip_h', pip.win.outerHeight);
    pipResizeKeepingCorner(pip.win, PIP_COLLAPSED_W, PIP_COLLAPSED_H);
  } else {
    pipResizeKeepingCorner(pip.win, Math.max(pipSaved('wh_pip_w', 380), 300), Math.max(pipSaved('wh_pip_h', 600), 320));
  }
  setTimeout(() => (pip && (pip.resizing = false)), 400);
}

async function renderPip() {
  if (!pip) return;
  const data = await loadMiniData();
  const top = pip.win.document.scrollingElement?.scrollTop || 0;
  pip.root.innerHTML = `<main class="mini">${miniHtml(data, { pip: true })}</main>`;
  pip.win.document.documentElement.classList.toggle('pip-collapsed', pipCollapsed());
  pip.win.scrollTo(0, top);
  bindMini(pip.root.firstElementChild, data, renderPip);
}

async function refreshAllMini() {
  if ($app.querySelector('main.mini')) await renderMini().catch(() => {});
  if (pip) await renderPip().catch(() => {});
}

async function openPinnedWindow() {
  if (!('documentPictureInPicture' in window)) return toast('이 브라우저는 항상 위 창을 지원하지 않습니다. 크롬 최신 버전을 쓰세요.');
  if (pip) return toast('항상 위 창이 이미 열려 있습니다.');
  try {
    // disallowReturnToOpener: 크롬 제목줄의 '원래 창으로 돌아가기' 버튼을 숨긴다.
    const collapsed = pipCollapsed();
    const win = await window.documentPictureInPicture.requestWindow({
      width: collapsed ? PIP_COLLAPSED_W : Math.max(pipSaved('wh_pip_w', 380), 300),
      height: collapsed ? PIP_COLLAPSED_H : Math.max(pipSaved('wh_pip_h', 600), 320),
      disallowReturnToOpener: true,
    });
    const d = win.document;
    d.title = 'Work Hub';
    d.documentElement.lang = 'ko';
    d.documentElement.classList.add('pip');
    // 메인 창의 글꼴·스타일을 그대로 가져온다.
    for (const l of document.querySelectorAll('link[rel=stylesheet]')) {
      const c = d.createElement('link');
      c.rel = 'stylesheet';
      c.href = l.href;
      d.head.append(c);
    }
    d.body.innerHTML = '<div id="pip-app"><div class="boot">불러오는 중…</div></div><div id="pip-modal"></div><div id="pip-toast" role="status" aria-live="polite"></div>';
    const ui = { modal: d.getElementById('pip-modal'), toast: d.getElementById('pip-toast') };
    ui.toast.id = 'toast'; // 메인 창과 같은 알림 모양을 쓴다
    pip = { win, ui, root: d.getElementById('pip-app') };
    d.addEventListener('pointerdown', () => useUi(ui), true);
    d.addEventListener('keydown', (e) => {
      useUi(ui);
      if (e.key === 'Escape' && ui.modal.innerHTML) ui.modal.innerHTML = '';
    }, true);
    win.addEventListener('pagehide', () => { pip = null; useUi(MAIN_UI); });
    win.addEventListener('resize', () => {
      if (!pip || pip.resizing || pipCollapsed()) return;
      pipSave('wh_pip_w', win.outerWidth);
      pipSave('wh_pip_h', win.outerHeight);
    });
    await renderPip();
    toast('항상 위 창을 열었습니다. 이 창은 최소화해 두셔도 됩니다. 이 창을 닫으면 항상 위 창도 닫힙니다.');
  } catch (e) {
    pip = null;
    toast(`항상 위 창을 열지 못했습니다: ${e.message || e}`);
  }
}

// 미니 보기와 항상 위 창은 하루 종일 켜 두므로 1분마다, 그리고 창으로 돌아올 때 새로고침한다.
function miniActive() {
  return !!$app.querySelector('main.mini') && !MAIN_UI.modal.innerHTML;
}
setInterval(() => {
  if (miniActive() && document.visibilityState === 'visible') renderMini().catch(() => {});
  if (pip && !pip.ui.modal.innerHTML) renderPip().catch(() => {});
}, 60000);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && miniActive()) renderMini().catch(() => {}); });

// ---------- trash ----------
async function renderTrash() {
  const main = shell('trash', '<div class="muted">불러오는 중…</div>');
  const list = await api('GET', '/trash');
  const reload = () => renderTrash();
  main.innerHTML = `
    <div class="page-title"><h1>휴지통</h1></div>
    <p class="muted small" style="margin-top:-8px">지운 일정이 여기 모입니다. <b>되살리기</b>를 누르면 세부 일정까지 그대로 돌아옵니다. 휴지통에 있는 일정은 일정표에 보이지 않고 알림도 가지 않습니다.</p>
    <section class="card">${
      list.length
        ? `<ul class="list">${list
            .map(
              (s) => `<li class="item" data-s="${s.id}"><div class="main">
                <div class="ttl">${esc(s.title)} ${itemProgress(s)}</div>
                <div class="meta">${esc(s.project_name)} · ${dateLabel(s)}${s.time ? ' ' + s.time : ''} · 지운 때 ${fmtStamp(s.deleted_at)}</div>
                ${s.content ? `<div class="desc">${esc(s.content)}</div>` : ''}
              </div><div class="acts">
                <button class="btn small primary" data-restore>되살리기</button>
                <button class="btn small danger" data-purge>영구 삭제</button>
              </div></li>`
            )
            .join('')}</ul>`
        : '<div class="empty">휴지통이 비어 있습니다.</div>'
    }</section>`;
  const byId = Object.fromEntries(list.map((s) => [s.id, s]));
  main.querySelectorAll('li[data-s]').forEach((li) => {
    const s = byId[li.dataset.s];
    li.querySelector('[data-restore]').onclick = async () => {
      await run(() => api('POST', `/schedules/${s.id}/restore`));
      toast(`"${s.title}" 일정을 되살렸습니다.`);
      reload();
    };
    li.querySelector('[data-purge]').onclick = async () => {
      if (!(await confirmModal(`"${s.title}" 일정을 영구 삭제할까요?\n영구 삭제하면 되살릴 수 없습니다.`, '영구 삭제'))) return;
      await run(() => api('DELETE', `/trash/${s.id}`));
      toast('영구 삭제했습니다.');
      reload();
    };
  });
}

// ---------- accounts ----------
async function renderAccounts() {
  const main = shell('accounts', '<div class="muted">불러오는 중…</div>');
  const accounts = await api('GET', '/accounts');
  const reload = () => renderAccounts();
  main.innerHTML = `
    <div class="page-title"><h1>공통 계정</h1><span class="spacer"></span><button class="btn primary small" id="add">+ 계정</button></div>
    <p class="muted small" style="margin-top:-8px">서비스와 아이디만 보관합니다. 비밀번호는 저장하지 않습니다.</p>
    <div class="toolbar"><input type="search" id="q" placeholder="서비스, 아이디, 메모 검색" style="max-width:360px"></div>
    <section class="card"><ul class="list" id="alist"></ul></section>`;
  const $list = main.querySelector('#alist');
  const draw = (q = '') => {
    const ql = q.trim().toLowerCase();
    const rows = accounts.filter((a) => !ql || [a.service, a.login_id, a.memo, a.url].some((v) => String(v).toLowerCase().includes(ql)));
    $list.innerHTML = rows.length
      ? rows
          .map(
            (a) => `<li class="item" data-a="${a.id}"><div class="main">
              <div class="ttl">${a.url ? linkHtml(a.url, a.service) : esc(a.service)}</div>
              ${a.login_id ? `<div>아이디: <b>${esc(a.login_id)}</b> <button class="btn small ghost" data-copy>복사</button></div>` : ''}
              ${a.memo ? `<div class="desc">${esc(a.memo)}</div>` : ''}
            </div><div class="acts"><button class="btn small" data-edit>수정</button></div></li>`
          )
          .join('')
      : `<div class="empty">${accounts.length ? '검색 결과가 없습니다.' : '등록된 계정이 없습니다.'}</div>`;
    $list.querySelectorAll('li[data-a]').forEach((li) => {
      const a = accounts.find((x) => x.id === Number(li.dataset.a));
      li.querySelector('[data-edit]').onclick = () => accountModal(a);
      li.querySelector('[data-copy]')?.addEventListener('click', () => copy(a.login_id));
    });
  };
  const accountModal = (a) => {
    const isNew = !a;
    openModal(
      `<h3>${isNew ? '계정 추가' : '계정 수정'}</h3>
       <form id="af">
         <label class="field"><span>서비스명</span><input type="text" name="service" value="${esc(a?.service)}" placeholder="예: Google, ElevenLabs" required></label>
         <label class="field"><span>사이트 주소</span><input type="text" name="url" value="${esc(a?.url)}" placeholder="https://"></label>
         <label class="field"><span>아이디 (이메일)</span><input type="text" name="login_id" value="${esc(a?.login_id)}" autocomplete="off"></label>
         <label class="field"><span>메모</span><textarea name="memo" rows="3" placeholder="요금제, 용도 등 (비밀번호는 적지 마세요)">${esc(a?.memo)}</textarea></label>
         <div class="foot">${!isNew ? '<button type="button" class="btn danger" id="del">삭제</button>' : ''}<span class="spacer"></span>
           <button type="button" class="btn" id="cancel">취소</button><button class="btn primary">저장</button></div>
       </form>`,
      (m) => {
        m.querySelector('#cancel').onclick = closeModal;
        m.querySelector('#del')?.addEventListener('click', async () => {
          if (!(await confirmModal(`"${a.service}" 계정 정보를 삭제할까요?`))) return;
          await run(() => api('DELETE', `/accounts/${a.id}`));
          reload();
        });
        m.querySelector('#af').onsubmit = async (e) => {
          e.preventDefault();
          const f = new FormData(e.target);
          const data = { service: f.get('service'), url: f.get('url'), login_id: f.get('login_id'), memo: f.get('memo') };
          await run(() => (isNew ? api('POST', '/accounts', data) : api('PATCH', `/accounts/${a.id}`, data)));
          closeModal();
          reload();
        };
      }
    );
  };
  main.querySelector('#add').onclick = () => accountModal(null);
  main.querySelector('#q').oninput = (e) => draw(e.target.value);
  draw();
}

// ---------- settings ----------
function urlB64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}
function deviceLabel() {
  const ua = navigator.userAgent;
  const os = /iPhone|iPad/.test(ua) ? 'iPhone/iPad' : /Android/.test(ua) ? 'Android' : /Mac/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : 'Linux';
  const br = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : '브라우저';
  return `${os} · ${br}`;
}
const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent);
const isStandalone = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

const CLAUDE_GUIDE_TEMPLATE = `[Work Hub 가이드]
너는 지금부터 Work Hub로 내 프로젝트와 일정을 관리한다.

■ 연결
- Work Hub 주소: {{WORK_HUB_URL}}
- 이 대화에 Work Hub 도구(list_projects, get_project_briefing 등)가 없으면:
  · Claude Code라면 터미널에서 실행하라:
    claude mcp add --transport http --scope user work-hub {{WORK_HUB_URL}}
    실행 후 다시 시작이 필요하면 나에게 알려라.
  · Claude 채팅이라면 직접 연결할 수 없으니, 나에게 "claude.ai 설정 → 커넥터 → 커스텀 커넥터 추가에 위 주소를 넣어 달라"고 알려라.
- 이 주소는 비밀번호와 같다. 다른 곳에 적거나 공개하지 마라.

■ 규칙
1. 작업 시작 전
- 어떤 프로젝트의 작업인지 확인하고, get_project_briefing으로 그 프로젝트의 인수인계 카드와 일정을 먼저 읽어라.
- 인수인계 카드의 "결정 사항 / 하지 말 것"을 반드시 지켜라. 이미 끝난 일은 다시 하지 마라.
- 어느 프로젝트인지 모르겠으면 list_projects로 목록을 보고 나에게 물어라. 목록에 없는 새 작업이면 create_project로 만들지 먼저 나에게 확인하라.

2. 작업 중
- 날짜가 정해진 할 일이 생기면 add_schedule로 그 프로젝트에 일정을 등록하라. 날짜와 시간은 한국 시간 기준이다.
- 여러 날에 걸친 일은 date(시작일)와 end_date(끝날짜)를 넣어 기간 일정으로 등록하라.
- 프로젝트에 카테고리(예: 카페24, Shopify)가 있으면 일정을 넣을 때 category를 지정하라. 제목 앞에 [카테고리]를 붙이지 마라. 새 카테고리가 필요하면 먼저 나에게 확인하고 create_category로 만든다.
- 일정 안에 여러 단계가 있으면 세부 일정(체크리스트, 시간은 선택)으로 넣어라. 새 일정이면 add_schedule의 items로, 이미 있는 일정이면 add_schedule_items로 넣는다.
- 일정을 시작하면 update_schedule로 상태를 진행 중(doing)으로 바꾸고, 진척율(progress, %)을 갱신하라. 세부 일정이 있는 일정은 체크한 비율로 진척율이 자동 계산된다.
- 진행하면서 남길 내용이 있으면 add_schedule_note로 진행 메모를 남겨라.
- "결정 사항 / 하지 말 것"에는 내가 정한 것만 넣어라. 네가 혼자 판단한 것은 넣지 마라. 넣기 전에 넣을 문장을 먼저 보여 주고 내 승인을 받아라.

3. 갱신하는 때
- 커밋·푸시할 때마다, 일정 하나를 끝낼 때마다, 내가 작업을 마무리하자고 할 때 update_handoff로 "현재 상태"와 "다음 할 일"을 갱신하라.
- 이 대화의 링크를 알고 있으면 "현재 대화 링크"도 갱신하라.
- 끝낸 세부 일정은 update_schedule_item으로 체크하라.
- 그날 다 못 끝낸 일정은 carry_over_schedule로 이어서 할 날짜로 넘기고, 어디까지 했고 무엇이 남았는지 note에 적어라.
- 끝낸 일정은 complete_schedule로 완료 처리하고, 무엇을 했는지 완료 메모로 기록하라. 완료한 뒤에 덧붙일 내용은 add_schedule_note로 남겨라.
- 무엇을 갱신했는지 나에게 짧게 알려라.

4. 덮어쓰기 막기
- update_handoff 바로 전에 get_project_briefing으로 카드를 다시 읽고, 기존 내용에 새 내용을 합쳐서 보내라. 다른 대화가 쓴 내용을 지우지 마라.`;
const buildGuide = (url) => CLAUDE_GUIDE_TEMPLATE.split('{{WORK_HUB_URL}}').join(url);

async function renderSettings() {
  const main = shell('settings', '<div class="muted">불러오는 중…</div>');
  const [mcp, devices] = await Promise.all([api('GET', '/mcp'), api('GET', '/push/devices')]);
  const pushSupported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  let sub = null;
  if (pushSupported) {
    const reg = await navigator.serviceWorker.getRegistration();
    sub = reg ? await reg.pushManager.getSubscription() : null;
  }
  const reload = () => renderSettings();

  let pushHtml;
  if (!pushSupported && isIOS() && !isStandalone()) {
    pushHtml = `<p>아이폰에서 알림을 받으려면 먼저 홈 화면에 추가해야 합니다.</p>
      <ol class="small"><li>Safari 아래쪽의 <b>공유</b> 버튼을 누릅니다.</li><li><b>홈 화면에 추가</b>를 누릅니다.</li><li>홈 화면의 Work Hub 아이콘으로 열고, 이 화면에서 알림을 켭니다.</li></ol>`;
  } else if (!pushSupported) {
    pushHtml = '<p>이 브라우저는 푸시 알림을 지원하지 않습니다.</p>';
  } else if (Notification.permission === 'denied') {
    pushHtml = '<p>이 기기에서 알림이 차단되어 있습니다. 브라우저(또는 휴대폰) 설정에서 이 사이트의 알림을 허용한 뒤 다시 시도하세요.</p>';
  } else {
    pushHtml = `<p>이 기기: <b>${sub ? '알림 켜짐' : '알림 꺼짐'}</b></p>
      <div class="toolbar">${
        sub ? '<button class="btn" id="poff">이 기기 알림 끄기</button>' : '<button class="btn primary" id="pon">이 기기 알림 켜기</button>'
      }<button class="btn" id="ptest" ${devices.length ? '' : 'disabled'}>테스트 알림 보내기</button></div>`;
  }

  main.innerHTML = `
    <div class="page-title"><h1>설정</h1></div>
    <div class="cols">
      <div>
        <section class="card">
          <h2>알림</h2>
          ${pushHtml}
          <p class="meta">알림은 일정마다 정한 시점(정각, 10분 전, 1시간 전, 하루 전)에 갑니다. 완료한 일정은 알리지 않습니다. 시간이 없는 일정은 그날 오전 9시를 기준으로 계산합니다.</p>
          <h2 style="margin-top:16px">알림 받는 기기 (${devices.length})</h2>
          ${
            devices.length
              ? `<ul class="list">${devices
                  .map(
                    (d) => `<li class="item"><div class="main"><div class="ttl">${esc(d.label || '기기')}</div><div class="meta">등록 ${fmtStamp(d.created_at)}</div></div>
                    <div class="acts"><button class="btn small danger" data-dev="${d.id}">해제</button></div></li>`
                  )
                  .join('')}</ul>`
              : '<div class="empty">등록된 기기가 없습니다.</div>'
          }
        </section>
        <section class="card">
          <h2>비밀번호 변경</h2>
          <form id="pwf">
            <input type="text" name="username" value="owner" autocomplete="username" hidden>
            <label class="field"><span>현재 비밀번호</span><input type="password" name="current" autocomplete="current-password" required></label>
            <label class="field"><span>새 비밀번호 (8자 이상)</span><input type="password" name="password" autocomplete="new-password" minlength="8" required></label>
            <div class="foot" style="display:flex"><span class="spacer" style="flex:1"></span><button class="btn">변경</button></div>
          </form>
        </section>
        <button class="btn" id="logout">로그아웃</button>
      </div>
      <div>
        <section class="card">
          <h2>Claude 연결 (커넥터)</h2>
          <p class="small">아래 주소를 Claude에 커스텀 커넥터로 등록하면, 다른 Claude 대화에서 일정 등록·조회·수정·완료 처리, 프로젝트 생성, 인수인계 카드 읽기와 갱신, 일정을 휴지통으로 보내기를 할 수 있습니다. 영구 삭제와 계정 정보는 다룰 수 없습니다.</p>
          <p class="small"><b>이 주소는 비밀번호와 같습니다.</b> 다른 사람에게 보여 주지 마세요.</p>
          <code class="box" id="mcpurl">${esc(mcp.url)}</code>
          <div class="toolbar" style="margin-top:8px"><button class="btn small" id="copymcp">주소 복사</button><button class="btn small danger" id="rot">주소 새로 만들기</button></div>
          <details><summary>Claude에 등록하는 방법</summary>
            <ol class="small">
              <li>claude.ai 에서 <b>설정 → 커넥터</b>로 갑니다.</li>
              <li><b>커스텀 커넥터 추가</b>를 누르고, 이름은 <b>Work Hub</b>, 주소는 위 주소를 붙여 넣습니다.</li>
              <li>추가한 뒤 대화창의 도구 메뉴에서 Work Hub가 켜져 있는지 확인합니다.</li>
            </ol>
            <p class="small">Claude Code에서는 터미널에서 아래 명령으로 추가합니다.</p>
            <code class="box">claude mcp add --transport http --scope user work-hub ${esc(mcp.url)}</code>
          </details>
        </section>
        <section class="card">
          <h2>Work Hub 가이드 (연결 + 규칙)</h2>
          <p class="small">아래 가이드를 Claude 대화에 붙여 넣으면, 그 Claude가 Work Hub에 연결하고 규칙대로 씁니다. 연결 주소가 들어 있으니 다른 사람에게 보여 주지 마세요.</p>
          <code class="box">${esc(buildGuide(mcp.url))}</code>
          <div class="toolbar" style="margin-top:8px"><button class="btn small primary" id="copyins">가이드 복사</button></div>
        </section>
      </div>
    </div>`;

  main.querySelector('#copymcp').onclick = () => copy(mcp.url);
  main.querySelector('#copyins').onclick = () => copy(buildGuide(mcp.url));
  main.querySelector('#rot').onclick = async () => {
    if (!(await confirmModal('주소를 새로 만들면 지금 주소로 연결된 Claude 커넥터는 더 이상 작동하지 않습니다. 새 주소로 다시 등록해야 합니다. 계속할까요?', '새로 만들기'))) return;
    await run(() => api('POST', '/mcp/rotate'));
    toast('새 주소를 만들었습니다.');
    reload();
  };
  main.querySelectorAll('[data-dev]').forEach((b) => {
    b.onclick = async () => {
      await run(() => api('DELETE', `/push/devices/${b.dataset.dev}`));
      reload();
    };
  });
  main.querySelector('#pon')?.addEventListener('click', async () => {
    await run(async () => {
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') throw new Error('알림 권한이 허용되지 않았습니다.');
      const reg = await navigator.serviceWorker.ready;
      const { publicKey } = await api('GET', '/push/key');
      const s = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlB64ToUint8Array(publicKey) });
      await api('POST', '/push/subscribe', { subscription: s.toJSON(), label: deviceLabel() });
    });
    toast('이 기기에서 알림을 켰습니다.');
    reload();
  });
  main.querySelector('#poff')?.addEventListener('click', async () => {
    await run(async () => {
      const reg = await navigator.serviceWorker.ready;
      const s = await reg.pushManager.getSubscription();
      if (s) {
        await api('POST', '/push/unsubscribe', { endpoint: s.endpoint });
        await s.unsubscribe();
      }
    });
    toast('이 기기 알림을 껐습니다.');
    reload();
  });
  main.querySelector('#ptest')?.addEventListener('click', async () => {
    const r = await run(() => api('POST', '/push/test'));
    toast(r.sent ? `테스트 알림을 ${r.sent}개 기기로 보냈습니다.` : `보내지 못했습니다. ${r.errors?.[0] || ''}`);
  });
  main.querySelector('#pwf').onsubmit = async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    await run(() => api('POST', '/auth/password', { current: f.get('current'), password: f.get('password') }));
    e.target.reset();
    toast('비밀번호를 변경했습니다.');
  };
  main.querySelector('#logout').onclick = async () => {
    await api('POST', '/auth/logout');
    location.hash = '#/';
    boot();
  };
}

// ---------- 새 버전 자동 적용 ----------
// 앱으로 설치한 창은 새로고침을 잘 안 하므로, 몇 분마다 새 버전이 있는지 보고 있으면 다시 불러온다.
const APP_VER = (document.querySelector('script[src*="app.js?v="]')?.getAttribute('src').match(/v=(\d+)/) || [])[1];
async function checkForUpdate() {
  try {
    if ($modal.innerHTML || MAIN_UI.modal.innerHTML) return; // 입력 중에는 건드리지 않는다
    const html = await (await fetch('/', { cache: 'no-store' })).text();
    const v = (html.match(/app\.js\?v=(\d+)/) || [])[1];
    if (v && APP_VER && v !== APP_VER) location.reload();
  } catch {}
}
setInterval(checkForUpdate, 3 * 60000);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkForUpdate(); });

// ---------- start ----------
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
}
boot();
