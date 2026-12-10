// 카드값 미리보기(src/cardBill.js) 테스트 — 기대값은 손으로 계산
// 실행: node scripts/test-card-bill.mjs
import { defaultCycleStart, billPeriod, billMonthOf, billFor, previewCardBills, installmentMonths, listInstallments } from "../src/cardBill.js";
import { buildAlerts } from "../src/notifyRules.js";

let failed = 0;
const t = (name, fn) => { try { fn(); console.log("  ✓ " + name); } catch (e) { failed++; console.log("  ✗ " + name + " — " + e.message); } };
const eq = (a, b, m) => { const A = JSON.stringify(a), B = JSON.stringify(b); if (A !== B) throw new Error(`${m}: ${A} ≠ ${B}`); };
let seq = 0;
const ex = (date, amount, card = "현대카드", extra = {}) => ({ id: `t${++seq}`, date, type: "지출", amount, outAccount: card, content: `가게${seq}`, cat1: "식비", ...extra });
const CARD = { name: "현대카드", type: "카드", active: true, payDay: 14 };

t("결제일로 이용기간 시작일 추정 (국내 카드사 기본값)", () => {
  eq([1, 5, 10, 13, 14, 15, 25, 27].map(defaultCycleStart), [18, 22, 27, 30, 1, 2, 12, 14], "추정");
});
t("이용기간: 결제일 14일 → 전월 1일~말일, 1일 → 전전월 18일~전월 17일, 25일 → 전전월 12일~전월 11일", () => {
  eq(billPeriod("2026-12", 14), { start: "2026-11-01", end: "2026-11-30", payDate: "2026-12-14" }, "14일");
  eq(billPeriod("2026-12", 1), { start: "2026-10-18", end: "2026-11-17", payDate: "2026-12-01" }, "1일");
  eq(billPeriod("2027-01", 25), { start: "2026-11-12", end: "2026-12-11", payDate: "2027-01-25" }, "25일 해 넘김");
  eq(billPeriod("2027-03", 14).end, "2027-02-28", "2월 말일");
});
t("시작일을 직접 정하면 그대로 사용", () => {
  eq(billPeriod("2026-12", 15, 1), { start: "2026-11-01", end: "2026-11-30", payDate: "2026-12-15" }, "직접");
});
t("거래일 → 청구월", () => {
  eq(billMonthOf("2026-11-30", 14), "2026-12", "11/30 → 12월");
  eq(billMonthOf("2026-12-01", 14), "2027-01", "12/1 → 1월");
  eq(billMonthOf("2026-11-17", 1), "2026-12", "결제일 1일: 11/17 → 12월");
  eq(billMonthOf("2026-11-18", 1), "2027-01", "11/18 → 1월");
});
t("청구 금액: 이용기간 안 + 이 카드 지출만 (다른 카드·수입·기간 밖 제외)", () => {
  const txs = [ex("2026-11-01", 10000), ex("2026-11-30", 20000), ex("2026-12-01", 99999), ex("2026-10-31", 88888), ex("2026-11-10", 5000, "신한카드"), { id: "i", date: "2026-11-05", type: "수입", amount: 7777, inAccount: "현대카드" }];
  const b = billFor(CARD, txs, "2026-12");
  eq([b.amount, b.count, b.items[0].amount], [30000, 2, 20000], "3만원");
});
t("할부: 원금을 N번 나눠 청구, 나머지 원은 첫 회차", () => {
  eq(installmentMonths({ memo: "문자 자동입력 · 현대 · 3개월 할부" }), 3, "메모");
  const tv = ex("2026-11-20", 1000000, "현대카드", { memo: "3개월 할부" });
  const parts = ["2026-12", "2027-01", "2027-02", "2027-03"].map((m) => billFor(CARD, [tv], m));
  eq(parts.map((p) => p.amount), [333334, 333333, 333333, 0], "3회");
  eq(parts[1].items[0].installment, { no: 2, of: 3, total: 1000000 }, "회차");
  eq(parts[0].installment, 333334, "할부분");
});
t("미리보기: 결제일 전이면 이번 달 청구서(확정), 다음 청구(이용 중)도 함께", () => {
  const data = { accounts: [CARD, { name: "체크", type: "카드", active: true, payDay: 0 }, { name: "새카드", type: "카드", active: true }, { name: "통장", type: "은행", active: true }],
    transactions: [ex("2026-11-03", 40000), ex("2026-12-02", 15000)] };
  const r = previewCardBills(data, new Date(2026, 11, 10));
  eq(r.bills.length, 1, "체크카드·은행 제외");
  const b = r.bills[0];
  eq([b.payDate, b.amount, b.closed, b.daysLeft, b.next.amount, b.next.payDate], ["2026-12-14", 40000, true, 4, 15000, "2027-01-14"], "현대");
  eq(r.needSetup, ["새카드"], "결제일 미설정");
});
t("결제일이 지났으면 다음 달 청구서(아직 이용 중)", () => {
  const r = previewCardBills({ accounts: [CARD], transactions: [ex("2026-12-02", 15000)] }, new Date(2026, 11, 20));
  eq([r.bills[0].payDate, r.bills[0].amount, r.bills[0].closed, r.bills[0].next], ["2027-01-14", 15000, false, null], "1월");
});
t("알림: 결제일 이틀 전부터, 금액 확정된 청구서만 한 번", () => {
  const data = { accounts: [{ ...CARD, payAccount: "국민통장" }], transactions: [ex("2026-11-03", 40000)] };
  eq(buildAlerts(data, new Date(2026, 11, 11)).filter((a) => a.key.startsWith("cardbill")).length, 0, "3일 전엔 없음");
  const a = buildAlerts(data, new Date(2026, 11, 12)).find((x) => x.key.startsWith("cardbill"));
  eq([a.key, a.line], ["cardbill:현대카드:2026-12-14", "현대카드 12/14 출금 예정 · 40,000원 (국민통장)"], "이틀 전");
  eq(buildAlerts(data, new Date(2026, 11, 13), new Set([a.key])).filter((x) => x.key.startsWith("cardbill")).length, 0, "이미 보냄");
  eq(buildAlerts({ ...data, settings: { notify: { cardBill: false } } }, new Date(2026, 11, 12)).filter((x) => x.key.startsWith("cardbill")).length, 0, "끔");
});

t("직접 정한 할부 개월이 메모보다 우선 (1 = 일시불)", () => {
  eq(installmentMonths({ installmentMonths: 6, memo: "3개월 할부" }), 6, "6개월");
  eq(installmentMonths({ installmentMonths: 1, memo: "3개월 할부" }), 1, "일시불로 고침");
  eq(installmentMonths({ installmentMonths: "", memo: "3개월 할부" }), 3, "빈 값이면 메모");
});
t("진행 중인 할부: 낸 회차·남은 금액·남은 회차·마지막 출금일", () => {
  const data = { accounts: [CARD], transactions: [
    ex("2026-09-15", 1000000, "현대카드", { memo: "3개월 할부", content: "노트북" }),   // 10/14·11/14 냄, 12/14 남음
    ex("2026-11-20", 600000, "현대카드", { installmentMonths: 6, content: "소파" }),     // 12/14부터 6회
    ex("2026-05-01", 300000, "현대카드", { memo: "2개월 할부" }),                         // 다 냄
    ex("2026-11-20", 50000, "현대카드"),                                                  // 일시불
  ] };
  const r = listInstallments(data, new Date(2026, 11, 10));
  eq(r.items.map((x) => x.content), ["소파", "노트북"], "2건");
  const [sofa, nb] = r.items;
  eq([nb.paidCount, nb.remainingCount, nb.remaining, nb.nextPayDate, nb.lastPayDate], [2, 1, 333333, "2026-12-14", "2026-12-14"], "노트북");
  eq([sofa.paidCount, sofa.remainingCount, sofa.remaining, sofa.each, sofa.lastPayDate], [0, 6, 600000, 100000, "2027-05-14"], "소파");
  eq([r.remaining, r.monthly], [933333, 433333], "합계");
});
t("결제일 없는 카드의 할부도 14일 결제로 어림잡아 보여줌", () => {
  const r = listInstallments({ accounts: [{ name: "새카드", type: "카드", active: true }], transactions: [ex("2026-11-20", 300000, "새카드", { memo: "3개월 할부" })] }, new Date(2026, 11, 10));
  eq([r.items.length, r.items[0].estimated, r.items[0].nextPayDate], [1, true, "2026-12-14"], "어림");
});

console.log(failed ? `\n❌ ${failed}개 실패` : "\n✅ 카드값 미리보기 테스트 통과");
process.exit(failed ? 1 : 0);
