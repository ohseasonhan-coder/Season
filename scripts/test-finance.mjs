// 돈 계산(src/finance.js) 테스트 — 기대값은 손으로 계산한 값
// 실행: node scripts/test-finance.mjs

import {
  calcDashboard, calcBudgetAnalysis, calcMonthlySeries, calcFinancialAnalysis, calcTaxAnalysis,
  calcEventAnalysis, calcFutureSim, calcRetirementWithdrawal, getIsaUsedThisYear, calcTaxOptimization,
  calcCFOScoreFromMetrics, priceToKRW, investedToKRW,
} from "../src/finance.js";

let failed = 0;
const t = (name, fn) => { try { fn(); console.log("  ✓ " + name); } catch (e) { failed++; console.log("  ✗ " + name + " — " + e.message); } };
const eq = (a, b, m) => { const A = JSON.stringify(a), B = JSON.stringify(b); if (A !== B) throw new Error(`${m}: ${A} ≠ ${B}`); };
const near = (a, b, m, tol = 0.5) => { if (!(Math.abs(a - b) <= tol)) throw new Error(`${m}: ${a} ≠ ${b}`); };   // 원 단위 반올림 오차만 허용

const FX = { fxUsdKrw: 1400, fxJpyKrw: 9.5 };

// ── 이번 달 요약 ──
t("이번 달 수입·지출만 합산하고, 자산이동은 빼고 계산", () => {
  const d = calcDashboard({
    transactions: [
      { date: "2026-12-01", type: "수입", amount: "3,000,000" },
      { date: "2026-12-05", type: "지출", amount: 450000 },
      { date: "2026-12-06", type: "자산이동", amount: 1000000 },
      { date: "2026-11-30", type: "지출", amount: 999999 },
    ],
    assets: [], portfolio: [], settings: {},
  }, "2026-12");
  eq([d.income, d.expense, d.net], [3000000, 450000, 2550000], "수입/지출/순수입");
});
t("순자산 = 자산 − 부채 + 포트폴리오(해외 종목은 원화 환산)", () => {
  const d = calcDashboard({
    transactions: [],
    assets: [{ kind: "자산", current: 10000000 }, { kind: "부채", current: 3000000 }],
    portfolio: [{ qty: 10, currentPrice: 200, currency: "USD" }, { qty: 3, currentPrice: 50000, currency: "KRW" }],
    settings: FX,
  }, "2026-12");
  eq(d.portValue, 10 * 200 * 1400 + 3 * 50000, "포트폴리오 2,950,000원");
  eq(d.netWorth, 10000000 - 3000000 + 2950000, "순자산 9,950,000원");
});

// ── 예산 ──
t("예산 사용률: 80% 이상 주의, 100% 이상 초과, 예산 0원은 정상", () => {
  const rows = calcBudgetAnalysis({
    transactions: [
      { date: "2026-12-02", type: "수입", amount: 4000000 },
      { date: "2026-12-03", type: "지출", cat1: "식비", amount: 400000 },
      { date: "2026-12-04", type: "지출", cat1: "교통", amount: 120000 },
      { date: "2026-11-04", type: "지출", cat1: "교통", amount: 500000 },
    ],
    budgets: [{ cat1: "식비", budget: 500000, targetWeight: 0.15 }, { cat1: "교통", budget: 100000 }, { cat1: "취미", budget: 0 }],
  }, "2026-12");
  eq(rows.map((r) => [r.cat1, r.spent, Math.round(r.rate), r.status]), [["식비", 400000, 80, "주의"], ["교통", 120000, 120, "초과"], ["취미", 0, 0, "정상"]], "상태");
  eq(rows[0].recommendedBudget, 600000, "권장 예산 = 수입 400만 × 15%");
});
t("월별 합계는 날짜순, 날짜 없는 거래는 제외", () => {
  const s = calcMonthlySeries([
    { date: "2026-12-01", type: "수입", amount: 100 }, { date: "2026-11-15", type: "지출", amount: 40 },
    { date: "", type: "지출", amount: 999 }, { date: "2026-12-20", type: "지출", amount: 30 },
  ]);
  eq(s, [{ month: "2026-11", income: 0, expense: 40, net: -40 }, { month: "2026-12", income: 100, expense: 30, net: 70 }], "월별");
});

// ── 환율 ──
t("엔화 종목도 매입금액을 원화로 환산 → 수익이 실제와 같음", () => {
  const p = { qty: 100, avgPrice: 1000, currentPrice: 1200, currency: "JPY" };
  eq(100 * priceToKRW(p, FX), 1140000, "평가액");
  eq(100 * investedToKRW(p, FX), 950000, "매입액 (예전 코드: 100,000원)");
  const fa = calcFinancialAnalysis({ portfolio: [p], settings: FX });
  eq(fa.rows[0].value - fa.rows[0].invested, 190000, "수익 19만원 (예전 코드: 104만원)");
});
t("환율이 없으면 해외 종목 평가액은 0 (검증 탭에서 환율 누락 안내)", () => {
  eq(priceToKRW({ currentPrice: 200, currency: "USD" }, {}), 0, "USD 환율 없음");
});
t("비중: 30% 넘으면 쏠림 경고, 20% 넘으면 주의", () => {
  const fa = calcFinancialAnalysis({ portfolio: [{ name: "A", qty: 1, currentPrice: 700 }, { name: "B", qty: 1, currentPrice: 250 }, { name: "C", qty: 1, currentPrice: 50 }], settings: {} });
  eq(fa.rows.map((r) => r.state), ["쏠림 경고", "주의", "정상"], "상태");
});

// ── 계좌별 세금 ──
t("ISA: 비과세 200만원 넘는 이익만 9.9%, 일반계좌: 이익의 15.4%, 손실이면 0", () => {
  const settings = { isaTaxFreeLimit: 2000000, isaTaxRate: 0.099, taxableDividendTaxRate: 0.154, pensionTaxCreditRate: 0.165, isaCycleYears: 5 };
  const tax = calcTaxAnalysis({
    settings,
    portfolio: [
      { account: "ISA", qty: 1, avgPrice: 10000000, currentPrice: 13000000 },
      { account: "일반", qty: 1, avgPrice: 5000000, currentPrice: 6000000 },
      { account: "연금저축", qty: 1, avgPrice: 1000000, currentPrice: 2000000 },
    ],
  });
  const by = Object.fromEntries(tax.map((g) => [g.name, g]));
  near(by.ISA.estimatedTax, 99000, "ISA 세금 (300만−200만)×9.9%");
  near(by.일반계좌.estimatedTax, 154000, "일반계좌 세금 100만×15.4%");
  eq(by.연금저축.estimatedTax, 0, "연금저축은 과세 이연");
  const loss = calcTaxAnalysis({ settings, portfolio: [{ account: "일반", qty: 1, avgPrice: 100, currentPrice: 50 }] });
  eq(loss.find((g) => g.name === "일반계좌").estimatedTax, 0, "손실이면 세금 0");
});

// ── 목표 자금 ──
t("목표 자금: 부족액·월 필요액·진행률", () => {
  const [e] = calcEventAnalysis({ settings: { currentAge: 36 }, events: [{ amountNeeded: 10000000, currentPrepared: 4000000, yearsFromNow: 2 }] });
  eq([e.shortage, e.monthlyNeed, e.progress, e.age], [6000000, 250000, 40, 38], "600만 / 24개월 = 25만");
});

// ── 은퇴까지 적립 ──
const SIM = {
  currentAge: 30, retireAge: 32, monthlyInvestStage1: 1000000, monthlyInvestStage2: 1000000, monthlyInvestStage3: 1000000, stage1Years: 2, stage2Years: 4,
  targetNasdaqWeight: 0.5, targetNasdaqHWeight: 0.5, targetDividendWeight: 0, annualReturnNasdaq: 0.1, annualReturnDividend: 0.08,
  isaAnnualLimit: 20000000, isaCycleYears: 5, isaTaxFreeLimit: 2000000, isaTaxRate: 0.099, taxableDividendTaxRate: 0.154,
  annualPensionContribution: 6000000, pensionAnnualTaxCreditLimit: 9000000, pensionTaxCreditRate: 0.165, isaPensionTransferDeduction: 3000000, isaPensionTransferRatio: 1,
};
t("매년 1,200만원 × 수익 10%: 1년차 1,320만 → 2년차 2,772만", () => {
  const rows = calcFutureSim(SIM, { startYear: 2027 });
  near(rows[0].total, 13200000, "1년차");
  near(rows[1].total, 27720000, "2년차");
  eq(rows.map((r) => [r.age, r.yearLabel]), [[31, "2027"], [32, "2028"]], "나이·연도");
});
t("ISA 절세액: 이익 중 비과세 한도까지는 15.4% 전부, 넘는 부분은 15.4%−9.9%", () => {
  const rows = calcFutureSim(SIM, { startYear: 2027 });
  near(rows[0].isaTaxSaved, 184800, "1년차 이익 120만 × 15.4%");
  near(rows[1].isaTaxSaved, 402600, "2년차 이익 372만: 572,880 − 170,280");
});
t("연금 세액공제: 납입 600만 × 16.5% = 연 99만원 누적", () => {
  const rows = calcFutureSim(SIM, { startYear: 2027 });
  near(rows[1].pensionCreditAcc, 1980000, "2년 누적");
});
t("ISA 만기 연금 이전: 이전액의 10%(최대 300만원) × 16.5% 추가 공제", () => {
  const rows = calcFutureSim({ ...SIM, isaCycleYears: 2 }, { startYear: 2027 });
  near(rows[1].cyclePensionCredit, 2772000 * 0.165, "2,772만의 10% = 277.2만(한도 300만 미만) × 16.5% = 457,380원");
  const big = calcFutureSim({ ...SIM, isaCycleYears: 2, monthlyInvestStage1: 2000000, monthlyInvestStage2: 2000000, isaAnnualLimit: 40000000 }, { startYear: 2027 });
  near(big[1].cyclePensionCredit, 3000000 * 0.165, "이전액 5,544만의 10%는 554만 → 한도 300만 × 16.5% = 495,000원");
});
t("ISA 연금 이전 비율 0%로 설정하면 이전도 추가 공제도 없음", () => {
  const rows = calcFutureSim({ ...SIM, isaCycleYears: 2, isaPensionTransferRatio: 0 }, { startYear: 2027 });
  eq([rows[1].cycleTransferAmount, rows[1].cyclePensionCredit], [0, 0], "예전 코드는 0%를 100%로 처리했음");
});
t("목표 비중 합계가 100%가 아니어도 투자금 전액이 반영됨", () => {
  const rows = calcFutureSim({ ...SIM, targetNasdaqWeight: 0.45, targetNasdaqHWeight: 0.45 }, { startYear: 2027 });
  near(rows[1].total, 27720000, "비중 90%여도 2,772만 (예전 코드: 2,494.8만)");
});
t("은퇴 나이가 현재 나이 이하이면 빈 결과", () => {
  eq(calcFutureSim({ ...SIM, retireAge: 30 }).length, 0, "0년");
});

// ── 은퇴 후 인출 ──
t("여행 자금 1,000만원은 2년에 나눠 한 번만 빠짐", () => {
  const w = calcRetirementWithdrawal({ retireAge: 60, lifeAge: 61, startAsset: 100000000, monthlyExpense: 1000000, travelBucket: 10000000, travelYears: 2 });
  eq(w.rows.map((r) => r.needWithdraw), [17000000, 17000000], "생활비 1,200만 + 여행 500만");
  eq(w.last.endAsset, 66000000, "1억 − 3,400만 = 6,600만 (예전 코드: 5,600만)");
  eq(w.success, true, "성공");
});
t("물가상승·연금·운용수익 반영", () => {
  const w = calcRetirementWithdrawal({ retireAge: 60, lifeAge: 61, startAsset: 100000000, monthlyExpense: 1000000, inflation: 0.1, postReturn: 0.05, pensionMonthly: 500000, pensionAnnualIncrease: 100000 });
  near(w.rows[0].needWithdraw, 12000000 - 6000000, "1년차 생활비 1,200만 − 연금 600만");
  near(w.rows[0].endAsset, 94000000 * 1.05, "1년차 말 9,870만");
  near(w.rows[1].needWithdraw, 13200000 - 7200000, "2년차 생활비 1,320만 − 연금 720만");
});
t("자산이 바닥나면 실패 나이 표시", () => {
  const w = calcRetirementWithdrawal({ retireAge: 60, lifeAge: 62, startAsset: 10000000, monthlyExpense: 1000000 });
  eq([w.success, w.firstZeroAge, w.rows[0].shortfall], [false, 60, true], "60세에 부족");
});

// ── ISA 한도 ──
t("ISA 올해 납입액: ISA로 들어간 돈만 합산 (빼낸 돈·작년·수입 제외)", () => {
  const used = getIsaUsedThisYear([
    { date: "2026-03-01", type: "자산이동", outAccount: "국민은행", inAccount: "ISA(키움)", amount: 5000000 },
    { date: "2026-04-01", type: "자산이동", outAccount: "ISA(키움)", inAccount: "국민은행", amount: 2000000 },
    { date: "2026-05-01", type: "지출", outAccount: "국민은행", cat1: "투자", content: "ISA 납입", amount: 1000000 },
    { date: "2025-12-01", type: "자산이동", outAccount: "국민은행", inAccount: "ISA", amount: 3000000 },
    { date: "2026-06-01", type: "수입", inAccount: "ISA", content: "배당", amount: 50000 },
  ], 2026);
  eq(used, 6000000, "500만 + 100만 (예전 코드: 800만)");
});

// ── 절세 최적화 ──
t("연금 공제 여력 600만 × 16.5% + ISA 여력 1,500만 × 8% 이익 × 15.4%", () => {
  const settings = { annualPensionContribution: 3000000, pensionAnnualTaxCreditLimit: 9000000, pensionTaxCreditRate: 0.165, annualIsaContributionCurrent: 5000000, isaAnnualLimit: 20000000, taxableDividendTaxRate: 0.154, isaTaxRate: 0.099, isaTaxFreeLimit: 2000000, expectedTaxableProfitRate: 0.08 };
  const o = calcTaxOptimization({ settings }, calcTaxAnalysis({ settings, portfolio: [] }));
  near(o.pensionExtraCredit, 990000, "연금 추가 공제");
  near(o.expectedIsaSaving, 184800, "ISA 예상 절세 (이익 120만이 비과세 한도 안)");
  near(o.totalImmediateBenefit, 1174800, "합계");
  eq(o.recommendations.map((r) => r.priority), ["높음", "높음", "점검"], "우선순위");
});

// ── 재무 점수 ──
t("재무 점수: 저축률 40%(21) + 투자 60%(25) + 비상금 4개월(15) + 은퇴 50%(13) = 74", () => {
  const base = { income: 5000000, expense: 3000000, net: 2000000, emergencyFund: 12000000, investmentAssets: 60, totalAssetsBase: 100, retireTarget: 1, retirementProgressPct: 50 };
  eq(calcCFOScoreFromMetrics(base).totalScore, 74, "총점");
  eq(calcCFOScoreFromMetrics({ ...base, overBudgetCount: 2 }).totalScore, 70, "예산 초과 2건이면 소비 점수 −4");
  eq(calcCFOScoreFromMetrics({}).totalScore, 12 + 3 + 2 + 10, "데이터가 없을 때 기본 점수");
});

console.log(failed ? `\n❌ ${failed}건 실패` : "\n✅ 돈 계산 테스트 통과");
process.exit(failed ? 1 : 0);
