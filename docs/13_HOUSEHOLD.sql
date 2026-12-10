-- Season CFO — 가족과 함께 보기 (대표 사용자가 가족마다 볼 수 있는 범위·입력 권한을 정함)
--
-- 권한(perms, jsonb) — 앱의 src/household.js와 같은 규칙
--   tx      거래: summary(합계만) | view(거래 보기) | add(보기 + 입력, 본인이 입력한 것만 수정) | edit(보기 + 입력·수정·삭제)
--   budget  예산·월말 예상           (true/false)
--   cards   카드값·할부 (거래 보기 이상일 때만)
--   assets  자산·부채
--   invest  투자·포트폴리오
--   goals   목표 자금
-- 초대: 대표가 코드를 만들고(7일 유효, 한 번만 사용) 가족이 입력하면 참여. 서버에는 코드의 해시만 저장
-- 공유 가계부 읽기: get_shared_book() 이 권한에 맞는 항목만 골라서 돌려줌 (연동 토큰·알림 설정·학습 규칙 등은 절대 포함 안 함)
-- 거래: app_transactions 에 권한별 정책 추가 (가족이 입력한 거래는 대표 계정의 행으로 저장 → 대표 앱이 동기화로 받음)

-- ── 테이블 ──────────────────────────────────────────────────────────────────
create table if not exists public.household_members (
  owner_id     uuid not null references auth.users(id) on delete cascade,
  member_id    uuid not null references auth.users(id) on delete cascade,
  member_label text not null default '',      -- 대표가 부르는 이름 (예: 아내)
  owner_label  text not null default '',      -- 가족에게 보이는 대표 이름 (예: 승훈)
  perms        jsonb not null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  primary key (owner_id, member_id),
  check (owner_id <> member_id)
);
create index if not exists household_members_member_idx on public.household_members (member_id);

create table if not exists public.household_invites (
  code_hash    text primary key,
  owner_id     uuid not null references auth.users(id) on delete cascade,
  perms        jsonb not null,
  member_label text not null default '',
  owner_label  text not null default '',
  expires_at   timestamptz not null,
  used_by      uuid references auth.users(id) on delete set null,
  used_at      timestamptz,
  created_at   timestamptz not null default now()
);
create index if not exists household_invites_owner_idx on public.household_invites (owner_id);

alter table public.household_members enable row level security;
alter table public.household_invites enable row level security;

drop policy if exists "household members visible to both" on public.household_members;
create policy "household members visible to both" on public.household_members
  for select to authenticated using ((select auth.uid()) in (owner_id, member_id));
drop policy if exists "owner updates member" on public.household_members;
create policy "owner updates member" on public.household_members
  for update to authenticated using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id);
drop policy if exists "owner removes or member leaves" on public.household_members;
create policy "owner removes or member leaves" on public.household_members
  for delete to authenticated using ((select auth.uid()) in (owner_id, member_id));

drop policy if exists "owner sees own invites" on public.household_invites;
create policy "owner sees own invites" on public.household_invites
  for select to authenticated using ((select auth.uid()) = owner_id);
drop policy if exists "owner cancels own invites" on public.household_invites;
create policy "owner cancels own invites" on public.household_invites
  for delete to authenticated using ((select auth.uid()) = owner_id);

-- ── 권한 정리 (모르는 키 제거, 잘못된 값은 안전한 쪽으로) ─────────────────────
create or replace function public.household_clean_perms(p jsonb)
returns jsonb language sql immutable set search_path = '' as $$
  select jsonb_build_object(
    'tx',     case when p->>'tx' in ('summary','view','add','edit') then p->>'tx' else 'summary' end,
    'budget', coalesce(p->'budget' = 'true'::jsonb, false),
    'cards',  coalesce(p->'cards' = 'true'::jsonb, false) and coalesce(p->>'tx','') in ('view','add','edit'),
    'assets', coalesce(p->'assets' = 'true'::jsonb, false),
    'invest', coalesce(p->'invest' = 'true'::jsonb, false),
    'goals',  coalesce(p->'goals' = 'true'::jsonb, false)
  );
$$;

-- 지금 로그인한 사람이 p_owner 가계부에 가진 권한 (없으면 null)
create or replace function public.household_perm(p_owner uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select m.perms from public.household_members m where m.owner_id = p_owner and m.member_id = (select auth.uid());
$$;

-- ── 초대 ────────────────────────────────────────────────────────────────────
-- 반환: 초대 코드(예: K7QM-2XRP-9D) — 대표 화면에만 한 번 보여주고 서버엔 해시만 저장
create or replace function public.create_household_invite(p_perms jsonb, p_member_label text default '', p_owner_label text default '')
returns text language plpgsql volatile security definer set search_path = '' as $$
declare
  uid uuid := (select auth.uid());
  alphabet text := '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  raw bytea;
  code text := '';
  i int;
begin
  if uid is null then raise exception '로그인이 필요합니다'; end if;
  if (select count(*) from public.household_invites where owner_id = uid and used_by is null and expires_at > now()) >= 10 then
    raise exception '사용하지 않은 초대가 너무 많아요. 안 쓰는 초대를 지운 뒤 다시 만들어 주세요';
  end if;
  if (select count(*) from public.household_members where owner_id = uid) >= 10 then
    raise exception '가족은 10명까지 함께 볼 수 있어요';
  end if;
  raw := extensions.gen_random_bytes(10);
  for i in 0..9 loop
    code := code || substr(alphabet, (get_byte(raw, i) % 32) + 1, 1);
    if i in (3, 7) then code := code || '-'; end if;
  end loop;
  insert into public.household_invites (code_hash, owner_id, perms, member_label, owner_label, expires_at)
  values (encode(extensions.digest(replace(code, '-', ''), 'sha256'), 'hex'), uid, public.household_clean_perms(p_perms),
          left(coalesce(p_member_label, ''), 20), left(coalesce(p_owner_label, ''), 20), now() + interval '7 days');
  return code;
end;
$$;

-- 가족이 코드 입력 → 참여 (같은 대표에게 다시 참여하면 권한만 새 초대 것으로)
create or replace function public.accept_household_invite(p_code text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  uid uuid := (select auth.uid());
  inv public.household_invites%rowtype;
  clean text := upper(regexp_replace(coalesce(p_code, ''), '[^0-9A-Za-z]', '', 'g'));
begin
  if uid is null then raise exception '로그인이 필요합니다'; end if;
  select * into inv from public.household_invites
   where code_hash = encode(extensions.digest(clean, 'sha256'), 'hex') for update;
  if not found or inv.used_by is not null or inv.expires_at < now() then
    raise exception '초대 코드가 맞지 않거나 이미 쓰였거나 기간(7일)이 지났어요';
  end if;
  if inv.owner_id = uid then raise exception '내가 만든 초대 코드예요. 가족 계정에서 입력해 주세요'; end if;
  insert into public.household_members (owner_id, member_id, member_label, owner_label, perms)
  values (inv.owner_id, uid, inv.member_label, inv.owner_label, inv.perms)
  on conflict (owner_id, member_id) do update set perms = excluded.perms, member_label = excluded.member_label,
    owner_label = excluded.owner_label, updated_at = now();
  update public.household_invites set used_by = uid, used_at = now() where code_hash = inv.code_hash;
  return jsonb_build_object('owner_id', inv.owner_id, 'owner_label', inv.owner_label, 'perms', inv.perms);
end;
$$;

-- 대표가 권한·이름 바꾸기 (perms는 항상 정리해서 저장)
create or replace function public.update_household_member(p_member uuid, p_perms jsonb, p_member_label text default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare r public.household_members%rowtype;
begin
  update public.household_members
     set perms = public.household_clean_perms(p_perms),
         member_label = coalesce(left(p_member_label, 20), member_label),
         updated_at = now()
   where owner_id = (select auth.uid()) and member_id = p_member
  returning * into r;
  if not found then raise exception '가족을 찾을 수 없어요'; end if;
  return r.perms;
end;
$$;

-- 금액 문자열 → 숫자 ("12,000" → 12000, 이상한 값 → 0)
create or replace function public.household_num(v text)
returns numeric language sql immutable set search_path = '' as $$
  select case when regexp_replace(coalesce(v, ''), '[, ]', '', 'g') ~ '^-?[0-9]+(\.[0-9]+)?$'
              then regexp_replace(v, '[, ]', '', 'g')::numeric else 0 end;
$$;

-- ── 공유 가계부 읽기 ──────────────────────────────────────────────────────────
create or replace function public.get_shared_book(p_owner uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  m public.household_members%rowtype;
  d jsonb;
  s jsonb;
  tx text;
  res jsonb;
  cur_month text := to_char(now() at time zone 'Asia/Seoul', 'YYYY-MM');
begin
  select * into m from public.household_members where owner_id = p_owner and member_id = (select auth.uid());
  if not found then raise exception '이 가계부를 볼 권한이 없어요'; end if;
  select data into d from public.asset_app_profiles where user_id = p_owner;
  d := coalesce(d, '{}'::jsonb);
  s := coalesce(d->'settings', '{}'::jsonb);
  tx := m.perms->>'tx';

  res := jsonb_build_object('owner_id', p_owner, 'owner_label', m.owner_label, 'member_label', m.member_label, 'perms', m.perms);

  -- 계좌: 입력할 때 고를 이름, 카드값 계산용 결제일 (잔액·메모·소유자 등은 빼고)
  if tx in ('add', 'edit') or coalesce(m.perms->'cards' = 'true'::jsonb, false) then
    res := res || jsonb_build_object('accounts', coalesce((
      select jsonb_agg(jsonb_build_object('name', a->>'name', 'type', a->>'type', 'active', coalesce(a->'active', 'true'::jsonb),
                                          'payDay', a->'payDay', 'cycleStart', a->'cycleStart', 'payAccount', a->>'payAccount'))
        from jsonb_array_elements(case when jsonb_typeof(d->'accounts') = 'array' then d->'accounts' else '[]'::jsonb end) a), '[]'::jsonb));
  end if;
  if tx in ('add', 'edit') then
    res := res || jsonb_build_object('categories', coalesce(d->'categories', '{}'::jsonb));
  end if;
  if coalesce(m.perms->'budget' = 'true'::jsonb, false) then
    res := res || jsonb_build_object('budgets', coalesce(d->'budgets', '[]'::jsonb),
      'fixedRules', coalesce((
        select jsonb_agg(jsonb_build_object('id', r->>'id', 'name', r->>'name', 'content', r->>'content', 'type', r->>'type',
                                            'amount', r->'amount', 'day', r->'day', 'cat1', r->>'cat1', 'active', r->'active', 'skipAuto', r->'skipAuto'))
          from jsonb_array_elements(case when jsonb_typeof(s->'fixedTransactionRules') = 'array' then s->'fixedTransactionRules' else '[]'::jsonb end) r), '[]'::jsonb));
  end if;
  if coalesce(m.perms->'assets' = 'true'::jsonb, false) then
    res := res || jsonb_build_object('assets', coalesce(d->'assets', '[]'::jsonb));
  end if;
  if coalesce(m.perms->'invest' = 'true'::jsonb, false) then
    res := res || jsonb_build_object('portfolio', coalesce(d->'portfolio', '[]'::jsonb),
      'fx', jsonb_build_object('fxUsdKrw', s->'fxUsdKrw', 'fxJpyKrw', s->'fxJpyKrw', 'fxEurKrw', s->'fxEurKrw', 'fxCnyKrw', s->'fxCnyKrw'));
  end if;
  if coalesce(m.perms->'goals' = 'true'::jsonb, false) then
    res := res || jsonb_build_object('events', coalesce(d->'events', '[]'::jsonb), 'currentAge', s->'currentAge');
  end if;

  -- 합계만: 최근 6개월 월별 수입·지출 + 이번 달·지난달 항목별 지출 (거래 한 건 한 건은 보내지 않음)
  if tx = 'summary' then
    res := res || jsonb_build_object('summary', jsonb_build_object(
      'month', cur_month,
      'months', coalesce((
        select jsonb_agg(jsonb_build_object('month', mo, 'income', inc, 'expense', exp) order by mo)
          from (select left(t.data->>'date', 7) mo,
                       sum(case when t.data->>'type' = '수입' then public.household_num(t.data->>'amount') else 0 end) inc,
                       sum(case when t.data->>'type' = '지출' then public.household_num(t.data->>'amount') else 0 end) exp
                  from public.app_transactions t
                 where t.user_id = p_owner and left(t.data->>'date', 7) >= to_char((now() at time zone 'Asia/Seoul') - interval '5 months', 'YYYY-MM')
                   and left(t.data->>'date', 7) <= cur_month
                 group by 1) x), '[]'::jsonb),
      'byCat', coalesce((
        select jsonb_agg(jsonb_build_object('month', mo, 'cat1', c, 'amount', amt))
          from (select left(t.data->>'date', 7) mo, coalesce(nullif(t.data->>'cat1', ''), '기타') c,
                       sum(public.household_num(t.data->>'amount')) amt
                  from public.app_transactions t
                 where t.user_id = p_owner and t.data->>'type' = '지출'
                   and left(t.data->>'date', 7) in (cur_month, to_char((now() at time zone 'Asia/Seoul') - interval '1 month', 'YYYY-MM'))
                 group by 1, 2) y), '[]'::jsonb)
    ));
  end if;
  return res;
end;
$$;

-- 내 가계부를 함께 보는 가족 수·참여한 가계부 수 (화면 표시용은 테이블 select로 충분하므로 함수 없음)

-- ── 거래 공유 정책 (기존 '본인 거래' 정책과 OR로 적용) ─────────────────────────
drop policy if exists "household members read shared transactions" on public.app_transactions;
create policy "household members read shared transactions" on public.app_transactions
  for select to authenticated using (
    exists (select 1 from public.household_members m
             where m.owner_id = app_transactions.user_id and m.member_id = (select auth.uid())
               and m.perms->>'tx' in ('view', 'add', 'edit')));

drop policy if exists "household members add shared transactions" on public.app_transactions;
create policy "household members add shared transactions" on public.app_transactions
  for insert to authenticated with check (
    (data->>'addedBy') = (select auth.uid())::text
    and exists (select 1 from public.household_members m
                 where m.owner_id = app_transactions.user_id and m.member_id = (select auth.uid())
                   and m.perms->>'tx' in ('add', 'edit')));

-- 수정: edit 권한이면 모든 거래, add 권한이면 본인이 입력한 거래만
drop policy if exists "household members edit shared transactions" on public.app_transactions;
create policy "household members edit shared transactions" on public.app_transactions
  for update to authenticated
  using (exists (select 1 from public.household_members m
                  where m.owner_id = app_transactions.user_id and m.member_id = (select auth.uid())
                    and (m.perms->>'tx' = 'edit' or (m.perms->>'tx' = 'add' and app_transactions.data->>'addedBy' = (select auth.uid())::text))))
  with check (exists (select 1 from public.household_members m
                  where m.owner_id = app_transactions.user_id and m.member_id = (select auth.uid())
                    and (m.perms->>'tx' = 'edit' or (m.perms->>'tx' = 'add' and app_transactions.data->>'addedBy' = (select auth.uid())::text))));

drop policy if exists "household members delete shared transactions" on public.app_transactions;
create policy "household members delete shared transactions" on public.app_transactions
  for delete to authenticated using (
    exists (select 1 from public.household_members m
             where m.owner_id = app_transactions.user_id and m.member_id = (select auth.uid())
               and (m.perms->>'tx' = 'edit' or (m.perms->>'tx' = 'add' and app_transactions.data->>'addedBy' = (select auth.uid())::text))));

-- 함수 실행 권한: 로그인한 사용자만 (익명 X)
revoke all on function public.create_household_invite(jsonb, text, text) from public, anon;
revoke all on function public.accept_household_invite(text) from public, anon;
revoke all on function public.update_household_member(uuid, jsonb, text) from public, anon;
revoke all on function public.get_shared_book(uuid) from public, anon;
revoke all on function public.household_perm(uuid) from public, anon;
grant execute on function public.create_household_invite(jsonb, text, text) to authenticated;
grant execute on function public.accept_household_invite(text) to authenticated;
grant execute on function public.update_household_member(uuid, jsonb, text) to authenticated;
grant execute on function public.get_shared_book(uuid) to authenticated;
grant execute on function public.household_perm(uuid) to authenticated;
