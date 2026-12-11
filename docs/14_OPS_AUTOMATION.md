# 배포·DB 변경 자동화

## 서버 함수 자동 배포
- main에 push → CI 점검이 모두 통과하고 `supabase/functions/` 또는 `supabase/config.toml`이 바뀌었으면
  `daily-digest`, `sms-ingest`를 자동 배포하고, 잘못된 요청이 401로 거절되는지 확인합니다.
- GitHub → Actions → CI → "Run workflow"로 수동 실행하면 변경이 없어도 배포합니다.
- 필요한 것: 저장소 Settings → Secrets and variables → Actions → `SUPABASE_ACCESS_TOKEN`
  (Supabase 대시보드 → Account → Access Tokens에서 발급). 없으면 배포 단계만 건너뜁니다.

## DB 변경 (supabase/migrations)
- 실제 DB 이력과 같은 내용의 파일이 들어 있습니다. 반영된 파일은 고치거나 지우지 마세요.
- 새 변경: `supabase/migrations/<YYYYMMDDHHMMSS>_<이름>.sql` 파일을 추가하고 DB에 반영한 뒤
  `scripts/check-migrations.mjs`의 `APPLIED` 목록에 버전을 추가합니다. CI가 규칙을 점검합니다.
- `docs/*.sql`은 설명이 붙은 참고용 원본입니다.

## 화면 클릭 시험
- `scripts/ui-test.mjs` — 정기결제·카드값·할부·알림 시간·가족 공유(가짜 서버)를 실제로 눌러 봅니다.
- 날짜를 2026-12-10(한국 시간)으로 고정해 언제 돌려도 결과가 같습니다. 실행 방법은 파일 맨 위 주석 참고.

## 서버 자동 백업
- 매일 04:07(한국)에 `private.daily_backups`에 사용자별 설정+거래를 저장하고 14일 보관합니다 (pg_cron `season-daily-backup`).
- 앱: 설정 → 백업·데이터 → "서버 자동 백업"에서 날짜별 내려받기·되돌리기 (본인 백업만 조회 가능).

## 운영자 알림
- 매일 09시 daily-digest가 최근 24시간 앱 오류(app_errors)·예약 작업 실패·오늘 백업 누락을 확인하고,
  문제가 있을 때만 `admin_user_ids`(private.app_secrets)에 적힌 계정의 휴대폰으로 알림을 보냅니다 (하루 1번).

## 매일 서버 상태 점검 (`.github/workflows/health.yml`)
- 매일 09:17 사이트·sms-ingest·daily-digest가 살아 있는지 확인합니다. 실패하면 GitHub가 메일로 알려 줍니다.

## 의존성 자동 업데이트 (`.github/dependabot.yml`)
- 매주 월요일 npm 패키지 업데이트 PR(작은 업데이트는 하나로 묶음), 매달 GitHub Actions 업데이트 PR. CI가 자동 검증합니다.

## 접근성 점검 (`scripts/a11y-test.mjs`)
- 44개 화면(데스크톱·모바일 × 어두운·밝은 테마)에서 글자 대비·라벨·버튼 이름 등 심각·중대 문제가 없어야 CI가 통과합니다.
