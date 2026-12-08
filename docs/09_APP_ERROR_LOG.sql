-- ============================================================
-- Season CFO — 운영 중 오류 수집 (app_errors)
-- 브라우저에서 난 오류를 저장. 앱에서는 "쓰기만" 가능하고 읽기는 불가.
-- 확인: Supabase 대시보드 > Table Editor > app_errors
-- 여러 번 실행해도 안전
-- ============================================================

CREATE TABLE IF NOT EXISTS public.app_errors (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  created_at  timestamptz NOT NULL DEFAULT now(),
  user_id     uuid NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  kind        text NOT NULL CHECK (kind IN ('error','unhandledrejection','render')),
  message     text NOT NULL CHECK (length(message) <= 500),
  stack       text NULL     CHECK (stack IS NULL OR length(stack) <= 4000),
  path        text NULL     CHECK (path IS NULL OR length(path) <= 200),
  tab         text NULL     CHECK (tab IS NULL OR length(tab) <= 50),
  build       text NULL     CHECK (build IS NULL OR length(build) <= 100),
  user_agent  text NULL     CHECK (user_agent IS NULL OR length(user_agent) <= 300)
);

CREATE INDEX IF NOT EXISTS app_errors_created_at_idx ON public.app_errors (created_at DESC);

ALTER TABLE public.app_errors ENABLE ROW LEVEL SECURITY;

-- 쓰기만 허용 (로그인 안 한 사용자도 가능, 단 남의 user_id로는 못 씀)
DROP POLICY IF EXISTS "Anyone can report errors" ON public.app_errors;
CREATE POLICY "Anyone can report errors"
  ON public.app_errors FOR INSERT
  TO anon, authenticated
  WITH CHECK (user_id IS NULL OR user_id = auth.uid());

-- 읽기·수정·삭제 정책 없음 → 앱에서는 불가 (대시보드에서만 조회)
REVOKE SELECT, UPDATE, DELETE ON public.app_errors FROM anon, authenticated;
GRANT INSERT ON public.app_errors TO anon, authenticated;

-- 최근 오류 요약 보기 (대시보드 SQL Editor에서 실행)
-- SELECT date_trunc('day', created_at) AS day, message, count(*), max(build) AS build
--   FROM public.app_errors
--  WHERE created_at > now() - interval '7 days'
--  GROUP BY 1, 2 ORDER BY 1 DESC, 3 DESC;
