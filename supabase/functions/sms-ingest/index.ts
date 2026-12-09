// Supabase Edge Function 진입점 — 로직은 handler.js (Node에서 테스트: scripts/test-sms-ingest.mjs)
import { createClient } from "npm:@supabase/supabase-js@2";
import { createHandler } from "./handler.js";

const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false, autoRefreshToken: false },
});

// Edge Function 런타임은 UTC → 9시간 더해 한국 날짜 기준으로 문자 날짜를 해석
const nowKst = () => new Date(Date.now() + 9 * 3600 * 1000);

Deno.serve(createHandler({ supabase, nowKst }));
