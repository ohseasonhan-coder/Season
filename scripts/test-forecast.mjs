// 월말 예상 지출(src/forecast.js) 테스트 — 기대값은 손으로 계산
// 실행: node scripts/test-forecast.mjs
import { projectMonthEnd } from "../src/forecast.js";
import { buildAlerts } from "../src/notifyRules.js";

let failed = 0;
const t = (name, fn) => { try { fn(); console.log("  ✓ " + name); } catch (e) { failed++; console.log("  ✗ " + name + " — " + e.message); } };
const eq = (a, b, m) => { const A = JSON.stringify(a), B = JSON.stringify(b); if (A !== B) throw new Error(`${m}: ${A} ≠ ${B}`); };
const near = (a, b, m, tol = 1) => { if (Math.abs(a - b) > tol) throw new Error(`${m}: ${a} ≠ ${b}`); };
const ex = (date, amount, cat1 = "식비", extra = {}) => ({ date, type: "지출", cat1, amount, ...extra });
const D10 = new Date(2026, 11, 10, 21, 0, 0);   // 12월 10일, 31일까지 → 남은 21일

t("평소 하루 지출 × 남은 일수 + 지금까지 쓴 돈", () => {
  const f = projectMonthEnd({ transactions: [ex("2026-12-02", 50000), ex("2026-12-05", 50000)] }, D10);
  eq([f.spentSoFar, f.daysLeft, f.dailyPace], [100000, 21, 10000], "하루 1만원");
  eq(f.projected, 100000 + 10000 * 21, "31만원");
});
t("고정거래·큰 지출은 속도 계산에서 빼고 한 번만 더함", () => {
  const f = projectMonthEnd({ transactions: [ex("2026-12-02", 100000), ex("2026-12-03", 1000000, "생활"), ex("2026-12-01", 500000, "주거", { fixedRuleId: "r1" })] }, D10);
  eq(f.dailyPace, 10000, "평소 10만원 ÷ 10일");
  eq(f.projected, 1600000 + 10000 * 21, "160만 + 21만");
});
t("아직 안 나간 고정지출(이번 달 지정일 전)을 더함, 이미 나갔거나 수입이면 제외", () => {
  const settings = { fixedTransactionRules: [
    { id: "r1", type: "지출", amount: 300000, day: 25, content: "관리비", cat1: "주거", active: true },
    { id: "r2", type: "지출", amount: 17000, day: 5, content: "넷플릭스", active: true },
    { id: "r3", type: "지출", amount: 50000, day: 20, content: "보험", active: true },
    { id: "r4", type: "수입", amount: 3000000, day: 25, content: "월급", active: true },
    { id: "r5", type: "지출", amount: 9999, day: 27, content: "해지함", active: false },
  ] };
  const f = projectMonthEnd({ settings, transactions: [ex("2026-12-15", 50000, "보험", { fixedRuleId: "r3" })] }, D10);
  eq([f.upcomingFixed, f.upcoming.map((u) => u.content)], [300000, ["관리비"]], "관리비만");
});
t("월초에는 지난 3개월 평균과 섞음 (3일차: 이번 달 3/7, 과거 4/7)", () => {
  const txs = [ex("2026-11-10", 300000 - 1), ex("2026-11-11", 1), ex("2026-12-01", 30000)];   // 11월 평소 30만 ÷ 30일 = 1만원/일 (큰 지출 기준 미만으로 나눔)
  const f = projectMonthEnd({ transactions: txs }, new Date(2026, 11, 3, 12));
  near(f.dailyPace, (3 / 7) * 10000 + (4 / 7) * 10000, "이번 달 1만 × 3/7 + 과거 1만 × 4/7");
  eq(f.usedHistory, true, "과거 사용");
  const noHist = projectMonthEnd({ transactions: [ex("2026-12-01", 30000)] }, new Date(2026, 11, 3, 12));
  eq([noHist.dailyPace, noHist.usedHistory], [10000, false], "과거 없으면 이번 달만");
});
t("예산 대비: 넘을 예상 금액과, 아직 안 넘었지만 넘을 것 같은 항목", () => {
  const f = projectMonthEnd({ transactions: [ex("2026-12-02", 100000, "식비"), ex("2026-12-03", 10000, "교통")],
    budgets: [{ cat1: "식비", budget: 250000 }, { cat1: "교통", budget: 100000 }] }, D10);
  eq([f.budgetTotal, f.projected, f.overBudget], [350000, 110000 + 11000 * 21, 110000 + 231000 - 350000], "전체");
  eq(f.riskyCats.map((c) => [c.cat1, c.projected]), [["식비", 100000 + 10000 * 21]], "식비 31만 > 25만");
});
t("매일 알림: 10일 이후 예산 3% 이상 넘을 것 같으면 한 달에 한 번", () => {
  const data = { transactions: [ex("2026-12-02", 100000), ex("2026-12-05", 100000)], budgets: [{ cat1: "식비", budget: 300000 }] };
  // 하루 2만원 × 21일 = 42만 + 20만 = 62만 > 30만
  const a = buildAlerts(data, D10).filter((x) => x.key.startsWith("forecast:"));
  eq(a.map((x) => x.key), ["forecast:2026-12"], "알림");
  eq(a[0].line, "월말 예상 지출 620,000원 · 예산보다 320,000원 넘을 것 같아요", "문구");
  eq(buildAlerts(data, D10, new Set(["forecast:2026-12"])).some((x) => x.key.startsWith("forecast:")), false, "이미 보냈으면 안 보냄");
  eq(buildAlerts(data, new Date(2026, 11, 9, 21)).some((x) => x.key.startsWith("forecast:")), false, "9일엔 안 보냄");
  eq(buildAlerts(data, new Date(2026, 11, 29, 21)).some((x) => x.key.startsWith("forecast:")), false, "남은 날 3일 미만이면 안 보냄");
  eq(buildAlerts({ ...data, settings: { notify: { forecast: false } } }, D10).some((x) => x.key.startsWith("forecast:")), false, "끄면 안 보냄");
});
t("이미 예산을 넘었으면 예상 알림 대신 예산 초과 알림만", () => {
  const a = buildAlerts({ transactions: [ex("2026-12-02", 290000), ex("2026-12-05", 20000)], budgets: [{ cat1: "식비", budget: 300000 }] }, D10);
  eq(a.map((x) => x.key), ["budget:2026-12:식비:over"], "초과만");
});
console.log(failed ? `\n❌ ${failed}건 실패` : "\n✅ 월말 예상 지출 테스트 통과");
process.exit(failed ? 1 : 0);
