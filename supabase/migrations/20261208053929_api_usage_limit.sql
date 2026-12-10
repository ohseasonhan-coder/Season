CREATE TABLE IF NOT EXISTS public.api_usage (
  user_id   uuid        NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  endpoint  text        NOT NULL,
  day       date        NOT NULL DEFAULT (now() AT TIME ZONE 'Asia/Seoul')::date,
  count     integer     NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, endpoint, day)
);

ALTER TABLE public.api_usage ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own api usage" ON public.api_usage;
CREATE POLICY "Users can view own api usage"
  ON public.api_usage FOR SELECT
  USING (auth.uid() = user_id);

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