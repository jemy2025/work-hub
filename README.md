# Work Hub

개인용 프로젝트·일정·인수인계 관리 프로그램.

- 주소: https://work-hub.mylife2scool.workers.dev (Cloudflare gmail 계정)
- 일정표(가로: 프로젝트, 세로: 날짜), 프로젝트별 관리 화면(인수인계 카드·일정·사이트 링크), 공통 계정 화면(비밀번호는 저장하지 않음)
- 일정 지우기는 휴지통으로 가고 언제든 되살릴 수 있음. 세부 일정(체크리스트 + 선택 시간)
- 푸시 알림(정각 / 10분 전 / 1시간 전 / 하루 전, 시간 없는 일정은 그날 09:00 기준)
- 다른 Claude 세션용 MCP 커넥터: 일정 등록·조회·수정·완료, 프로젝트 생성, 인수인계 카드 읽기·갱신, 일정을 휴지통으로 보내기 (영구 삭제·계정 정보는 불가)

## 구성

| 부분 | 위치 | 설명 |
|---|---|---|
| 화면 | `public/` | 바닐라 JS PWA. 빌드할 때 Worker 안에 그대로 넣는다 |
| Worker 입구 | `src/worker.js` | `fetch`(화면·API·커넥터) + `scheduled`(매분 알림) |
| 서버 | `src/pages.js` | `/api/*`, `/mcp/<토큰>`, 정적 파일 |
| 커넥터 | `src/mcp.js` | MCP Streamable HTTP(상태 없음, JSON 응답) |
| 공통 로직 | `src/shared.js` | 일정 규칙, 알림 시각 계산(KST), 푸시 발송 |
| 로그인 | `src/auth.js` | 1인용 비밀번호(PBKDF2) + 세션 쿠키 |
| DB | `schema.sql` | Cloudflare D1 `work-hub-db` |

## 배포

Cloudflare 계정: `Mylife2scool@gmail.com's Account`. Worker `work-hub` 하나에 화면·API·커넥터·매분 알림(cron)이 모두 들어 있다.

```bash
./scripts/deploy.sh schema                                      # 테이블 생성 (다시 실행해도 안전)
SETUP_CODE=... VAPID_PRIVATE_KEY=... ./scripts/deploy.sh app    # Worker 업로드 + workers.dev + cron
```

기존 DB 변경 기록: `ALTER TABLE schedules ADD COLUMN deleted_at TEXT` (휴지통, 2026-11-29 적용), `migrations/` 폴더의 SQL (상태·진척율·메모 2026-11-29, 카테고리 2026-11-30 적용). `schedule_items` 표는 `deploy.sh schema`로 추가.

토큰 권한: Workers Scripts: Edit, D1: Edit. 비밀값(`SETUP_CODE`, `VAPID_PRIVATE_KEY`)은 저장소에 넣지 않는다.
`VAPID_PRIVATE_KEY`를 잃어버리면 새 키 쌍을 만들어 `VAPID_PUBLIC_KEY`도 바꾸고, 각 기기에서 알림을 다시 켜야 한다.

## 로컬 실행

```bash
npm install
node build.mjs
npx wrangler d1 execute work-hub-db --local --file schema.sql
npx wrangler dev   # .dev.vars 에 SETUP_CODE, VAPID_PRIVATE_KEY 필요
```
