-- 상태·진척율·진행 메모 추가 (기존 DB용, 한 번만 실행)
ALTER TABLE schedules ADD COLUMN status TEXT NOT NULL DEFAULT 'todo';
ALTER TABLE schedules ADD COLUMN progress INTEGER NOT NULL DEFAULT 0;
UPDATE schedules SET status = 'done' WHERE done = 1;
CREATE TABLE IF NOT EXISTS schedule_notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  schedule_id INTEGER NOT NULL REFERENCES schedules(id) ON DELETE CASCADE,
  kind TEXT NOT NULL DEFAULT 'note',
  body TEXT NOT NULL DEFAULT '',
  progress INTEGER,
  from_date TEXT,
  to_date TEXT,
  created_by TEXT NOT NULL DEFAULT 'web',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_notes_schedule ON schedule_notes(schedule_id, created_at);
-- 예전 "완료 내용"을 진행 메모 기록으로 옮긴다 (원래 칸은 지우지 않고 남겨 둔다)
INSERT INTO schedule_notes (schedule_id, kind, body, created_by, created_at)
  SELECT id, 'import', done_note, created_by, COALESCE(done_at, updated_at) FROM schedules WHERE done_note != '';
-- 세부 일정을 이미 일부 체크한 일정은 '진행 중'으로
UPDATE schedules SET status = 'doing' WHERE done = 0 AND status = 'todo' AND id IN (SELECT schedule_id FROM schedule_items WHERE done = 1);
