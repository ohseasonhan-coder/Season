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

DROP POLICY IF EXISTS "Anyone can report errors" ON public.app_errors;
CREATE POLICY "Anyone can report errors"
  ON public.app_errors FOR INSERT
  TO anon, authenticated
  WITH CHECK (user_id IS NULL OR user_id = auth.uid());

REVOKE SELECT, UPDATE, DELETE ON public.app_errors FROM anon, authenticated;
GRANT INSERT ON public.app_errors TO anon, authenticated;