-- ============================================================
-- Season CFO — 거래내역 별도 테이블 (거래 1건 = 1행)
-- 이전: asset_app_profiles.data 안에 모든 거래를 JSON 하나로 저장 → 매번 통째로 덮어씀
-- 이후: 거래는 app_transactions에 한 줄씩, 나머지(설정·계좌·자산 등)는 기존 테이블에 유지
--       → 바뀐 거래만 전송, 두 기기에서 동시에 추가해도 서로 덮어쓰지 않음
-- 기존 JSON 안의 거래는 앱이 처음 동기화할 때 자동으로 옮김 (src/cloudSync.js)
-- 여러 번 실행해도 안전
-- ============================================================

CREATE TABLE IF NOT EXISTS public.app_transactions (
  user_id    uuid        NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  id         text        NOT NULL CHECK (length(id) BETWEEN 1 AND 100),
  date       date        NULL,            -- 조회·정렬용 (형식이 잘못된 날짜는 NULL)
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
