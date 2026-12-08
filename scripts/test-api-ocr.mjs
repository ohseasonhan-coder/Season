// /api/ocr 보호 로직 테스트 (실제 외부 호출 없이 fetch를 가짜로 바꿔서 검사)
// 핵심 확인: 로그인·한도 통과 전에는 유료 API(Anthropic)가 절대 호출되지 않는다.
// 실행: node scripts/test-api-ocr.mjs

process.env.ANTHROPIC_API_KEY = "test-key";
process.env.VITE_SUPABASE_URL = "https://example.supabase.co";
process.env.VITE_SUPABASE_ANON_KEY = "anon";
process.env.OCR_DAILY_LIMIT = "3";

const { default: handler } = await import("../api/ocr.js");

let anthropicCalls = 0;
let scenario = {};

globalThis.fetch = async (url, opts = {}) => {
  const u = String(url);
  const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  if (u.endsWith("/auth/v1/user")) {
    const token = (opts.headers?.Authorization || "").replace("Bearer ", "");
    return token === "good-token" ? reply(200, { id: "user-1" }) : reply(401, { message: "invalid" });
  }
  if (u.endsWith("/rest/v1/rpc/consume_api_quota")) {
    if (scenario.quotaMissing) return reply(404, { message: "function consume_api_quota does not exist" });
    scenario.used = (scenario.used || 0) + 1;
    const limit = JSON.parse(opts.body).p_limit;
    return scenario.used <= limit
      ? reply(200, { allowed: true, used: scenario.used, limit })
      : reply(200, { allowed: false, reason: "limit_reached", used: limit, limit });
  }
  if (u.includes("api.anthropic.com")) {
    anthropicCalls++;
    return reply(200, { content: [{ type: "text", text: '{"date":"2026-12-08","amount":12500,"content":"테스트마트","cat1":"식비","memo":""}' }] });
  }
  throw new Error("예상하지 못한 호출: " + u);
};

const call = (token, body = { image: "aGVsbG8=", mediaType: "image/jpeg" }) =>
  handler(new Request("http://x/api/ocr", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  }));

let failed = 0;
async function t(name, fn) {
  try { await fn(); console.log("  ✓ " + name); }
  catch (e) { failed++; console.log("  ✗ " + name + " — " + e.message); }
}
const expect = (cond, msg) => { if (!cond) throw new Error(msg); };

await t("토큰 없으면 401, 유료 API 호출 없음", async () => {
  const before = anthropicCalls; const r = await call(null);
  expect(r.status === 401, `status ${r.status}`); expect(anthropicCalls === before, "Anthropic이 호출됨");
});
await t("가짜 토큰이면 401, 유료 API 호출 없음", async () => {
  const before = anthropicCalls; const r = await call("bad-token");
  expect(r.status === 401, `status ${r.status}`); expect(anthropicCalls === before, "Anthropic이 호출됨");
});
await t("이미지 없으면 400, 한도 차감 없음", async () => {
  scenario = {}; const r = await call("good-token", { image: "" });
  expect(r.status === 400, `status ${r.status}`); expect(!scenario.used, "한도가 차감됨");
});
await t("한도 함수(SQL) 미설치면 503, 유료 API 호출 없음", async () => {
  scenario = { quotaMissing: true }; const before = anthropicCalls; const r = await call("good-token");
  expect(r.status === 503, `status ${r.status}`); expect(anthropicCalls === before, "Anthropic이 호출됨");
});
await t("정상 로그인이면 200 + 인식 결과 + 남은 횟수", async () => {
  scenario = {}; const r = await call("good-token"); const j = await r.json();
  expect(r.status === 200 && j.ok, `status ${r.status} ${j.error || ""}`);
  expect(j.item.amount === 12500 && j.item.cat1 === "식비", "결과 이상");
  expect(j.quota.used === 1 && j.quota.limit === 3, "quota 정보 이상");
});
await t("하루 한도(3회) 초과 시 429, 유료 API 호출 없음", async () => {
  scenario = {}; await call("good-token"); await call("good-token"); await call("good-token");
  const before = anthropicCalls; const r = await call("good-token");
  expect(r.status === 429, `status ${r.status}`); expect(anthropicCalls === before, "Anthropic이 호출됨");
});

if (failed) { console.log(`\n❌ ${failed}건 실패`); process.exit(1); }
console.log("\n✅ /api/ocr 보호 테스트 통과");
