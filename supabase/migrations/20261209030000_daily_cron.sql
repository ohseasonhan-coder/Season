-- 매 정시 서버 작업 예약 (daily-digest가 사용자마다 정한 알림 시각에 처리, 기본 21시·한국 시간)
-- SQL 편집기로 실행해 이력이 없던 것을 현재 상태(매 정시) 그대로 기록. 비밀값은 DB 안에서만 읽음
SELECT cron.unschedule(jobid) FROM cron.job WHERE jobname = 'season-daily-digest';

SELECT cron.schedule(
  'season-daily-digest',
  '0 * * * *',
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
