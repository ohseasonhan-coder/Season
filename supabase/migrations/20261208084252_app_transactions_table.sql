CREATE TABLE IF NOT EXISTS public.app_transactions (
  user_id    uuid        NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  id         text        NOT NULL CHECK (length(id) BETWEEN 1 AND 100),
  date       date        NULL,
  data       jsonb       NOT NULL CHECK (pg_column_size(data) <= 20000),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, id)
);

CREATE INDEX IF NOT EXISTS app_transactions_user_date_idx
  ON public.app_transactions (user_id, date DESC);

ALTER TABLE public.app_transactions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users manage own transactions" ON public.app_transactions;
CREATE POLICY "Users manage own transactions"
  ON public.app_transactions FOR ALL
  TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

REVOKE ALL ON public.app_transactions FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.app_transactions TO authenticated;