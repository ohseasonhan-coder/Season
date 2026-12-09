-- ============================================================
-- Season CFO — 앱을 닫아도 도는 자동화
--   · 휴대폰 알림(Web Push) 구독       push_subscriptions
--   · 보낸 알림 기록(중복 방지)         notification_log
--   · 아이폰 단축어 문자 연동 토큰      sms_ingest_tokens
--   · 서버 전용 비밀값(VAPID 키 등)     private.app_secrets  (앱에서 접근 불가)
-- 서버 함수: supabase/functions/daily-digest, supabase/functions/sms-ingest
-- 예약 실행(매일 21시 KST)은 docs/12_DAILY_CRON.sql
-- 여러 번 실행해도 안전
-- ============================================================

CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS pg_cron;

-- ── 서버 전용 비밀값 ─────────────────────────────────────────────────────────
CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC, anon, authenticated;
CREATE TABLE IF NOT EXISTS private.app_secrets (
  name  text PRIMARY KEY,
  value text NOT NULL
);
-- 예약 실행이 서버 함수를 부를 때 쓰는 비밀값 (생성만 하고 어디에도 출력하지 않음)
INSERT INTO private.app_secrets(name, value)
VALUES ('cron_secret', encode(extensions.gen_random_bytes(32), 'hex'))
ON CONFLICT (name) DO NOTHING;

CREATE OR REPLACE FUNCTION public.get_app_secret(p_name text)
RETURNS text LANGUAGE sql SECURITY DEFINER SET search_path = '' AS
$$ SELECT value FROM private.app_secrets WHERE name = p_name $$;

CREATE OR REPLACE FUNCTION public.set_app_secret_if_absent(p_name text, p_value text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  INSERT INTO private.app_secrets(name, value) VALUES (p_name, p_value) ON CONFLICT (name) DO NOTHING;
  RETURN (SELECT value FROM private.app_secrets WHERE name = p_name);
END $$;

REVOKE ALL ON FUNCTION public.get_app_secret(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.set_app_secret_if_absent(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_app_secret(text) TO service_role;
GRANT EXECUTE ON FUNCTION public.set_app_secret_if_absent(text, text) TO service_role;

-- 앱이 알림 구독할 때 필요한 공개키만 공개 (비밀키는 노출 안 됨)
CREATE OR REPLACE FUNCTION public.get_vapid_public_key()
RETURNS text LANGUAGE sql SECURITY DEFINER SET search_path = '' AS
$$ SELECT (value::jsonb)->>'publicKey' FROM private.app_secrets WHERE name = 'vapid' $$;
REVOKE ALL ON FUNCTION public.get_vapid_public_key() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_vapid_public_key() TO authenticated;

-- ── 알림 구독 ────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.push_subscriptions (
  endpoint     text PRIMARY KEY CHECK (endpoint LIKE 'https://%' AND length(endpoint) <= 1000),
  user_id      uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  p256dh       text NOT NULL CHECK (length(p256dh) <= 200),
  auth         text NOT NULL CHECK (length(auth) <= 100),
  user_agent   text NULL CHECK (user_agent IS NULL OR length(user_agent) <= 300),
  created_at   timestamptz NOT NULL DEFAULT now(),
  last_sent_at timestamptz NULL,
  fail_count   integer NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS push_subscriptions_user_idx ON public.push_subscriptions(user_id);
ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users view own push subscriptions" ON public.push_subscriptions;
CREATE POLICY "Users view own push subscriptions" ON public.push_subscriptions
  FOR SELECT TO authenticated USING (auth.uid() = user_id);
REVOKE ALL ON public.push_subscriptions FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.push_subscriptions FROM authenticated;
GRANT SELECT ON public.push_subscriptions TO authenticated;

-- 구독 저장/해제는 함수로만 (같은 기기를 다른 계정으로 다시 구독하는 경우 처리)
CREATE OR REPLACE FUNCTION public.save_push_subscription(p_endpoint text, p_p256dh text, p_auth text, p_user_agent text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'not authenticated'; END IF;
  DELETE FROM public.push_subscriptions WHERE endpoint = p_endpoint;
  INSERT INTO public.push_subscriptions(endpoint, user_id, p256dh, auth, user_agent)
  VALUES (p_endpoint, auth.uid(), p_p256dh, p_auth, left(p_user_agent, 300));
END $$;
CREATE OR REPLACE FUNCTION public.delete_push_subscription(p_endpoint text)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = '' AS
$$ DELETE FROM public.push_subscriptions WHERE endpoint = p_endpoint AND user_id = auth.uid() $$;
REVOKE ALL ON FUNCTION public.save_push_subscription(text, text, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.delete_push_subscription(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_push_subscription(text, text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.delete_push_subscription(text) TO authenticated;

-- ── 보낸 알림 기록 (서버 전용) ───────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.notification_log (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  key     text NOT NULL CHECK (length(key) <= 200),
  sent_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, key)
);
ALTER TABLE public.notification_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.notification_log FROM anon, authenticated;

-- ── 아이폰 단축어 문자 연동 토큰 ─────────────────────────────────────────────
-- 토큰 원문은 저장하지 않고 해시만 저장. 원문은 발급할 때 한 번만 보여줌
CREATE TABLE IF NOT EXISTS public.sms_ingest_tokens (
  user_id      uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  token_hash   text NOT NULL UNIQUE,
  created_at   timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz NULL,
  day          date NULL,
  day_count    integer NOT NULL DEFAULT 0,
  total_count  integer NOT NULL DEFAULT 0
);
ALTER TABLE public.sms_ingest_tokens ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.sms_ingest_tokens FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.create_sms_token()
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_token text;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'not authenticated'; END IF;
  v_token := 'sst_' || encode(extensions.gen_random_bytes(24), 'hex');
  INSERT INTO public.sms_ingest_tokens(user_id, token_hash)
  VALUES (auth.uid(), encode(extensions.digest(v_token, 'sha256'), 'hex'))
  ON CONFLICT (user_id) DO UPDATE SET token_hash = EXCLUDED.token_hash, created_at = now(),
    last_used_at = NULL, day = NULL, day_count = 0, total_count = 0;
  RETURN v_token;   -- 이전 토큰은 이 순간 무효
END $$;
CREATE OR REPLACE FUNCTION public.revoke_sms_token()
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = '' AS
$$ DELETE FROM public.sms_ingest_tokens WHERE user_id = auth.uid() $$;
CREATE OR REPLACE FUNCTION public.sms_token_status()
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path = '' AS
$$ SELECT jsonb_build_object('created_at', created_at, 'last_used_at', last_used_at, 'total_count', total_count)
   FROM public.sms_ingest_tokens WHERE user_id = auth.uid() $$;
REVOKE ALL ON FUNCTION public.create_sms_token() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.revoke_sms_token() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.sms_token_status() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_sms_token() TO authenticated;
GRANT EXECUTE ON FUNCTION public.revoke_sms_token() TO authenticated;
GRANT EXECUTE ON FUNCTION public.sms_token_status() TO authenticated;
