-- 기준선: 처음부터 있던 설정·계좌·자산 저장 표 (SQL 편집기로 만들어 이력이 없던 것을 현재 DB 상태 그대로 기록)
-- 이미 있는 DB에서는 아무것도 바뀌지 않음 (if not exists / drop-create policy)
create table if not exists public.asset_app_profiles (
  user_id    uuid primary key references auth.users(id),
  data       jsonb,
  updated_at timestamptz default now()
);
alter table public.asset_app_profiles enable row level security;
drop policy if exists "users can manage own data" on public.asset_app_profiles;
create policy "users can manage own data" on public.asset_app_profiles
  for all using (auth.uid() = user_id);
