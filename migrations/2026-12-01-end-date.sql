-- 일정 끝날짜 (기존 DB용, 한 번만 실행)
ALTER TABLE schedules ADD COLUMN end_date TEXT;
