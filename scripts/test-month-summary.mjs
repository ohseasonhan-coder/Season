// "이번 달 얼마 썼어?" 요약(src/monthSummary.js) 테스트
// 실행: node scripts/test-month-summary.mjs
import { buildMonthSummary, wonSpoken } from "../src/monthSummary.js";

let failed = 0;
const t = (name, fn) => { try { fn(); console.log("  ✓ " + name); } catch (e) { failed++; console.log("  ✗ " + name + " — " + e.message); } };
const eq = (a, b, m) => { const A = JSON.stringify(a), B = JSON.stringify(b); if (A !== B) throw new Error(`${m}: ${A} ≠ ${B}`); };
const NOW = new Date(2026, 11, 9, 20, 0, 0);
const tx = (date, type, cat1, amount, extra = {}) => ({ date, type, cat1, amount, ...extra });

t("말하기 좋은 금액", () => {
  eq([wonSpoken(1234500), wonSpoken(32000), wonSpoken(8500), wonSpoken(0), wonSpoken(3000000), wonSpoken(19999)], ["123만 5천원", "3만 2천원", "8,500원", "0원", "300만원", "2만원"], "금액");
});
t("이번 달·오늘 지출만, 다른 달과 수입·자산이동은 제외", () => {
  const s = buildMonthSummary({ transactions: [
    tx("2026-12-01", "지출", "식비", 100000), tx("2026-12-09", "지출", "식비", 32000), tx("2026-12-09", "자산이동", "투자", 500000),
    tx("2026-11-30", "지출", "식비", 999999), tx("2026-12-05", "수입", "근로소득", 3000000),
  ], budgets: [] }, NOW);
  eq([s.spentMonth, s.spentToday, s.incomeMonth], [132000, 32000, 3000000], "합계");
  eq(s.message, "12월 지출 13만 2천원, 오늘 3만 2천원. 이 속도면 월말 지출은 약 45만 5천원이에요.", "예산 없으면 지출 + 월말 예상");
});
t("예산: 사용률·남은 금액, 넘은 항목 안내", () => {
  const s = buildMonthSummary({ transactions: [tx("2026-12-02", "지출", "식비", 600000), tx("2026-12-03", "지출", "교통", 100000)],
    budgets: [{ cat1: "식비", budget: 500000 }, { cat1: "교통", budget: 1500000 }, { cat1: "취미", budget: 0 }] }, NOW);
  eq([s.budgetTotal, s.budgetSpent, s.overCats], [2000000, 700000, ["식비"]], "예산");
  eq(s.message, "12월 지출 70만원, 오늘 0원. 예산 200만원 중 35% 썼고 130만원 남았어요. 이 속도면 월말 약 94만 4천원으로 예산 안에서 끝나요. 식비 예산을 넘었어요.", "문장");
});
t("예산 전체를 넘으면 넘은 금액, 80% 넘은 항목은 주의로", () => {
  const over = buildMonthSummary({ transactions: [tx("2026-12-02", "지출", "식비", 1200000)], budgets: [{ cat1: "식비", budget: 1000000 }] }, NOW);
  eq(over.message.includes("예산 100만원을 20만원 넘었어요."), true, over.message);
  const warn = buildMonthSummary({ transactions: [tx("2026-12-02", "지출", "식비", 850000)], budgets: [{ cat1: "식비", budget: 1000000 }] }, NOW);
  eq(warn.message.endsWith("식비 예산이 80%를 넘었어요."), true, warn.message);
});
t("이번 달 확인할 거래 수 안내", () => {
  const s = buildMonthSummary({ transactions: [tx("2026-12-02", "지출", "기타지출", 1000, { needsReview: true }), tx("2026-11-02", "지출", "기타지출", 1000, { needsReview: true })], budgets: [] }, NOW);
  eq([s.reviewCount, s.message.endsWith("이번 달 확인할 거래가 1건 있어요.")], [1, true], s.message);
});
console.log(failed ? `\n❌ ${failed}건 실패` : "\n✅ 이번 달 요약 테스트 통과");
process.exit(failed ? 1 : 0);
