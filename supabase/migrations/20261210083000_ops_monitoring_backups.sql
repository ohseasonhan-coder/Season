-- 운영 자동화: 매일 서버 자동 백업(14일 보관) + 운영자에게 보낼 하루 점검 보고
-- 1) private.daily_backups: 매일 04:00(한국) 사용자별 설정+거래 스냅샷, 14일 지나면 삭제
-- 2) list_my_backups / get_my_backup: 로그인한 본인 백업만 조회 (앱 '백업·데이터'에서 내려받기·되돌리기)
-- 3) ops_daily_report: 최근 24시간 앱 오류·예약 작업 실패 수 (서버 함수 전용, 운영자 알림에 사용)

create table if not exists private.daily_backups (
  user_id      uuid not null references auth.users(id) on delete cascade,
  day          date not null,
  profile      jsonb,
  transactions jsonb not null default '[]'::jsonb,
  tx_count     integer not null default 0,
  bytes        integer not null default 0,
  created_at   timestamptz not null default now(),
  primary key (user_id, day)
);
revoke all on private.daily_backups from public, anon, authenticated;

create or replace function private.take_daily_backups()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_day date := (now() at time zone 'Asia/Seoul')::date;
  v_count integer;
begin
  insert into private.daily_backups (user_id, day, profile, transactions, tx_count, bytes)
  select p.user_id, v_day, p.data,
         coalesce(t.txs, '[]'::jsonb), coalesce(t.cnt, 0),
         octet_length(coalesce(p.data::text, '')) + octet_length(coalesce(t.txs::text, ''))
    from public.asset_app_profiles p
    left join lateral (
      select jsonb_agg(x.data || jsonb_build_object('id', x.id) order by x.date, x.id) as txs, count(*)::int as cnt
        from public.app_transactions x where x.user_id = p.user_id
    ) t on true
  on conflict (user_id, day) do update
    set profile = excluded.profile, transactions = excluded.transactions,
        tx_count = excluded.tx_count, bytes = excluded.bytes, created_at = now();
  get diagnostics v_count = row_count;
  delete from private.daily_backups where day < v_day - 13;
  return v_count;
end;
$$;
revoke all on function private.take_daily_backups() from public, anon, authenticated;

create or replace function public.list_my_backups()
returns table (day date, tx_count integer, bytes integer, created_at timestamptz)
language sql
security definer
set search_path = ''
as $$
  select b.day, b.tx_count, b.bytes, b.created_at
    from private.daily_backups b
   where b.user_id = auth.uid()
   order by b.day desc
$$;
revoke all on function public.list_my_backups() from public, anon;
grant execute on function public.list_my_backups() to authenticated;

create or replace function public.get_my_backup(p_day date)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select coalesce(b.profile, '{}'::jsonb) || jsonb_build_object('transactions', b.transactions, 'backupDay', b.day)
    from private.daily_backups b
   where b.user_id = auth.uid() and b.day = p_day
$$;
revoke all on function public.get_my_backup(date) from public, anon;
grant execute on function public.get_my_backup(date) to authenticated;

create or replace function public.ops_daily_report()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_errors integer;
  v_top jsonb;
  v_cron_fail integer := 0;
  v_admins text;
  v_backups integer;
begin
  select count(*) into v_errors from public.app_errors where created_at > now() - interval '24 hours';
  select coalesce(jsonb_agg(jsonb_build_object('message', m, 'count', c) order by c desc), '[]'::jsonb) into v_top
    from (select left(message, 80) as m, count(*)::int as c from public.app_errors
           where created_at > now() - interval '24 hours' group by 1 order by 2 desc limit 3) s;
  begin
    select count(*) into v_cron_fail from cron.job_run_details
     where start_time > now() - interval '24 hours' and status not in ('succeeded', 'running', 'starting');
  exception when others then v_cron_fail := 0;
  end;
  select value into v_admins from private.app_secrets where name = 'admin_user_ids';
  select count(*) into v_backups from private.daily_backups where day = (now() at time zone 'Asia/Seoul')::date;
  return jsonb_build_object(
    'errors', v_errors, 'top', v_top, 'cronFailures', v_cron_fail, 'backupsToday', v_backups,
    'adminIds', coalesce(to_jsonb(string_to_array(nullif(v_admins, ''), ',')), '[]'::jsonb));
end;
$$;
revoke all on function public.ops_daily_report() from public, anon, authenticated;
grant execute on function public.ops_daily_report() to service_role;

-- 매일 04:00(한국) = 19:00 UTC 백업
select cron.unschedule(jobid) from cron.job where jobname = 'season-daily-backup';
select cron.schedule('season-daily-backup', '7 19 * * *', $job$ select private.take_daily_backups(); $job$);
