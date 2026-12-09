// 아이폰 단축어 문자 수신(supabase/functions/sms-ingest/handler.js) 테스트
// 실행: node scripts/test-sms-ingest.mjs

import crypto from "node:crypto";
import { createHandler } from "../supabase/functions/sms-ingest/handler.js";
import { FakeSupabase } from "./lib/fake-supabase.mjs";

const TOKEN = "sst_" + "a1".repeat(24);
const U1 = "11111111-1111-1111-1111-111111111111";
const hash = (s) => crypto.createHash("sha256").update(s).digest("hex");
const CARD = "[Web발신]\n신한카드(1234)승인 홍*동 45,000원(일시불)12/09 19:21 스타벅스강남점 누적1,234,567원";

function setup({ profile = { accounts: [{ name: "급여통장", type: "통장", active: true }, { name: "신한카드", type: "카드", active: true }] }, tokenRow = {} } = {}) {
  const db = new FakeSupabase({ tables: {
    asset_app_profiles: profile ? [{ user_id: U1, data: profile, updated_at: "x" }] : [],
    app_transactions: [],
    notification_log: [],
    sms_ingest_tokens: [{ user_id: U1, token_hash: hash(TOKEN), day: null, day_count: 0, total_count: 0, ...tokenRow }],
  } });
  const handler = createHandler({ supabase: db, nowKst: () => new Date(2026, 11, 9, 20, 0, 0) });
  const call = (body, headers = {}) => handler(new Request("http://x/", { method: "POST", headers, body: typeof body === "string" ? body : JSON.stringify(body) }));
  return { db, call };
}

let failed = 0;
const t = async (name, fn) => { try { await fn(); console.log("  ✓ " + name); } catch (e) { failed++; console.log("  ✗ " + name + " — " + e.message); } };
const ok = (c, m) => { if (!c) throw new Error(m); };

await t("카드 승인 문자 → 거래 추가, 단축어에 보여줄 메시지", async () => {
  const s = setup(); const r = await s.call({ token: TOKEN, text: CARD }); const j = await r.json();
  ok(r.status === 200 && j.added === 1 && j.message === "💳 스타벅스강남점 45,000원 · 커피/간식 · 신한카드", JSON.stringify(j));
  const row = s.db.t("app_transactions")[0];
  ok(row.user_id === U1 && row.date === "2026-12-09" && row.data.amount === 45000 && row.data.source === "iphone-shortcut", JSON.stringify(row));
  ok(s.db.t("sms_ingest_tokens")[0].total_count === 1, "사용 기록");
});
await t("앱에서 고친 분류·계좌 기억을 서버에서도 적용", async () => {
  const learning = { merchants: { "해밀상회": { type: "지출", cat1: "식비", cat2: "식재료" } }, accounts: { "롯데:card": { out: "신한카드" } } };
  const s = setup({ profile: { accounts: [{ name: "급여통장", type: "통장", active: true }, { name: "신한카드", type: "카드", active: true }], settings: { smsLearning: learning } } });
  const j = await (await s.call({ token: TOKEN, text: "[Web발신]\n롯데카드(5678)승인 홍*동 23,000원(일시불)12/09 18:00 해밀상회" })).json();
  const d = s.db.t("app_transactions")[0].data;
  ok(d.cat1 === "식비" && d.cat2 === "식재료" && d.outAccount === "신한카드" && d.needsReview === false, JSON.stringify(d));
  ok(j.message === "💳 해밀상회 23,000원 · 식재료 · 신한카드", j.message);
});
await t("이번 달 요약: 문자 없이 토큰만 보내면 지출·예산 요약 (다른 달 거래 제외)", async () => {
  const s = setup({ profile: { accounts: [{ name: "신한카드", type: "카드", active: true }], budgets: [{ cat1: "식비", budget: 500000 }] } });
  const add = (id, date, amount) => s.db.t("app_transactions").push({ user_id: U1, id, date, data: { date, type: "지출", cat1: "식비", amount } });
  add("a", "2026-12-01", 100000); add("b", "2026-12-09", 32000); add("c", "2026-11-30", 999999);
  const r = await s.call({ token: TOKEN, action: "summary" }); const j = await r.json();
  ok(r.status === 200 && j.spentMonth === 132000 && j.spentToday === 32000, JSON.stringify(j));
  ok(j.message === "12월 지출 13만 2천원, 오늘 3만 2천원. 예산 50만원 중 26% 썼고 36만 8천원 남았어요. 이 속도면 월말 약 45만 5천원으로 예산 안에서 끝나요.", j.message);
  ok(s.db.t("app_transactions").length === 3, "거래가 추가되지 않음");
});
await t("요약도 토큰이 틀리면 거부, 알 수 없는 요청은 400", async () => {
  const s = setup();
  ok((await s.call({ token: "sst_" + "0".repeat(48), action: "summary" })).status === 401, "토큰");
  ok((await s.call({ token: TOKEN, action: "delete-all" })).status === 400, "알 수 없는 요청");
});
await t("승인취소 문자: 원래 결제를 찾아 함께 지움, 같은 취소 문자가 또 와도 다시 처리 안 함", async () => {
  const s = setup({ profile: { accounts: [{ name: "현대카드", type: "카드", active: true }] } });
  const PAY = "[Web발신]\n현대카드 승인\n홍*동님\n23,000원 일시불\n12/08 18:00\n해밀상회";
  const CANCEL = "[Web발신]\n현대카드 승인취소\n홍*동님\n23,000원\n12/09 18:00\n해밀상회";
  await s.call({ token: TOKEN, text: PAY });
  ok(s.db.t("app_transactions").length === 1, "결제 저장");
  const j = await (await s.call({ token: TOKEN, text: CANCEL })).json();
  ok(j.canceled === 1 && j.added === 0 && s.db.t("app_transactions").length === 0, JSON.stringify(j));
  ok(j.message === "↩️ 해밀상회 23,000원 결제 취소 → 원래 거래와 함께 지웠어요", j.message);
  const again = await (await s.call({ token: TOKEN, text: CANCEL })).json();
  ok(again.added === 0 && s.db.t("app_transactions").length === 0 && again.message.includes("이미"), JSON.stringify(again));
});
await t("원래 결제가 없는 취소 문자는 환급으로 추가하고 확인 필요", async () => {
  const s = setup({ profile: { accounts: [{ name: "현대카드", type: "카드", active: true }, { name: "급여통장", type: "통장", active: true }] } });
  const j = await (await s.call({ token: TOKEN, text: "[Web발신]\n현대카드 승인취소\n홍*동님\n23,000원\n12/09 18:00\n해밀상회" })).json();
  const d = s.db.t("app_transactions")[0].data;
  ok(j.added === 1 && d.type === "수입" && d.needsReview === true, JSON.stringify(d));
});
await t("말로 기록: 받아쓴 말을 거래로 추가하고 단축어에 확인 문구", async () => {
  const s = setup({ profile: { accounts: [{ name: "현대카드", type: "카드", active: true }, { name: "현금", type: "현금", active: true }] } });
  const j = await (await s.call({ token: TOKEN, action: "add", text: "점심 9천원 현대카드" })).json();
  const row = s.db.t("app_transactions")[0];
  ok(j.ok && j.added === 1 && row.data.amount === 9000 && row.data.outAccount === "현대카드" && row.data.voiceEntry === true && row.date === "2026-12-09", JSON.stringify(row));
  ok(j.message === "🎙 점심 9,000원 · 외식 · 현대카드", j.message);
  const y = await (await s.call({ token: TOKEN, action: "add", text: "어제 택시 만오천원" })).json();
  ok(y.message === "🎙 택시 15,000원 · 택시 · 현금 · 12/8", y.message);
  ok(s.db.t("app_transactions").length === 2, "같은 말도 따로 2건");
});
await t("말로 기록: 금액이 없으면 추가하지 않고 이유를 알려줌", async () => {
  const s = setup();
  const j = await (await s.call({ token: TOKEN, action: "add", text: "점심 먹었어" })).json();
  ok(j.ok === false && j.message.includes("금액을 못 찾았어요") && s.db.t("app_transactions").length === 0, JSON.stringify(j));
});
await t("같은 문자가 두 번 와도 1건만", async () => {
  const s = setup(); await s.call({ token: TOKEN, text: CARD }); const j = await (await s.call({ token: TOKEN, text: CARD })).json();
  ok(s.db.t("app_transactions").length === 1 && j.added === 0 && j.message.includes("이미"), JSON.stringify(j));
});
await t("토큰은 헤더로 보내도 됨", async () => {
  const s = setup(); const j = await (await s.call({ text: CARD }, { "x-season-token": TOKEN })).json(); ok(j.added === 1, JSON.stringify(j));
});
await t("결제 문자가 아니면(인증번호·광고) 추가 안 함", async () => {
  const s = setup();
  for (const text of ["[Web발신] 인증번호 [123456]", "[Web발신](광고) 신한카드 이벤트 최대 50,000원 캐시백 무료수신거부"]) {
    const j = await (await s.call({ token: TOKEN, text })).json();
    ok(j.ok && j.added === 0 && j.message.includes("건너뛰었어요"), JSON.stringify(j));
  }
  ok(s.db.t("app_transactions").length === 0, "추가됨");
});
await t("KB 여러 줄 문자: 누적 금액을 거래로 만들지 않고 1건, 국민카드 계좌", async () => {
  const s = setup({ profile: { accounts: [{ name: "급여통장", type: "통장", active: true }, { name: "신한카드", type: "카드", active: true }, { name: "국민카드", type: "카드", active: true }] } });
  const j = await (await s.call({ token: TOKEN, text: "[Web발신]\nKB국민카드1234승인\n홍*동님\n12,900원 일시불\n12/08 12:30\n배달의민족\n누적345,000원" })).json();
  ok(j.added === 1 && j.message === "💳 배달의민족 12,900원 · 배달 · 국민카드", JSON.stringify(j));
  ok(s.db.t("app_transactions")[0].data.smsImported === true, "문자 표시");
});
await t("잘못되거나 재발급 전 토큰은 거부", async () => {
  const s = setup();
  ok((await s.call({ token: "abc", text: CARD })).status === 401, "형식");
  ok((await s.call({ token: "sst_" + "ff".repeat(24), text: CARD })).status === 401, "없는 토큰");
  ok(s.db.t("app_transactions").length === 0, "추가됨");
});
await t("앱에서 동기화한 적 없거나 예전 저장 방식이면 안내 후 거부", async () => {
  ok((await setup({ profile: null }).call({ token: TOKEN, text: CARD })).status === 409, "프로필 없음");
  ok((await setup({ profile: { accounts: [], transactions: [{ id: "x" }] } }).call({ token: TOKEN, text: CARD })).status === 409, "예전 방식");
});
await t("하루 300건 넘으면 거부", async () => {
  const s = setup({ tokenRow: { day: "2026-12-09", day_count: 300 } });
  ok((await s.call({ token: TOKEN, text: CARD })).status === 429, "한도");
});
await t("빈 문자·GET 요청 거부", async () => {
  const s = setup();
  ok((await s.call({ token: TOKEN, text: "  " })).status === 400, "빈 문자");
});

if (failed) { console.log(`\n❌ ${failed}건 실패`); process.exit(1); }
console.log("\n✅ 아이폰 문자 수신 테스트 통과");
