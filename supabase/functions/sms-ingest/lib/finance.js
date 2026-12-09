// 자동 생성 — 직접 고치지 말고 src/finance.js를 고친 뒤 node scripts/sync-functions.mjs 실행
// ─── 돈 계산 모음 (화면과 분리된 순수 함수) ─────────────────────────────────
// 화면(App.jsx·seasonCore.jsx)은 여기 함수를 불러서 쓰고, 계산 검증은 scripts/test-finance.mjs가 담당
// 외부 의존성 없음. 날짜가 필요한 함수는 기준 월·연도를 인자로 받음(테스트에서 고정 가능)

export const n = (v) => { const x = Number(String(v ?? "").replace(/,/g, "").trim()); return Number.isFinite(x) ? x : 0; };
export const fmt = (v) => new Intl.NumberFormat("ko-KR").format(Math.round(n(v)));
export const fmtPct = (v, d = 1) => `${n(v).toFixed(d)}%`;
export const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
export const monthOf = (d) => String(d || "").slice(0, 7);
const localMonthISO = (d = new Date()) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 7);

// ── 환율 ────────────────────────────────────────────────────────────────────
export function normalizeCurrency(v) { return String(v || "KRW").trim().toUpperCase(); }
export function getFxUsdKrw(settings) { return n(settings?.fxUsdKrw || 0) > 0 ? n(settings.fxUsdKrw) : 0; }
export function getFxRate(currency, settings) {
  const c = normalizeCurrency(currency);
  if (c === "KRW") return 1;
  if (c === "USD") return n(settings?.fxUsdKrw) || 0;
  if (c === "JPY") return n(settings?.fxJpyKrw) || 0;
  if (c === "EUR") return n(settings?.fxEurKrw) || 0;
  if (c === "CNY") return n(settings?.fxCnyKrw) || 0;
  return 0;
}
// 현재 평가액(원화). 환율이 없으면 0 (검증 탭에서 '환율 누락'으로 안내)
export function priceToKRW(row, settings) {
  const price = n(row.currentPrice || row.avgPrice);
  if (normalizeCurrency(row.currency) === "KRW") return price;
  const rate = getFxRate(row.currency, settings);
  return rate > 0 ? price * rate : 0;
}
// 매입금액(원화). 매입 당시 환율은 따로 저장하지 않으므로 현재 환율로 환산
// (이전에는 달러만 환산하고 엔·유로·위안은 외화 숫자를 그대로 원화로 써서 수익이 크게 틀렸음)
export function investedToKRW(row, settings) {
  const price = n(row.avgPrice);
  if (normalizeCurrency(row.currency) === "KRW") return price;
  const rate = getFxRate(row.currency, settings);
  return rate > 0 ? price * rate : 0;
}

// ── 이번 달 요약 ─────────────────────────────────────────────────────────────
export function calcDashboard(data, month = localMonthISO()) {
  let income = 0, expense = 0;
  (data.transactions || []).forEach((t) => {
    if (monthOf(t.date) !== month) return;
    if (t.type === "수입") income += n(t.amount);
    if (t.type === "지출") expense += n(t.amount);
  });
  const assets = data.assets || [];
  const totalAssets = assets.filter((a) => a.kind === "자산").reduce((s, a) => s + n(a.current), 0);
  const totalLiabs = assets.filter((a) => a.kind === "부채").reduce((s, a) => s + n(a.current), 0);
  // 해외 종목도 원화로 환산 (이전에는 달러 가격을 그대로 원화로 더해 순자산이 크게 작게 나왔음)
  const portValue = (data.portfolio || []).reduce((s, p) => s + n(p.qty) * priceToKRW(p, data.settings || {}), 0);
  return { month, income, expense, net: income - expense, totalAssets, totalLiabs, portValue, netWorth: totalAssets - totalLiabs + portValue };
}

export function calcBudgetAnalysis(data, month = localMonthISO()) {
  const txs = data.transactions || [];
  const totalIncome = txs.filter((t) => monthOf(t.date) === month && t.type === "수입").reduce((s, t) => s + n(t.amount), 0);
  return (data.budgets || []).map((b) => {
    const spent = txs.filter((t) => monthOf(t.date) === month && t.type === "지출" && t.cat1 === b.cat1).reduce((s, t) => s + n(t.amount), 0);
    const budget = n(b.budget);
    const rate = budget > 0 ? (spent / budget) * 100 : 0;
    return { ...b, spent, rate, status: rate >= 100 ? "초과" : rate >= 80 ? "주의" : "정상", recommendedBudget: totalIncome * n(b.targetWeight) };
  });
}

export function calcMonthlySeries(transactions = []) {
  const m = new Map();
  transactions.forEach((t) => {
    const k = monthOf(t.date);
    if (!k) return;
    if (!m.has(k)) m.set(k, { month: k, income: 0, expense: 0 });
    const row = m.get(k);
    if (t.type === "수입") row.income += n(t.amount);
    if (t.type === "지출") row.expense += n(t.amount);
  });
  return [...m.values()].sort((a, b) => a.month.localeCompare(b.month)).map((r) => ({ ...r, net: r.income - r.expense }));
}

// ── 포트폴리오 ───────────────────────────────────────────────────────────────
export function calcFinancialAnalysis(data) {
  const settings = data.settings || {};
  const rows = (data.portfolio || []).map((p) => ({ ...p, value: n(p.qty) * priceToKRW(p, settings), invested: n(p.qty) * investedToKRW(p, settings), currency: normalizeCurrency(p.currency) }));
  const total = rows.reduce((s, r) => s + r.value, 0);
  const mapped = rows.map((r) => {
    const weight = total > 0 ? r.value / total : 0, sigma = n(r.riskSigma || 0.22);
    return { ...r, weight, sigma, loss1: -r.value * sigma, state: weight > 0.3 ? "쏠림 경고" : weight > 0.2 ? "주의" : "정상" };
  });
  const byClass = {};
  mapped.forEach((r) => { byClass[r.assetClass || "기타"] = (byClass[r.assetClass || "기타"] || 0) + r.value; });
  return { rows: mapped, total, byClass };
}

// ── 계좌별 세금 ──────────────────────────────────────────────────────────────
export function calcTaxAnalysis(data) {
  const s = data.settings || {};
  const groups = [
    { name: "ISA", predicate: (p) => p.account === "ISA", taxLabel: `비과세 ${fmt(s.isaTaxFreeLimit)} + 초과 ${fmtPct(n(s.isaTaxRate) * 100)}`, taxRate: n(s.isaTaxRate), note: `${n(s.isaCycleYears)}년 주기` },
    { name: "연금저축", predicate: (p) => p.account === "연금저축", taxLabel: `세액공제 ${fmtPct(n(s.pensionTaxCreditRate) * 100)}`, taxRate: 0, note: "연금계좌" },
    { name: "IRP", predicate: (p) => p.account === "IRP", taxLabel: `세액공제 ${fmtPct(n(s.pensionTaxCreditRate) * 100)}`, taxRate: 0, note: "퇴직연금" },
    { name: "일반계좌", predicate: (p) => !["ISA", "연금저축", "IRP"].includes(p.account), taxLabel: `배당 ${fmtPct(n(s.taxableDividendTaxRate) * 100)}`, taxRate: n(s.taxableDividendTaxRate), note: "과세계좌" },
  ];
  return groups.map((g) => {
    const sel = (data.portfolio || []).filter(g.predicate);
    const value = sel.reduce((sum, p) => sum + n(p.qty) * priceToKRW(p, s), 0);
    const principal = sel.reduce((sum, p) => sum + n(p.qty) * investedToKRW(p, s), 0);
    const profit = value - principal;
    const estimatedTax = g.name === "ISA" ? Math.max(profit - n(s.isaTaxFreeLimit), 0) * g.taxRate : g.taxRate > 0 ? Math.max(profit, 0) * g.taxRate : 0;
    return { ...g, count: sel.length, value, principal, profit, estimatedTax };
  });
}

// ── 목표 자금 ────────────────────────────────────────────────────────────────
export function calcEventAnalysis(data) {
  const currentAge = n(data.settings?.currentAge);
  return (data.events || []).map((e) => {
    const shortage = Math.max(n(e.amountNeeded) - n(e.currentPrepared), 0);
    return {
      ...e,
      shortage,
      monthlyNeed: n(e.yearsFromNow) > 0 ? shortage / (n(e.yearsFromNow) * 12) : shortage,
      age: currentAge + n(e.yearsFromNow),
      progress: n(e.amountNeeded) > 0 ? (n(e.currentPrepared) / n(e.amountNeeded)) * 100 : 0,
    };
  });
}

// ── 은퇴까지 연도별 적립 (대시보드·세금 탭에서 사용) ─────────────────────────
// 나스닥/배당 목표 비중은 합계 기준으로 나눠 씀 → 합계가 100%가 아니어도 투자금이 사라지거나 부풀지 않음
export function calcFutureSim(settings = {}, { startYear = new Date().getFullYear() } = {}) {
  const s = settings;
  const rows = [];
  let nasdaq = 0, dividend = 0, isaBalance = 0, isaPrincipalInCycle = 0, realizedIsaTaxSavedAcc = 0, pensionCreditAcc = 0, pensionTransferredAcc = 0, taxableOverflowAcc = 0, isaRolloverCount = 0;
  const years = Math.max(n(s.retireAge) - n(s.currentAge), 0);
  const rawN = Math.max(n(s.targetNasdaqWeight) + n(s.targetNasdaqHWeight), 0), rawD = Math.max(n(s.targetDividendWeight), 0);
  const wSum = rawN + rawD;
  const wN = wSum > 0 ? rawN / wSum : 0, wD = wSum > 0 ? rawD / wSum : 0;
  const weightedReturn = n(s.annualReturnNasdaq) * wN + n(s.annualReturnDividend) * wD;
  const isaAnnualLimit = Math.max(n(s.isaAnnualLimit), 0), isaCycleYears = Math.max(n(s.isaCycleYears), 1);
  const isaTaxFreeLimit = Math.max(n(s.isaTaxFreeLimit), 0), isaTaxRate = Math.max(n(s.isaTaxRate), 0);
  const normalTaxRate = Math.max(n(s.taxableDividendTaxRate), 0);
  const pensionTaxCreditRate = Math.max(n(s.pensionTaxCreditRate), 0);
  const isaPensionTransferDeductionCap = Math.max(n(s.isaPensionTransferDeduction), 0);
  const isaPensionTransferRatio = clamp(n(s.isaPensionTransferRatio ?? 1), 0, 1);
  const annualPensionContribution = Math.max(n(s.annualPensionContribution), 0);
  const pensionAnnualTaxCreditLimit = Math.max(n(s.pensionAnnualTaxCreditLimit), 0);
  for (let year = 1; year <= years; year++) {
    let monthlyInvest = n(s.monthlyInvestStage3);
    if (year <= n(s.stage1Years)) monthlyInvest = n(s.monthlyInvestStage1);
    else if (year <= n(s.stage2Years)) monthlyInvest = n(s.monthlyInvestStage2);
    const annualInvest = monthlyInvest * 12;
    const annualIsaContribution = Math.min(annualInvest, isaAnnualLimit);
    taxableOverflowAcc += Math.max(annualInvest - annualIsaContribution, 0);
    nasdaq = (nasdaq + annualInvest * wN) * (1 + n(s.annualReturnNasdaq));
    dividend = (dividend + annualInvest * wD) * (1 + n(s.annualReturnDividend));
    const total = nasdaq + dividend;
    const yearInCycle = ((year - 1) % isaCycleYears) + 1;
    if (yearInCycle === 1) { isaBalance = 0; isaPrincipalInCycle = 0; }
    isaPrincipalInCycle += annualIsaContribution;
    isaBalance = (isaBalance + annualIsaContribution) * (1 + weightedReturn);
    const isaProfitInCycle = Math.max(isaBalance - isaPrincipalInCycle, 0);
    const normalTaxIfTaxable = isaProfitInCycle * normalTaxRate;
    const isaTax = isaProfitInCycle <= isaTaxFreeLimit ? 0 : (isaProfitInCycle - isaTaxFreeLimit) * isaTaxRate;
    const currentCycleTaxSaved = Math.max(normalTaxIfTaxable - isaTax, 0);
    pensionCreditAcc += Math.min(annualPensionContribution, pensionAnnualTaxCreditLimit) * pensionTaxCreditRate;
    let cycleTransferAmount = 0, cyclePensionCredit = 0, maturityOccurred = false;
    if (yearInCycle === isaCycleYears) {
      maturityOccurred = true; isaRolloverCount += 1; realizedIsaTaxSavedAcc += currentCycleTaxSaved;
      cycleTransferAmount = isaBalance * isaPensionTransferRatio;
      // ISA 만기 자금을 연금계좌로 옮기면 옮긴 금액의 10%(최대 한도) 추가 세액공제
      cyclePensionCredit = Math.min(cycleTransferAmount * 0.1, isaPensionTransferDeductionCap) * pensionTaxCreditRate;
      pensionCreditAcc += cyclePensionCredit; pensionTransferredAcc += cycleTransferAmount;
      const newIsaSeedAmount = Math.min(isaBalance - cycleTransferAmount, isaAnnualLimit);
      taxableOverflowAcc += Math.max(isaBalance - cycleTransferAmount - newIsaSeedAmount, 0);
    }
    const isaTaxSaved = realizedIsaTaxSavedAcc + (yearInCycle === isaCycleYears ? 0 : currentCycleTaxSaved);
    rows.push({ age: n(s.currentAge) + year, year, yearLabel: `${startYear + year - 1}`, monthlyInvest, annualInvest, nasdaq, dividend, isaTaxSaved, pensionCreditAcc, pensionTransferredAcc, cyclePensionCredit, cycleTransferAmount, total, isaBalance, isaPrincipalInCycle, isaProfitInCycle, yearInCycle, maturityOccurred, taxableOverflowAcc, isaRolloverCount });
  }
  return rows;
}

// ── 은퇴 후 인출 (시뮬레이션 탭) ─────────────────────────────────────────────
// 여행 자금은 은퇴 후 travelYears 동안 해마다 나눠 인출 (이전에는 은퇴 시점에 한 번 빼고, 해마다 또 빼서 두 번 계산됐음)
export function calcRetirementWithdrawal({ retireAge, lifeAge, startAsset, monthlyExpense, inflation = 0, postReturn = 0, pensionMonthly = 0, pensionAnnualIncrease = 0, travelBucket = 0, travelYears = 5 }) {
  const rows = [];
  const tYears = Math.max(n(travelYears), 1);
  let asset = Math.max(n(startAsset), 0);
  for (let age = n(retireAge); age <= n(lifeAge); age++) {
    const y = age - n(retireAge);
    const annualExpense = n(monthlyExpense) * 12 * Math.pow(1 + n(inflation), y);
    const annualPension = (n(pensionMonthly) + n(pensionAnnualIncrease) * y) * 12;
    const travelExtra = y < tYears ? n(travelBucket) / tYears : 0;
    const needWithdraw = Math.max(annualExpense + travelExtra - annualPension, 0);
    const beginAsset = asset;
    asset = Math.max((asset - needWithdraw) * (1 + n(postReturn)), 0);
    rows.push({ age, year: y + 1, beginAsset, annualExpense, annualPension, travelExtra, needWithdraw, endAsset: asset, shortfall: beginAsset < needWithdraw });
  }
  const firstZero = rows.find((r) => r.endAsset <= 0);
  return { rows, success: !firstZero, firstZeroAge: firstZero?.age || null, last: rows[rows.length - 1] };
}

// ── ISA 올해 납입액 ──────────────────────────────────────────────────────────
// ISA로 '들어간' 돈만 합산. ISA에서 다른 계좌로 빼낸 돈은 납입이 아님
const ISA_RE = /ISA|개인종합자산관리/i;
export function getIsaUsedThisYear(transactions = [], year = new Date().getFullYear()) {
  return (transactions || [])
    .filter((t) => String(t.date || "").slice(0, 4) === String(year))
    .filter((t) => {
      const intoIsa = ISA_RE.test(t.inAccount || "");
      const fromIsa = ISA_RE.test(t.outAccount || "");
      if (t.type === "자산이동") return intoIsa && !fromIsa;
      // 예전 방식: ISA 납입을 '지출'로 기록하고 분류·내용에 ISA라고 적은 경우
      if (t.type === "지출") return !fromIsa && ISA_RE.test(`${t.cat1 || ""} ${t.cat2 || ""} ${t.content || ""} ${t.memo || ""}`);
      return false;
    })
    .reduce((sum, t) => sum + n(t.amount), 0);
}

// ── 절세 최적화 (세금 탭) ────────────────────────────────────────────────────
export function calcTaxOptimization(data, taxAnalysis) {
  const s = data.settings || {};
  const groups = Object.fromEntries((taxAnalysis || []).map((g) => [g.name, g]));
  const isa = groups.ISA || { value: 0, principal: 0, profit: 0, estimatedTax: 0 };
  const taxable = groups.일반계좌 || { value: 0, principal: 0, profit: 0, estimatedTax: 0 };
  const pension = groups.연금저축 || { value: 0 };
  const irp = groups.IRP || { value: 0 };

  const pensionCurrent = Math.max(n(s.annualPensionContribution), 0);
  const pensionLimit = Math.max(n(s.pensionAnnualTaxCreditLimit), 0);
  const pensionGap = Math.max(pensionLimit - pensionCurrent, 0);
  const pensionCreditRate = Math.max(n(s.pensionTaxCreditRate), 0);
  const pensionExtraCredit = pensionGap * pensionCreditRate;

  const isaCurrent = Math.max(n(s.annualIsaContributionCurrent), 0);
  const isaLimit = Math.max(n(s.isaAnnualLimit), 0);
  const isaGap = Math.max(isaLimit - isaCurrent, 0);
  const normalTaxRate = Math.max(n(s.taxableDividendTaxRate), 0);
  const isaTaxRate = Math.max(n(s.isaTaxRate), 0);
  const isaTaxFreeLimit = Math.max(n(s.isaTaxFreeLimit), 0);
  const expectedProfitRate = Math.max(n(s.expectedTaxableProfitRate || 0.08), 0);
  const optimizingCash = Math.max(n(s.annualTaxOptimizingCash), 0);

  const isaCurrentProfit = Math.max(n(isa.profit), 0);
  const normalTaxIfIsaWasTaxable = isaCurrentProfit * normalTaxRate;
  const isaTax = Math.max(isaCurrentProfit - isaTaxFreeLimit, 0) * isaTaxRate;
  const isaSavedCurrent = Math.max(normalTaxIfIsaWasTaxable - isaTax, 0);

  const taxableProfit = Math.max(n(taxable.profit), 0);
  const taxableTaxNow = taxableProfit * normalTaxRate;

  const possibleIsaMove = Math.min(optimizingCash || isaGap, isaGap);
  const expectedProfitOnIsaMove = possibleIsaMove * expectedProfitRate;
  const expectedNormalTax = expectedProfitOnIsaMove * normalTaxRate;
  const expectedIsaTax = Math.max(expectedProfitOnIsaMove - Math.max(isaTaxFreeLimit - isaCurrentProfit, 0), 0) * isaTaxRate;
  const expectedIsaSaving = Math.max(expectedNormalTax - expectedIsaTax, 0);

  const totalImmediateBenefit = pensionExtraCredit + expectedIsaSaving;
  const warnings = [];
  if (pensionCurrent < pensionLimit) warnings.push(`연금 세액공제 한도가 ${fmt(pensionGap)}원 남아 있습니다.`);
  if (isaCurrent < isaLimit) warnings.push(`ISA 연간 납입 여력이 ${fmt(isaGap)}원 남아 있습니다.`);
  if (taxable.value > isa.value && isaGap > 0) warnings.push("일반계좌 비중이 ISA보다 크고 ISA 여력이 남아 있어 과세 효율 점검이 필요합니다.");
  if (pensionCurrent > pensionLimit) warnings.push("연금 납입액이 세액공제 한도를 초과했습니다. 초과분은 공제 효과가 제한될 수 있습니다.");

  const recommendations = [
    { title: "연금저축/IRP 세액공제 한도 채우기", priority: pensionGap > 0 ? "높음" : "완료", amount: pensionGap, benefit: pensionExtraCredit, reason: pensionGap > 0 ? `추가 납입 기준 세액공제 참고값 ${fmt(pensionExtraCredit)}원` : "현재 설정 기준 세액공제 한도를 모두 채웠습니다." },
    { title: "ISA 납입 여력 우선 활용", priority: isaGap > 0 ? "높음" : "완료", amount: isaGap, benefit: expectedIsaSaving, reason: isaGap > 0 ? `향후 기대수익 ${fmt(expectedProfitOnIsaMove)}원 가정 시 예상 절세 ${fmt(expectedIsaSaving)}원` : "현재 설정 기준 ISA 연간 한도를 모두 사용했습니다." },
    { title: "일반계좌 신규 매수 최소화", priority: taxable.value > 0 && isaGap > 0 ? "중간" : "점검", amount: Math.min(taxable.value, isaGap), benefit: taxableTaxNow, reason: taxableProfit > 0 ? `현재 일반계좌 평가이익 기준 추정 과세 노출 ${fmt(taxableTaxNow)}원` : "일반계좌 평가이익이 크지 않아 즉시 과세 부담은 제한적입니다." },
  ];

  return { isa, taxable, pension, irp, pensionCurrent, pensionLimit, pensionGap, pensionExtraCredit, isaCurrent, isaLimit, isaGap, isaSavedCurrent, taxableTaxNow, expectedIsaSaving, totalImmediateBenefit, warnings, recommendations };
}

// ── 재무 점수 (CFO 탭) ───────────────────────────────────────────────────────
export function calcCFOScoreFromMetrics({ income = 0, expense = 0, net = 0, emergencyFund = 0, investmentAssets = 0, totalAssetsBase = 0, retireTarget = 0, retirementProgressPct = 0, overBudgetCount = 0 }) {
  const emergencyMonths = expense > 0 ? emergencyFund / expense : 0;
  const investmentRatioPct = totalAssetsBase > 0 ? (investmentAssets / totalAssetsBase) * 100 : 0;
  const savingsRatePct = income > 0 ? (net / income) * 100 : 0;

  let scoreConsumption = 0;
  if (income <= 0 && expense <= 0) scoreConsumption = 12;
  else if (savingsRatePct >= 50) scoreConsumption = 25;
  else if (savingsRatePct >= 30) scoreConsumption = 21;
  else if (savingsRatePct >= 20) scoreConsumption = 17;
  else if (savingsRatePct >= 10) scoreConsumption = 11;
  else if (savingsRatePct >= 0) scoreConsumption = 7;
  else scoreConsumption = 3;
  scoreConsumption = Math.max(0, scoreConsumption - overBudgetCount * 2);

  let scoreInvestment = 0;
  if (investmentRatioPct >= 70) scoreInvestment = 30;
  else if (investmentRatioPct >= 50) scoreInvestment = 25;
  else if (investmentRatioPct >= 30) scoreInvestment = 18;
  else if (investmentRatioPct >= 10) scoreInvestment = 10;
  else scoreInvestment = investmentAssets > 0 ? 6 : 3;

  let scoreEmergency = 0;
  if (emergencyMonths >= 6) scoreEmergency = 20;
  else if (emergencyMonths >= 3) scoreEmergency = 15;
  else if (emergencyMonths >= 1) scoreEmergency = 8;
  else scoreEmergency = 2;

  const scoreRetirement = retireTarget > 0 ? Math.round(clamp((retirementProgressPct / 100) * 25, 0, 25)) : 10;
  const totalScore = clamp(Math.round(scoreConsumption + scoreInvestment + scoreEmergency + scoreRetirement), 0, 100);

  return { totalScore, scoreConsumption, scoreInvestment, scoreEmergency, scoreRetirement, savingsRatePct, emergencyMonths, investmentRatioPct, retirementProgressPct };
}
