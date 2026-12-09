-- ============================================================
-- Season CFO — 매일 21시(한국 시간) 서버 작업 예약
-- daily-digest 함수 배포 후 실행. 비밀값은 DB 안에서만 읽음(어디에도 출력 안 함)
-- pg_cron은 UTC 기준 → 12:00 UTC = 21:00 KST
-- ============================================================

SELECT cron.unschedule(jobid) FROM cron.job WHERE jobname = 'season-daily-digest';

SELECT cron.schedule(
  'season-daily-digest',
  '0 12 * * *',
  $job$
  SELECT net.http_post(
    url := 'https://kdsoaeirypiihcatcqmg.supabase.co/functions/v1/daily-digest',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (SELECT value FROM private.app_secrets WHERE name = 'cron_secret')
    ),
    body := '{"mode":"run"}'::jsonb,
    timeout_milliseconds := 120000
  );
  $job$
);

-- 확인
-- SELECT jobname, schedule, active FROM cron.job;
-- 최근 실행 결과: SELECT status_code, content FROM net._http_response ORDER BY created DESC LIMIT 5;
