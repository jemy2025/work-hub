// MCP server (Streamable HTTP, stateless JSON responses) for other Claude sessions.
// Allowed: list/create projects, read briefing, update handoff card,
// add/list/update/complete schedules. Not allowed: delete, accounts.
import {
  UserError, listProjects, createProject, updateProject, createSchedule, updateSchedule,
  listSchedules, getSchedule, todayKst, nowKstTime, REMIND_LABELS, addItems, updateItem, trashSchedule, addNote, carryOver, STATUS, createCategory,
} from './shared.js';

const SUPPORTED_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const BY = 'claude';

const INSTRUCTIONS = `이 서버는 사용자의 개인 일정·프로젝트 관리 시스템(Work Hub)입니다.
- 프로젝트 작업을 시작하기 전에 반드시 get_project_briefing으로 그 프로젝트의 인수인계 카드와 일정을 먼저 읽고, 특히 "결정 사항 / 하지 말 것"을 지키세요. 이미 끝난 일을 다시 하지 마세요.
- 작업을 마치거나 중요한 진전이 있으면 update_handoff로 현재 상태와 다음 할 일을 갱신하세요. 지금 대화 링크를 알고 있다면 current_chat_link도 갱신하세요.
- 프로젝트 안에 카테고리(예: 카페24, Shopify)가 있으면 일정에 category를 지정하세요. 제목 앞에 [카테고리]를 붙이지 마세요.
- 일정은 할 일 → 진행 중 → 완료 상태와 진척율(%)이 있습니다. 진행하면서 update_schedule로 상태·진척율을 바꾸고, add_schedule_note로 진행 메모를 남기세요.
- 그날 다 못 끝낸 일정은 carry_over_schedule로 다른 날짜로 넘기세요. 끝낸 일정은 complete_schedule로 완료 처리하고 무엇을 했는지 기록하세요.
- 여러 날에 걸친 일은 date(시작일)와 end_date(끝날짜)로 기간 일정을 만드세요.
- 날짜와 시간은 모두 한국 시간(KST) 기준입니다. 날짜는 YYYY-MM-DD, 시간은 HH:MM(24시간제)입니다.
- 일정은 delete_schedule로 휴지통에 보낼 수 있습니다. 사용자는 사이트의 휴지통에서 되살릴 수 있습니다. 영구 삭제와 계정 정보는 이 서버로 다룰 수 없습니다.`;

const projectArg = {
  type: 'string',
  description: '프로젝트 이름 또는 숫자 id. 이름은 대소문자를 구분하지 않습니다.',
};
const remindArg = {
  type: 'string',
  enum: ['at', '10m', '1h', '1d'],
  description: '알림 시점: at=정각(기본), 10m=10분 전, 1h=1시간 전, 1d=하루 전. 시간이 없는 일정은 그날 오전 9시를 기준으로 계산합니다.',
};

const itemsArg = {
  type: 'array',
  description: '세부 일정(체크리스트) 목록. 각 항목은 제목과 선택 시간(HH:MM, KST)',
  items: {
    type: 'object',
    properties: { title: { type: 'string', description: '세부 일정 제목' }, time: { type: 'string', description: 'HH:MM (선택)' } },
    required: ['title'],
  },
};

const TOOLS = [
  {
    name: 'list_projects',
    description: '모든 프로젝트 목록과 각 프로젝트의 미완료 일정 수를 보여 줍니다. 오늘 날짜(KST)도 함께 돌려줍니다.',
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'create_project',
    description: '새 프로젝트를 만듭니다.',
    inputSchema: {
      type: 'object',
      properties: { name: { type: 'string', description: '프로젝트 이름' } },
      required: ['name'],
    },
  },
  {
    name: 'create_category',
    description: '프로젝트 안에 카테고리(세부 갈래)를 만듭니다. 예: 코레비 프로젝트의 카페24, Shopify, 안드로이드, 애플. 일정표에서 프로젝트 칸이 카테고리별로 나뉩니다.',
    inputSchema: {
      type: 'object',
      properties: { project: projectArg, name: { type: 'string', description: '카테고리 이름' } },
      required: ['project', 'name'],
    },
  },
  {
    name: 'get_project_briefing',
    description:
      '작업 시작 전에 반드시 호출하세요. 프로젝트의 인수인계 카드(현재 상태, 다음 할 일, 결정 사항/하지 말 것, 현재 대화 링크)와 지난 미완료 일정, 앞으로 14일 일정, 최근 완료한 일정 10개를 돌려줍니다.',
    inputSchema: { type: 'object', properties: { project: projectArg }, required: ['project'] },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'update_handoff',
    description:
      '프로젝트 인수인계 카드를 갱신합니다. 넘긴 항목만 바뀌고 나머지는 그대로입니다. 각 항목은 전체 내용으로 교체되므로, 기존 내용을 유지하려면 기존 내용을 포함해서 보내세요.',
    inputSchema: {
      type: 'object',
      properties: {
        project: projectArg,
        current_status: { type: 'string', description: '현재 상태: 지금 어디까지 진행됐는지' },
        next_steps: { type: 'string', description: '다음 할 일: 다음 세션이 바로 이어서 할 작업' },
        decisions: { type: 'string', description: '결정 사항 / 하지 말 것: 이미 정한 것, 다시 시도하면 안 되는 것' },
        current_chat_link: { type: 'string', description: '지금 이 작업을 하고 있는 대화 링크' },
      },
      required: ['project'],
    },
  },
  {
    name: 'list_schedules',
    description: '일정을 조회합니다. 기간과 프로젝트로 거를 수 있습니다. 기간을 생략하면 오늘부터 14일입니다.',
    inputSchema: {
      type: 'object',
      properties: {
        project: { ...projectArg, description: '생략하면 모든 프로젝트' },
        from: { type: 'string', description: '시작 날짜 YYYY-MM-DD' },
        to: { type: 'string', description: '끝 날짜 YYYY-MM-DD' },
        include_done: { type: 'boolean', description: '완료한 일정 포함 여부 (기본 true)' },
      },
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'add_schedule',
    description: '프로젝트에 일정을 등록합니다.',
    inputSchema: {
      type: 'object',
      properties: {
        project: projectArg,
        title: { type: 'string', description: '일정 제목' },
        date: { type: 'string', description: '날짜 YYYY-MM-DD (KST). 기간 일정이면 시작일' },
        end_date: { type: 'string', description: '기간 일정의 끝날짜 YYYY-MM-DD (선택). 비우면 하루짜리' },
        time: { type: 'string', description: '시간 HH:MM (KST, 24시간제). 생략 가능' },
        content: { type: 'string', description: '일정 내용' },
        remind: remindArg,
        category: { type: 'string', description: '프로젝트 안의 카테고리 이름 (예: 카페24). 없으면 생략. 목록은 list_projects로 확인' },
        status: { type: 'string', enum: ['todo', 'doing', 'done'], description: '상태 (기본 todo=할 일)' },
        progress: { type: 'integer', minimum: 0, maximum: 100, description: '진척율(%) (선택)' },
        items: itemsArg,
      },
      required: ['project', 'title', 'date'],
    },
  },
  {
    name: 'update_schedule',
    description: '일정을 수정합니다. 넘긴 항목만 바뀝니다. time에 빈 문자열을 넘기면 시간을 지웁니다.',
    inputSchema: {
      type: 'object',
      properties: {
        schedule_id: { type: 'integer', description: '일정 id' },
        project: { ...projectArg, description: '다른 프로젝트로 옮길 때만' },
        category: { type: 'string', description: '카테고리 이름. 빈 문자열이면 카테고리를 뺍니다.' },
        title: { type: 'string' },
        date: { type: 'string', description: '시작일 YYYY-MM-DD. 시작일만 바꾸면 기간 길이는 그대로 유지' },
        end_date: { type: 'string', description: '끝날짜 YYYY-MM-DD, 빈 문자열이면 하루짜리로' },
        time: { type: 'string', description: 'HH:MM 또는 빈 문자열' },
        content: { type: 'string' },
        remind: remindArg,
        status: { type: 'string', enum: ['todo', 'doing', 'done'], description: '상태: todo=할 일, doing=진행 중, done=완료' },
        progress: { type: 'integer', minimum: 0, maximum: 100, description: '진척율(%). 세부 일정이 있으면 세부 일정 체크 비율이 우선합니다.' },
        done: { type: 'boolean', description: '완료 여부 (status와 같은 뜻, status가 우선)' },
        note: { type: 'string', description: '이 변경과 함께 남길 진행 메모 (선택)' },
      },
      required: ['schedule_id'],
    },
  },
  {
    name: 'complete_schedule',
    description: '일정을 완료 처리하고, 무엇을 했는지 완료 메모로 기록합니다. 완료한 뒤에도 add_schedule_note로 메모를 더 남길 수 있습니다.',
    inputSchema: {
      type: 'object',
      properties: {
        schedule_id: { type: 'integer', description: '일정 id' },
        done_note: { type: 'string', description: '완료 내용: 무엇을 했고 결과가 어떤지' },
      },
      required: ['schedule_id', 'done_note'],
    },
  },
  {
    name: 'add_schedule_note',
    description: '일정에 진행 메모를 남깁니다. 적은 시각이 자동으로 붙고, 진행 중이든 완료 후든 몇 번이든 남길 수 있습니다.',
    inputSchema: {
      type: 'object',
      properties: { schedule_id: { type: 'integer' }, body: { type: 'string', description: '메모 내용' } },
      required: ['schedule_id', 'body'],
    },
  },
  {
    name: 'carry_over_schedule',
    description: '다 못 끝낸 일정을 다른 날짜로 넘겨 이어서 합니다. 하루짜리는 날짜를 옮기고, 기간 일정은 끝날짜를 to_date로 미룹니다. 넘기기 전 날짜, 그때의 진척율, 메모가 기록으로 남고 상태는 진행 중이 됩니다.',
    inputSchema: {
      type: 'object',
      properties: {
        schedule_id: { type: 'integer' },
        to_date: { type: 'string', description: '이어서 할 날짜 YYYY-MM-DD (KST)' },
        progress: { type: 'integer', minimum: 0, maximum: 100, description: '지금까지의 진척율(%) (선택)' },
        note: { type: 'string', description: '어디까지 했고 무엇이 남았는지 (선택)' },
      },
      required: ['schedule_id', 'to_date'],
    },
  },
  {
    name: 'delete_schedule',
    description:
      '일정을 휴지통으로 보냅니다(세부 일정 포함). 휴지통에 간 일정은 일정표에 보이지 않고 알림도 가지 않으며, 사용자가 Work Hub 사이트의 휴지통에서 되살릴 수 있습니다. 영구 삭제는 할 수 없습니다.',
    inputSchema: {
      type: 'object',
      properties: { schedule_id: { type: 'integer', description: '휴지통으로 보낼 일정 id' } },
      required: ['schedule_id'],
    },
    annotations: { destructiveHint: true, idempotentHint: false },
  },
  {
    name: 'add_schedule_items',
    description: '기존 일정에 세부 일정(체크리스트 항목)을 추가합니다. 항목마다 시간을 적을 수 있습니다.',
    inputSchema: {
      type: 'object',
      properties: { schedule_id: { type: 'integer', description: '일정 id' }, items: itemsArg },
      required: ['schedule_id', 'items'],
    },
  },
  {
    name: 'update_schedule_item',
    description: '세부 일정 하나를 수정하거나 완료 체크합니다. 넘긴 항목만 바뀝니다. time에 빈 문자열을 넘기면 시간을 지웁니다.',
    inputSchema: {
      type: 'object',
      properties: {
        item_id: { type: 'integer', description: '세부 일정 id' },
        title: { type: 'string' },
        time: { type: 'string', description: 'HH:MM 또는 빈 문자열' },
        done: { type: 'boolean', description: '완료 여부' },
      },
      required: ['item_id'],
    },
  },
];

function addDays(date, n) {
  const d = new Date(date + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function fmtSchedule(s) {
  return {
    id: s.id,
    project: s.project_name,
    category: s.category_name || null,
    title: s.title,
    date: s.date,
    end_date: s.end_date || null,
    time: s.time,
    content: s.content,
    status: STATUS[s.status] || s.status,
    progress: s.progress_effective ?? s.progress,
    done: !!s.done,
    remind: REMIND_LABELS[s.remind],
    recent_notes: (s.notes || []).slice(0, 3).map((n) => ({
      kind: { note: '메모', carry: '이어서 하기', done: '완료 메모', import: '이전 완료 내용' }[n.kind] || n.kind,
      body: n.body,
      progress: n.progress,
      from_date: n.from_date,
      to_date: n.to_date,
      by: n.created_by,
      at: n.created_at,
    })),
    items: (s.items || []).map((it) => ({ id: it.id, title: it.title, time: it.time, done: !!it.done })),
  };
}

async function resolveProject(db, ref) {
  if (ref === undefined || ref === null || String(ref).trim() === '') throw new UserError('project 값이 필요합니다.');
  const projects = await listProjects(db);
  const s = String(ref).trim();
  const found =
    (/^\d+$/.test(s) && projects.find((p) => p.id === Number(s))) ||
    projects.find((p) => p.name.toLowerCase() === s.toLowerCase());
  if (!found) {
    const names = projects.map((p) => `${p.name} (id ${p.id})`).join(', ') || '없음';
    throw new UserError(`프로젝트를 찾을 수 없습니다: "${s}". 현재 프로젝트: ${names}. 새로 만들려면 create_project를 쓰세요.`);
  }
  return found;
}

async function resolveCategory(db, project, ref) {
  if (ref === undefined) return undefined;
  if (ref === null || String(ref).trim() === '') return null;
  const name = String(ref).trim();
  const found = (project.categories || []).find((c) => c.name.toLowerCase() === name.toLowerCase() || String(c.id) === name);
  if (!found) {
    const names = (project.categories || []).map((c) => c.name).join(', ') || '없음';
    throw new UserError(`"${project.name}" 프로젝트에 "${name}" 카테고리가 없습니다. 지금 카테고리: ${names}. 새로 만들려면 create_category를 쓰세요.`);
  }
  return found.id;
}

async function callTool(db, name, a = {}) {
  const today = todayKst();
  switch (name) {
    case 'list_projects': {
      const projects = await listProjects(db);
      const { results } = await db
        .prepare('SELECT project_id, COUNT(*) AS n FROM schedules WHERE done = 0 AND deleted_at IS NULL GROUP BY project_id')
        .all();
      const open = Object.fromEntries(results.map((r) => [r.project_id, r.n]));
      return {
        today_kst: today,
        projects: projects.map((p) => ({
          id: p.id,
          name: p.name,
          categories: (p.categories || []).map((c) => c.name),
          open_schedules: open[p.id] || 0,
          handoff_updated_at: p.handoff_updated_at,
        })),
      };
    }
    case 'create_project': {
      const p = await createProject(db, a.name);
      return { created: { id: p.id, name: p.name } };
    }
    case 'create_category': {
      const p = await resolveProject(db, a.project);
      const c = await createCategory(db, p.id, a.name);
      return { created: { project: p.name, category: c.name } };
    }
    case 'get_project_briefing': {
      const p = await resolveProject(db, a.project);
      const all = await listSchedules(db, { project_id: p.id });
      const endOf = (s) => s.end_date || s.date;
      const overdue = all.filter((s) => !s.done && endOf(s) < today);
      const upcoming = all.filter((s) => endOf(s) >= today && s.date <= addDays(today, 14));
      const recentDone = all
        .filter((s) => s.done)
        .sort((x, y) => String(y.done_at).localeCompare(String(x.done_at)))
        .slice(0, 10);
      return {
        today_kst: today,
        now_kst: nowKstTime(),
        project: { id: p.id, name: p.name, categories: (p.categories || []).map((c) => c.name) },
        handoff_card: {
          current_status: p.current_status,
          next_steps: p.next_steps,
          decisions_and_do_not: p.decisions,
          current_chat_link: p.current_chat_link,
          updated_at: p.handoff_updated_at,
          updated_by: p.handoff_updated_by,
        },
        overdue_not_done: overdue.map(fmtSchedule),
        next_14_days: upcoming.map(fmtSchedule),
        recently_done: recentDone.map(fmtSchedule),
      };
    }
    case 'update_handoff': {
      const p = await resolveProject(db, a.project);
      const patch = {};
      for (const f of ['current_status', 'next_steps', 'decisions', 'current_chat_link']) {
        if (a[f] !== undefined) patch[f] = a[f];
      }
      if (!Object.keys(patch).length) throw new UserError('바꿀 항목이 없습니다.');
      const u = await updateProject(db, p.id, patch, BY);
      return {
        updated: Object.keys(patch),
        handoff_card: {
          current_status: u.current_status,
          next_steps: u.next_steps,
          decisions_and_do_not: u.decisions,
          current_chat_link: u.current_chat_link,
          updated_at: u.handoff_updated_at,
        },
      };
    }
    case 'list_schedules': {
      const project_id = a.project ? (await resolveProject(db, a.project)).id : undefined;
      const from = a.from || (a.to ? undefined : today);
      const to = a.to || (a.from ? undefined : addDays(today, 14));
      const list = await listSchedules(db, { from, to, project_id, include_done: a.include_done !== false });
      return { today_kst: today, from: from ?? null, to: to ?? null, schedules: list.map(fmtSchedule) };
    }
    case 'add_schedule': {
      const p = await resolveProject(db, a.project);
      const s = await createSchedule(
        db,
        { project_id: p.id, title: a.title, date: a.date, end_date: a.end_date, time: a.time, content: a.content, remind: a.remind, status: a.status, progress: a.progress, category_id: await resolveCategory(db, p, a.category) },
        BY
      );
      if (Array.isArray(a.items) && a.items.length) {
        await addItems(db, s.id, a.items);
        return { created: fmtSchedule(await getSchedule(db, s.id)) };
      }
      return { created: fmtSchedule(s) };
    }
    case 'update_schedule': {
      if (!Number.isInteger(a.schedule_id)) throw new UserError('schedule_id(정수)가 필요합니다.');
      const patch = {};
      for (const f of ['title', 'date', 'end_date', 'time', 'content', 'remind', 'done', 'status', 'progress', 'note']) {
        if (a[f] !== undefined) patch[f] = a[f];
      }
      if (a.project !== undefined) patch.project_id = (await resolveProject(db, a.project)).id;
      if (a.category !== undefined) {
        const cur = await getSchedule(db, a.schedule_id);
        if (!cur) throw new UserError(`일정을 찾을 수 없습니다: id ${a.schedule_id}`);
        const proj = (await listProjects(db)).find((x) => x.id === (patch.project_id ?? cur.project_id));
        patch.category_id = await resolveCategory(db, proj, a.category);
      }
      const s = await updateSchedule(db, a.schedule_id, patch, BY);
      return { updated: fmtSchedule(s) };
    }
    case 'complete_schedule': {
      if (!Number.isInteger(a.schedule_id)) throw new UserError('schedule_id(정수)가 필요합니다.');
      const s = await updateSchedule(db, a.schedule_id, { status: 'done', done_note: a.done_note ?? '' }, BY);
      return { completed: fmtSchedule(s) };
    }
    case 'add_schedule_note': {
      if (!Number.isInteger(a.schedule_id)) throw new UserError('schedule_id(정수)가 필요합니다.');
      await addNote(db, a.schedule_id, { kind: 'note', body: a.body }, BY);
      return { updated: fmtSchedule(await getSchedule(db, a.schedule_id)) };
    }
    case 'carry_over_schedule': {
      if (!Number.isInteger(a.schedule_id)) throw new UserError('schedule_id(정수)가 필요합니다.');
      const s = await carryOver(db, a.schedule_id, { to_date: a.to_date, progress: a.progress, note: a.note }, BY);
      return { carried: fmtSchedule(s) };
    }
    case 'delete_schedule': {
      if (!Number.isInteger(a.schedule_id)) throw new UserError('schedule_id(정수)가 필요합니다.');
      const before = await getSchedule(db, a.schedule_id);
      if (!before) throw new UserError(`일정을 찾을 수 없습니다: id ${a.schedule_id}`);
      await trashSchedule(db, a.schedule_id);
      return {
        trashed: fmtSchedule(before),
        note: '휴지통으로 보냈습니다. Work Hub 사이트의 휴지통에서 되살릴 수 있습니다.',
      };
    }
    case 'add_schedule_items': {
      if (!Number.isInteger(a.schedule_id)) throw new UserError('schedule_id(정수)가 필요합니다.');
      await addItems(db, a.schedule_id, a.items);
      return { updated: fmtSchedule(await getSchedule(db, a.schedule_id)) };
    }
    case 'update_schedule_item': {
      if (!Number.isInteger(a.item_id)) throw new UserError('item_id(정수)가 필요합니다.');
      const patch = {};
      for (const f of ['title', 'time', 'done']) if (a[f] !== undefined) patch[f] = a[f];
      const it = await updateItem(db, a.item_id, patch);
      return { updated: fmtSchedule(await getSchedule(db, it.schedule_id)) };
    }
    default:
      throw new UserError(`알 수 없는 도구: ${name}`);
  }
}

function rpcResult(id, result) {
  return { jsonrpc: '2.0', id, result };
}
function rpcError(id, code, message) {
  return { jsonrpc: '2.0', id, error: { code, message } };
}

async function handleMessage(db, msg) {
  const { id, method, params } = msg || {};
  const isNotification = id === undefined || id === null;
  if (isNotification) return null;
  switch (method) {
    case 'initialize': {
      const requested = params?.protocolVersion;
      const version = SUPPORTED_VERSIONS.includes(requested) ? requested : SUPPORTED_VERSIONS[0];
      return rpcResult(id, {
        protocolVersion: version,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'work-hub', title: 'Work Hub 일정·프로젝트 관리', version: '1.0.0' },
        instructions: INSTRUCTIONS,
      });
    }
    case 'ping':
      return rpcResult(id, {});
    case 'tools/list':
      return rpcResult(id, { tools: TOOLS });
    case 'tools/call': {
      try {
        const out = await callTool(db, params?.name, params?.arguments || {});
        return rpcResult(id, {
          content: [{ type: 'text', text: JSON.stringify(out, null, 2) }],
          structuredContent: out,
          isError: false,
        });
      } catch (e) {
        const text = e instanceof UserError ? e.message : `서버 오류: ${e?.message || e}`;
        return rpcResult(id, { content: [{ type: 'text', text }], isError: true });
      }
    }
    case 'resources/list':
      return rpcResult(id, { resources: [] });
    case 'prompts/list':
      return rpcResult(id, { prompts: [] });
    default:
      return rpcError(id, -32601, `Method not found: ${method}`);
  }
}

export async function handleMcp(request, env) {
  if (request.method === 'GET' || request.method === 'DELETE') {
    return new Response('Method Not Allowed', { status: 405, headers: { Allow: 'POST' } });
  }
  if (request.method !== 'POST') return new Response('Method Not Allowed', { status: 405 });
  let body;
  try {
    body = await request.json();
  } catch {
    return Response.json(rpcError(null, -32700, 'Parse error'), { status: 400 });
  }
  const batch = Array.isArray(body);
  const msgs = batch ? body : [body];
  const responses = [];
  for (const m of msgs) {
    const r = await handleMessage(env.DB, m);
    if (r) responses.push(r);
  }
  if (!responses.length) return new Response(null, { status: 202 });
  return Response.json(batch ? responses : responses[0], {
    headers: { 'Cache-Control': 'no-store' },
  });
}
