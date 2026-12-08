-- ============================================================
-- Season CFO — 서버 API 사용량 제한 (영수증 OCR 등 비용 발생 API)
-- Supabase Dashboard > SQL Editor 에 전체 붙여넣고 실행 (여러 번 실행해도 안전)
-- ============================================================

-- 1. 사용자·API·날짜별 호출 횟수
CREATE TABLE IF NOT EXISTS public.api_usage (
  user_id   uuid        NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  endpoint  text        NOT NULL,
  day       date        NOT NULL DEFAULT (now() AT TIME ZONE 'Asia/Seoul')::date,
  count     integer     NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, endpoint, day)
);

-- 2. RLS: 본인 사용량만 조회 가능, 직접 수정은 불가 (아래 함수로만 증가)
ALTER TABLE public.api_usage ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own api usage" ON public.api_usage;
CREATE POLICY "Users can view own api usage"
  ON public.api_usage FOR SELECT
  USING (auth.uid() = user_id);

-- 3. 호출 1회 차감 함수
--    오늘 사용량이 p_limit 미만이면 +1 하고 {allowed:true, used, limit} 반환
--    이미 한도면 증가 없이 {allowed:false, ...} 반환
--    로그인 토큰의 사용자(auth.uid())로만 동작 → 다른 사람 횟수 조작 불가
CREATE OR REPLACE FUNCTION public.consume_api_quota(p_endpoint text, p_limit integer)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid   uuid := auth.uid();
  v_day   date := (now() AT TIME ZONE 'Asia/Seoul')::date;
  v_count integer;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('allowed', false, 'reason', 'not_authenticated');
  END IF;
  IF p_endpoint IS NULL OR length(p_endpoint) > 50 OR p_limit IS NULL OR p_limit < 1 OR p_limit > 1000 THEN
    RETURN jsonb_build_object('allowed', false, 'reason', 'bad_request');
  END IF;

  INSERT INTO public.api_usage (user_id, endpoint, day, count)
  VALUES (v_uid, p_endpoint, v_day, 1)
  ON CONFLICT (user_id, endpoint, day)
  DO UPDATE SET count = api_usage.count + 1, updated_at = now()
  WHERE api_usage.count < p_limit
  RETURNING count INTO v_count;

  IF v_count IS NULL THEN
    SELECT count INTO v_count FROM public.api_usage
     WHERE user_id = v_uid AND endpoint = p_endpoint AND day = v_day;
    RETURN jsonb_build_object('allowed', false, 'reason', 'limit_reached', 'used', v_count, 'limit', p_limit);
  END IF;

  RETURN jsonb_build_object('allowed', true, 'used', v_count, 'limit', p_limit);
END;
$$;

REVOKE ALL ON FUNCTION public.consume_api_quota(text, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.consume_api_quota(text, integer) TO authenticated;

-- 4. 확인용
SELECT 'api_usage ready' AS status,
       (SELECT rowsecurity FROM pg_tables WHERE tablename = 'api_usage') AS rls_enabled;
