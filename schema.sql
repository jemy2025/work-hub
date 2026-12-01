-- Work Hub schema (Cloudflare D1 / SQLite)

CREATE TABLE IF NOT EXISTS projects (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  -- 인수인계 카드
  current_status TEXT NOT NULL DEFAULT '',
  next_steps TEXT NOT NULL DEFAULT '',
  decisions TEXT NOT NULL DEFAULT '',
  current_chat_link TEXT NOT NULL DEFAULT '',
  color TEXT,                    -- 사용자가 고른 프로젝트 바탕색 (#RRGGBB, 없으면 기본색)
  handoff_updated_at TEXT,
  handoff_updated_by TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);

CREATE TABLE IF NOT EXISTS schedules (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  date TEXT NOT NULL,            -- YYYY-MM-DD (한국 시간), 기간 일정이면 시작일
  end_date TEXT,                 -- 기간 일정의 끝날짜 (하루짜리면 NULL)
  time TEXT,                     -- HH:MM (한국 시간), 없으면 NULL
  content TEXT NOT NULL DEFAULT '',
  done INTEGER NOT NULL DEFAULT 0,
  done_note TEXT NOT NULL DEFAULT '',
  done_at TEXT,
  remind TEXT NOT NULL DEFAULT 'at',   -- at | 10m | 1h | 1d
  notify_at TEXT,                -- UTC ISO
  notified INTEGER NOT NULL DEFAULT 0,
  created_by TEXT NOT NULL DEFAULT 'web',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  deleted_at TEXT,               -- 휴지통에 들어간 시각 (NULL이면 보통 일정)
  status TEXT NOT NULL DEFAULT 'todo',   -- todo | doing | done (done 칸과 함께 맞춘다)
  progress INTEGER NOT NULL DEFAULT 0,   -- 직접 정한 진척율 (세부 일정이 있으면 그 비율을 씀)
  category_id INTEGER                    -- 프로젝트 안의 카테고리 (없으면 NULL)
);
CREATE INDEX IF NOT EXISTS idx_sched_date ON schedules(date);
CREATE INDEX IF NOT EXISTS idx_sched_project ON schedules(project_id, date);
CREATE INDEX IF NOT EXISTS idx_sched_notify ON schedules(notified, notify_at);

CREATE TABLE IF NOT EXISTS links (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  url TEXT NOT NULL,
  memo TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);

CREATE TABLE IF NOT EXISTS accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  service TEXT NOT NULL,
  url TEXT NOT NULL DEFAULT '',
  login_id TEXT NOT NULL DEFAULT '',
  memo TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);

CREATE TABLE IF NOT EXISTS push_subs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  label TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- 세부 일정 (일정 안의 체크리스트, 시간은 선택)
CREATE TABLE IF NOT EXISTS schedule_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  schedule_id INTEGER NOT NULL REFERENCES schedules(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  time TEXT,                     -- HH:MM (선택)
  done INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_items_schedule ON schedule_items(schedule_id, sort_order);

-- 진행 메모 / 이어서 하기 기록
CREATE TABLE IF NOT EXISTS schedule_notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  schedule_id INTEGER NOT NULL REFERENCES schedules(id) ON DELETE CASCADE,
  kind TEXT NOT NULL DEFAULT 'note',   -- note | carry | done | import
  body TEXT NOT NULL DEFAULT '',
  progress INTEGER,                    -- 그때의 진척율
  from_date TEXT,                      -- 이어서 하기: 원래 날짜
  to_date TEXT,                        -- 이어서 하기: 넘긴 날짜
  created_by TEXT NOT NULL DEFAULT 'web',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_notes_schedule ON schedule_notes(schedule_id, created_at);

-- 카테고리 (프로젝트 안의 세부 갈래)
CREATE TABLE IF NOT EXISTS categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_categories_project ON categories(project_id, sort_order);
