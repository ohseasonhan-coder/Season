// 재무 점수·CFO 실행 계산 (화면 없는 순수 함수) — DashboardTab.jsx에서 분리
import React, { useState, useEffect, useRef, useMemo } from "react";
import { calcCFOScoreFromMetrics, normalizeCurrency, getIsaUsedThisYear } from "../finance.js";
import {
  AICoachPanel,
  GoalGauge,
  KpiCard,
  NaturalInsightCard,
  buildIntegratedCoach,
  clamp,
  fmt,
  fmtPct,
  migrateData,
  monthOf,
  n,
  thisMonthISO,
  todayISO,
  uid,
  useToast,
} from "../seasonCore.jsx";
import { getAccountByKeyword, validateTransactionRows, buildSplitTransactions, QuickAddModal } from "./QuickAddModal.jsx";


function normalizeReturnRate(v, fallback=0.08) {
  const x = n(v);
  if (!Number.isFinite(x) || x === 0) return fallback;
  return x > 1 ? x / 100 : x;
}

function buildCFOScoreSimulation({ data={}, dashboard={}, dashboardDetail={}, financialAnalysis={}, baseMetrics={}, months=24 }) {
  const settings = data.settings || {};
  const monthlyInvest = Math.max(n(settings.triggerMonthlyInvestAmount || settings.monthlyInvestDefault || settings.monthlyInvestStage1 || 0), 0);
  const annualReturn = normalizeReturnRate(settings.annualReturnNasdaq || settings.annualReturnDividend || 0.08, 0.08);
  const monthlyReturn = Math.pow(1 + annualReturn, 1 / 12) - 1;
  const expense = n(baseMetrics.expense);
  const income = n(baseMetrics.income);
  const retireTarget = n(baseMetrics.retireTarget);
  const overBudgetCount = n(baseMetrics.overBudgetCount);

  let emergencyFund = n(baseMetrics.emergencyFund);
  let investmentAssets = n(baseMetrics.investmentAssets);
  let totalAssetsBase = Math.max(n(baseMetrics.totalAssetsBase), emergencyFund + investmentAssets);
  const rows = [];

  for (let m = 1; m <= months; m++) {
    const emergencyMonths = expense > 0 ? emergencyFund / expense : 0;
    let toEmergency = 0;
    let toInvestment = monthlyInvest;

    // 3개월 미만은 비상금 우선, 3~6개월은 일부 보강, 6개월 이상은 투자 중심
    if (expense > 0 && emergencyMonths < 3) {
      toEmergency = monthlyInvest * 0.7;
      toInvestment = monthlyInvest * 0.3;
    } else if (expense > 0 && emergencyMonths < 6) {
      toEmergency = monthlyInvest * 0.35;
      toInvestment = monthlyInvest * 0.65;
    }

    emergencyFund += toEmergency;
    investmentAssets = investmentAssets * (1 + monthlyReturn) + toInvestment;
    totalAssetsBase += toEmergency + toInvestment + Math.max(investmentAssets * monthlyReturn, 0);
    const retirementProgressPct = retireTarget > 0 ? totalAssetsBase / retireTarget * 100 : n(baseMetrics.retirementProgressPct);
    const score = calcCFOScoreFromMetrics({ income, expense, net:n(baseMetrics.net), emergencyFund, investmentAssets, totalAssetsBase, retireTarget, retirementProgressPct, overBudgetCount });

    rows.push({
      month:m,
      score:score.totalScore,
      emergencyMonths:score.emergencyMonths,
      investmentAssets,
      totalAssetsBase,
      toEmergency,
      toInvestment,
    });
  }

  const pick = (m) => rows.find((r)=>r.month===m) || rows[rows.length-1] || null;
  const monthsTo70 = rows.find((r)=>r.score >= 70)?.month || null;
  const monthsTo85 = rows.find((r)=>r.score >= 85)?.month || null;

  return {
    monthlyInvest,
    annualReturn,
    rows,
    checkpoints:[pick(3), pick(6), pick(12), pick(24)].filter(Boolean),
    monthsTo70,
    monthsTo85,
  };
}

function modelSafeScore(v){ return clamp(Math.round(n(v)),0,100); }

function buildCFODecisionModel({ data={}, dashboard={}, dashboardDetail={}, financialAnalysis={}, budgetAnalysis=[], futureSim=[] }) {
  const settings = data.settings || {};
  const income = n(dashboard.income);
  const expense = n(dashboard.expense);
  const net = n(dashboard.net);
  const emergencyFund = n(dashboardDetail.emergencyFund);
  const investmentAssets = n(financialAnalysis.total);
  const totalAssetsBase = Math.max(n(dashboard.totalAssets) + investmentAssets, n(dashboard.netWorth) + n(dashboard.totalLiabs), investmentAssets, emergencyFund);
  const lastFuture = Array.isArray(futureSim) && futureSim.length ? futureSim[futureSim.length - 1] : null;
  const retireTarget = n(data?.settings?.retirementTargetAmount);
  const retireProjected = n(lastFuture?.total || dashboardDetail?.retirementRow?.total || 0);
  const retirementProgressPct = retireTarget > 0 ? (retireProjected || totalAssetsBase) / retireTarget * 100 : 0;
  const overBudget = (budgetAnalysis || []).filter((b) => b.status === "초과");
  const warnBudget = (budgetAnalysis || []).filter((b) => b.status === "주의");

  const score = calcCFOScoreFromMetrics({ income, expense, net, emergencyFund, investmentAssets, totalAssetsBase, retireTarget, retirementProgressPct, overBudgetCount:overBudget.length });
  const { totalScore, scoreConsumption, scoreInvestment, scoreEmergency, scoreRetirement, savingsRatePct, emergencyMonths, investmentRatioPct } = score;

  const status = totalScore >= 85 ? "매우 우수" : totalScore >= 70 ? "양호" : totalScore >= 50 ? "주의 필요" : "위험";
  const tone = totalScore >= 85 ? "green" : totalScore >= 70 ? "accent" : totalScore >= 50 ? "amber" : "red";
  const toneColor = tone === "green" ? "var(--green)" : tone === "accent" ? "var(--accent)" : tone === "amber" ? "var(--amber)" : "var(--red)";
  const toneBg = tone === "green" ? "var(--green-bg)" : tone === "accent" ? "var(--accent-bg)" : tone === "amber" ? "var(--amber-bg)" : "var(--red-bg)";

  const scoreItems = [
    {
      key:"consumption", label:"소비 관리", score:scoreConsumption, max:25,
      desc:`저축률 ${fmtPct(savingsRatePct)}`,
      reason: savingsRatePct >= 30 ? "월 현금흐름이 안정적인 편입니다." : savingsRatePct >= 10 ? "저축은 되고 있지만 안정권까지는 보강이 필요합니다." : net < 0 ? "월 지출이 수입보다 커서 현금흐름이 적자입니다." : "저축률이 낮아 자산 증가 속도가 제한됩니다.",
      improve:`월 지출을 ${fmt(Math.max(expense*0.1,0))}원 줄이면 점수 개선에 도움이 됩니다.`,
    },
    {
      key:"investment", label:"투자 전략", score:scoreInvestment, max:30,
      desc:`투자비중 ${fmtPct(investmentRatioPct)}`,
      reason: investmentRatioPct >= 50 ? "성장자산 비중이 충분한 편입니다." : investmentRatioPct >= 30 ? "투자 비중은 있으나 장기 성장성은 더 높일 수 있습니다." : "총자산 대비 투자자산 비중이 낮아 장기 복리 효과가 제한됩니다.",
      improve:"비상금 확보 후 월 자동투자 금액을 유지하거나 단계적으로 늘리세요.",
    },
    {
      key:"emergency", label:"비상금", score:scoreEmergency, max:20,
      desc:`${emergencyMonths.toFixed(1)}개월치`,
      reason: emergencyMonths >= 6 ? "비상금이 안정권입니다." : emergencyMonths >= 3 ? "최소 방어선은 확보했지만 6개월치까지 보강하면 좋습니다." : "월 지출 대비 비상금이 부족해 예기치 못한 지출에 취약합니다.",
      improve:`최소 3개월치까지 ${fmt(Math.max(expense*3-emergencyFund,0))}원, 안정권 6개월치까지 ${fmt(Math.max(expense*6-emergencyFund,0))}원이 필요합니다.`,
    },
    {
      key:"retirement", label:"은퇴 준비", score:scoreRetirement, max:25,
      desc:`목표대비 ${fmtPct(retirementProgressPct)}`,
      reason: retirementProgressPct >= 80 ? "은퇴 목표 달성 가능성이 높은 편입니다." : retirementProgressPct >= 50 ? "은퇴 목표에 접근 중이나 가정 점검이 필요합니다." : "은퇴 목표 대비 현재 진행률이 낮아 장기 납입 계획이 중요합니다.",
      improve:"월 투자금·은퇴나이·기대수익률 가정을 바꿔 목표 도달 시점을 비교하세요.",
    },
  ];

  const problems = [];
  const actions = [];
  const pushProblem = (title, desc, priority="mid", impact=0) => problems.push({ title, desc, priority, impact });
  const pushAction = (title, desc, priority="mid", expectedScore=0, meta={}) => actions.push({ title, desc, priority, expectedScore, ...meta });

  // ─── Season 개인 재무 구조 기준 CFO 행동 지시 룰셋 ────────────────────────────
  // 기준: 비상금 1차 1,500만원 → 최종 3,000만원, 월 투자 100/150/200만원 단계 전환,
  // ISA 연 2,000만원, 포트폴리오 나스닥100 90%(H 45% + 비H 45%) / 배당다우존스 10%.
  const PERSONAL_CFO_RULESET = {
    emergencyFloor: 15000000,
    emergencyTarget: 30000000,
    stage1EmergencyMonthly: 2000000,
    stage1InvestMonthly: 1000000,
    stage2EmergencyMonthly: 500000,
    stage2InvestMonthly: 1500000,
    stage3InvestMonthly: 2000000,
    isaAnnualLimit: n(settings.isaAnnualLimit || 20000000),
    nasdaqTarget: 0.90,
    nasdaqHSubTarget: 0.45,
    nasdaqUnhedgedSubTarget: 0.45,
    dividendTarget: 0.10,
    rebalanceBand: n(settings.rebalanceBandPct || 5) / 100,
  };
  const currentYear = new Date().getFullYear();
  const txThisYear = (data.transactions || []).filter(t => String(t.date || "").startsWith(String(currentYear)));
  const isaContributed = txThisYear
    .filter(t => `${t.account || ""} ${t.fromAccount || ""} ${t.toAccount || ""} ${t.memo || ""}`.includes("ISA"))
    .reduce((sum, t) => sum + n(t.amount), 0);
  const isaRemaining = Math.max(PERSONAL_CFO_RULESET.isaAnnualLimit - isaContributed, 0);
  const monthsLeft = Math.max(12 - new Date().getMonth(), 1);
  const isaMonthlyNeed = Math.ceil(isaRemaining / monthsLeft / 10000) * 10000;
  const portfolioRows = data.portfolio || [];
  const positionValue = (p) => n(p.qty) * n(p.currentPrice || p.price || p.avgPrice);
  const portfolioMarketValue = portfolioRows.reduce((sum, p) => sum + positionValue(p), 0);
  const classValue = (keyword) => portfolioRows.filter(p => `${p.name || ""} ${p.assetClass || ""}`.includes(keyword)).reduce((sum, p) => sum + positionValue(p), 0);
  const nasdaqValue = portfolioRows.filter(p => `${p.name || ""} ${p.assetClass || ""}`.includes("나스닥")).reduce((sum, p) => sum + positionValue(p), 0);
  const nasdaqHValue = portfolioRows.filter(p => `${p.name || ""}`.includes("나스닥100(H)") || `${p.name || ""}`.includes("Nasdaq100(H)")).reduce((sum, p) => sum + positionValue(p), 0);
  const nasdaqUnhedgedValue = Math.max(nasdaqValue - nasdaqHValue, 0);
  const dividendValue = classValue("배당");
  const investBase = Math.max(portfolioMarketValue, investmentAssets, 1);
  const nasdaqWeight = nasdaqValue / investBase;
  const dividendWeight = dividendValue / investBase;
  const nasdaqHWeight = nasdaqHValue / investBase;
  const nasdaqUnhedgedWeight = nasdaqUnhedgedValue / investBase;

  if (emergencyFund < PERSONAL_CFO_RULESET.emergencyFloor) {
    const needToFloor = Math.max(PERSONAL_CFO_RULESET.emergencyFloor - emergencyFund, 0);
    const emergencyNow = Math.min(PERSONAL_CFO_RULESET.stage1EmergencyMonthly, needToFloor);
    pushProblem("비상금 1차 기준 미달", `현재 비상금 ${fmt(emergencyFund)}원 / 1차 기준 1,500만원입니다. 1차 기준까지 ${fmt(needToFloor)}원이 부족합니다.`, "high", 10);
    pushAction("비상금 목표 대비 현황 (참고)", `비상금 목표까지 ${fmt(emergencyNow)}원 부족한 상황입니다. 비상금 배분은 직접 판단하세요.`, "high", 9, { recommendedAmount: emergencyNow, ruleId:"season-emergency-stage1" });
  } else if (emergencyFund < PERSONAL_CFO_RULESET.emergencyTarget) {
    const needToTarget = Math.max(PERSONAL_CFO_RULESET.emergencyTarget - emergencyFund, 0);
    pushProblem("비상금 최종 목표 미달", `현재 비상금 ${fmt(emergencyFund)}원 / 최종 목표 3,000만원입니다. 목표까지 ${fmt(needToTarget)}원이 남았습니다.`, "mid", 6);
    pushAction("비상금·투자 배분 기준 참고", `비상금과 투자 배분 기준 참고값입니다. 실제 배분은 직접 판단하세요.`, "mid", 7, { recommendedAmount: PERSONAL_CFO_RULESET.stage2InvestMonthly, ruleId:"season-stage2-invest" });
  } else {
    pushAction("사용자 설정 월 투자 기준 200만원 (참고)", `비상금 3,000만원 기준을 충족했으므로 월 투자 기준 참고값입니다. 실제 실행은 직접 판단하세요.`, "high", 6, { recommendedAmount: PERSONAL_CFO_RULESET.stage3InvestMonthly, ruleId:"season-full-invest" });
  }
  if (PERSONAL_CFO_RULESET.isaAnnualLimit > 0 && isaRemaining > 0) {
    const priority = isaMonthlyNeed > PERSONAL_CFO_RULESET.stage3InvestMonthly ? "high" : "mid";
    pushAction("ISA 납입 잔여 한도 현황", `${currentYear}년 ISA 추정 납입액은 ${fmt(isaContributed)}원, 잔여 한도는 ${fmt(isaRemaining)}원입니다. 남은 ${monthsLeft}개월 기준 월 ${fmt(isaMonthlyNeed)}원이 ISA 납입 잔여 한도 참고값입니다.`, priority, 5, { recommendedAmount: isaMonthlyNeed, ruleId:"season-isa-limit" });
  }
  if (portfolioMarketValue > 0) {
    if (nasdaqWeight < PERSONAL_CFO_RULESET.nasdaqTarget - PERSONAL_CFO_RULESET.rebalanceBand) {
      const need = Math.round((PERSONAL_CFO_RULESET.nasdaqTarget * investBase - nasdaqValue) / 10000) * 10000;
      pushAction("목표비중 대비 나스닥100 현황 (참고)", `현재 나스닥 비중은 ${fmtPct(nasdaqWeight * 100)}입니다. 목표 90%까지 약 ${fmt(Math.max(need, 0))}원 부족하므로 나스닥100 목표비중 현황을 참고하여 직접 판단하세요.`, "high", 6, { recommendedAmount: Math.max(need, 0), ruleId:"season-nasdaq-under" });
    } else if (nasdaqWeight > PERSONAL_CFO_RULESET.nasdaqTarget + PERSONAL_CFO_RULESET.rebalanceBand) {
      const excess = Math.round((nasdaqValue - PERSONAL_CFO_RULESET.nasdaqTarget * investBase) / 10000) * 10000;
      pushAction("나스닥100 목표비중 초과 현황 (참고)", `현재 나스닥 비중은 ${fmtPct(nasdaqWeight * 100)}로 목표 90%보다 높습니다. 약 ${fmt(Math.max(excess, 0))}원은 목표비중 초과 현황입니다. 비중 조정은 직접 판단하세요.`, "mid", 5, { recommendedAmount: Math.max(excess, 0), ruleId:"season-nasdaq-over" });
    }
    if (dividendWeight < PERSONAL_CFO_RULESET.dividendTarget - PERSONAL_CFO_RULESET.rebalanceBand) {
      const need = Math.round((PERSONAL_CFO_RULESET.dividendTarget * investBase - dividendValue) / 10000) * 10000;
      pushAction("목표비중 대비 배당 ETF 현황 (참고)", `현재 배당 비중은 ${fmtPct(dividendWeight * 100)}입니다. 목표 10%까지 약 ${fmt(Math.max(need, 0))}원 부족하므로 TIGER 미국배당다우존스 계열을 우선 보강하세요.`, "mid", 5, { recommendedAmount: Math.max(need, 0), ruleId:"season-dividend-under" });
    }
    const hedgeGap = nasdaqHWeight - PERSONAL_CFO_RULESET.nasdaqHSubTarget;
    const unhedgedGap = nasdaqUnhedgedWeight - PERSONAL_CFO_RULESET.nasdaqUnhedgedSubTarget;
    if (Math.abs(hedgeGap) > PERSONAL_CFO_RULESET.rebalanceBand || Math.abs(unhedgedGap) > PERSONAL_CFO_RULESET.rebalanceBand) {
      const buyTarget = nasdaqHWeight < nasdaqUnhedgedWeight ? "환헤지형 나스닥100(H)" : "비환헤지형 나스닥100";
      pushAction("환헤지/비헤지 비중 현황 참고", `나스닥 내부 비중은 H ${fmtPct(nasdaqHWeight * 100)} / 비H ${fmtPct(nasdaqUnhedgedWeight * 100)}입니다. 현재 비중 현황을 참고하여 직접 판단하세요.`, "mid", 4, { recommendedAmount: n(settings.triggerMonthlyInvestAmount || 2000000), ruleId:"season-hedge-balance" });
    }
  } else {
    pushAction("초기 포트폴리오 기준금액 입력", "보유수량과 현재가를 입력해야 나스닥 90% / 배당 10% 리밸런싱 지시가 정확해집니다.", "high", 4, { ruleId:"season-portfolio-data" });
  }

  if (net < 0) {
    pushProblem("월 현금흐름 적자", `이번 달 순수입이 ${fmt(net)}원입니다. 지출 구조를 먼저 확인해야 합니다.`, "high", 25-scoreConsumption);
    pushAction("이번 달 지출 TOP 3부터 줄이기", "식비·구독·카드 지출처럼 바로 조정 가능한 항목부터 확인하세요.", "high", 6);
  } else if (scoreConsumption < 15) {
    pushProblem("저축률 부족", `현재 저축률은 ${fmtPct(savingsRatePct)}입니다. 최소 20~30% 이상을 목표로 잡는 것이 좋습니다.`, "mid", 25-scoreConsumption);
    pushAction("지출 10% 절감 목표 설정", `현재 월 지출 ${fmt(expense)}원 기준으로 약 ${fmt(expense * 0.1)}원 절감을 우선 검토하세요.`, "mid", 4);
  }

  if (emergencyMonths < 3 && expense > 0) {
    const need = Math.max(expense * 3 - emergencyFund, 0);
    pushProblem("비상금 부족", `현재 비상금은 ${emergencyMonths.toFixed(1)}개월치입니다. 최소 3개월치까지 ${fmt(need)}원이 부족합니다.`, "high", 20-scoreEmergency);
    pushAction("투자 증액보다 비상금 우선 확보", `우선 ${fmt(need)}원을 비상금 목표로 분리하세요.`, "high", 8);
  } else if (emergencyMonths < 6 && expense > 0) {
    const need = Math.max(expense * 6 - emergencyFund, 0);
    pushProblem("비상금 보강 필요", `현재 비상금은 ${emergencyMonths.toFixed(1)}개월치입니다. 안정권인 6개월치까지 ${fmt(need)}원이 필요합니다.`, "mid", 20-scoreEmergency);
    pushAction("비상금 6개월치까지 단계 보강", "월 투자금 일부를 비상금 계좌로 나누는 방식을 검토하세요.", "mid", 5);
  }

  if (scoreInvestment < 15) {
    pushProblem("성장자산 비중 부족", `투자자산 비중이 ${fmtPct(investmentRatioPct)}로 낮습니다. 장기 목표 대비 성장성이 약할 수 있습니다.`, "mid", 30-scoreInvestment);
    pushAction("월 자동투자 비중 재설정", "비상금 확보 후 ETF 중심의 정기 투자 비중을 높이는 방향을 검토하세요.", "mid", 5);
  }

  if (retireTarget > 0 && retirementProgressPct < 50) {
    pushProblem("은퇴 목표 달성률 낮음", `현재 가정 기준 은퇴 목표 달성률은 ${fmtPct(retirementProgressPct)}입니다.`, "mid", 25-scoreRetirement);
    pushAction("월 투자금·은퇴나이·수익률 가정 재점검", "은퇴 시뮬레이션에서 월 투자금 10~20% 증액 시나리오를 비교하세요.", "mid", 4);
  }

  if (overBudget.length > 0) {
    pushProblem("예산 초과 발생", `${overBudget.slice(0, 3).map((b) => b.cat1).join("·")} 항목이 예산을 초과했습니다.`, "mid", overBudget.length*2);
    pushAction("예산 초과 항목 재분류", "초과 지출이 일회성인지 반복 지출인지 구분하세요.", "mid", 3);
  } else if (warnBudget.length > 0) {
    pushProblem("예산 주의 항목 존재", `${warnBudget.slice(0, 3).map((b) => b.cat1).join("·")} 항목이 예산 주의 구간입니다.`, "low", 1);
  }

  if (!problems.length) {
    pushProblem("큰 위험 신호 없음", "현재 입력된 데이터 기준으로 치명적인 재무 오류는 보이지 않습니다.", "low", 0);
    pushAction("현재 전략 유지 + 월 1회 점검", "급하게 바꾸기보다 월말마다 현금흐름과 투자 비중을 확인하세요.", "low", 2);
  }

  const sortedPriority = { high: 3, mid: 2, low: 1 };
  problems.sort((a,b)=>sortedPriority[b.priority]-sortedPriority[a.priority] || n(b.impact)-n(a.impact));
  actions.sort((a,b)=>sortedPriority[b.priority]-sortedPriority[a.priority] || n(b.expectedScore)-n(a.expectedScore));

  const scoreLosses = scoreItems
    .map((item)=>({ label:item.label, lost:Math.max(item.max-item.score,0), reason:item.reason }))
    .filter((x)=>x.lost>0)
    .sort((a,b)=>b.lost-a.lost)
    .slice(0,3);

  const baseMetrics = { income, expense, net, emergencyFund, investmentAssets, totalAssetsBase, retireTarget, retirementProgressPct, overBudgetCount:overBudget.length };
  const simulation = buildCFOScoreSimulation({ data, dashboard, dashboardDetail, financialAnalysis, baseMetrics, months:24 });

  const targetWeightSum = (data.settings?.investmentTargets||[]).reduce((sum,t)=>sum+n(t.targetWeight),0);

  const message = totalScore >= 85
    ? "현재 재무 구조는 매우 안정적입니다. 큰 방향은 유지하되, 월 1회 점검과 리밸런싱만 해도 충분합니다."
    : totalScore >= 70
      ? "현재 방향은 좋습니다. 다만 비상금·예산·은퇴 목표 중 낮은 항목을 보강하면 안정성이 더 올라갑니다."
      : totalScore >= 50
        ? "재무 구조에 관리가 필요한 구간입니다. 모든 기능을 보려 하기보다 가장 위험한 문제 1개부터 해결하는 것이 좋습니다."
        : "현재는 재무 위험 신호가 강합니다. 투자 확대보다 현금흐름과 비상금 안정화가 먼저입니다.";

  const detailedDiagnosis = [
    { label:"현금흐름", value:`월 순수입 ${fmt(net)}원`, text: income>0 ? `수입 ${fmt(income)}원 대비 지출 ${fmt(expense)}원, 저축률 ${fmtPct(savingsRatePct)}입니다.` : "수입 데이터가 부족해 현금흐름 판단 정확도가 낮습니다." },
    { label:"안전성", value:`비상금 ${emergencyMonths.toFixed(1)}개월`, text: expense>0 ? `최소 3개월, 안정권 6개월 기준으로 ${emergencyMonths<3?"위험 구간":emergencyMonths<6?"보강 구간":"안정 구간"}입니다.` : "월 지출 데이터가 있어야 비상금 개월 수를 판단할 수 있습니다." },
    { label:"성장성", value:`투자비중 ${fmtPct(investmentRatioPct)}`, text: `투자자산 ${fmt(investmentAssets)}원 / 판단 기준 총자산 ${fmt(totalAssetsBase)}원으로 계산했습니다.` },
    { label:"장기목표", value:`은퇴 ${fmtPct(retirementProgressPct)}`, text: retireTarget>0 ? `은퇴목표 ${fmt(retireTarget)}원 대비 현재/예상 진행률입니다.` : "은퇴 목표금액을 입력하면 장기 목표 달성률이 더 정확해집니다." },
  ];
  const nextPlan = [
    { month:"1개월", title: actions[0]?.title || "데이터 입력 정리", score:modelSafeScore(totalScore + (actions[0]?.expectedScore||2)), text: actions[0]?.desc || "거래·자산·포트폴리오 입력값을 먼저 정리합니다." },
    { month:"3개월", title: emergencyMonths<3?"비상금 3개월치 접근":"예산 초과 항목 안정화", score: simulation.checkpoints.find(r=>r.month===3)?.score || totalScore, text: "저축/투자 루틴이 유지되는지 확인하는 구간입니다." },
    { month:"6개월", title: "CFO 점수 재평가", score: simulation.checkpoints.find(r=>r.month===6)?.score || totalScore, text: "비상금·투자비중·은퇴 목표를 다시 계산합니다." },
  ];
  const guardSummary = {
    targetWeightSum,
    legacyWeightSum:n(data.settings?.targetNasdaqWeight)+n(data.settings?.targetNasdaqHWeight)+n(data.settings?.targetDividendWeight),
    usdHoldingsNeedFx:(data.portfolio||[]).some(p=>normalizeCurrency(p.currency)==="USD") && n(data.settings?.fxUsdKrw)<=0,
  };
  return { totalScore, status, tone, toneColor, toneBg, message, scoreItems, scoreLosses, problems: problems.slice(0, 4), actions: actions.slice(0, 4), simulation, detailedDiagnosis, nextPlan, guardSummary, sourceData:data };
}

function getEmergencyFundFromCFOData(data={}) {
  const assets = Array.isArray(data.assets) ? data.assets : [];
  const included = assets.filter(a => a.kind !== "부채" && (a.includeInEmergency || `${a.category||""} ${a.name||""}`.includes("현금") || `${a.name||""}`.includes("파킹") || `${a.name||""}`.includes("비상")));
  const sum = included.reduce((total, a) => total + n(a.current), 0);
  if (sum > 0) return sum;
  return assets.filter(a=>a.kind !== "부채").reduce((total,a)=>total+n(a.current),0);
}

function getYearlyIsaContributionFromCFOData(data={}) {
  const currentYear = new Date().getFullYear();
  const txSum = (data.transactions || [])
    .filter(t => String(t.date || "").startsWith(String(currentYear)))
    .filter(t => `${t.account || ""} ${t.fromAccount || ""} ${t.toAccount || ""} ${t.memo || ""}`.includes("ISA"))
    .reduce((sum, t) => sum + n(t.amount), 0);
  return Math.max(txSum, n(data.settings?.annualIsaContributionCurrent));
}

function buildNextCFOFlowAction(data={}, completedAction=null) {
  const settings = data.settings || {};
  const emergencyFund = getEmergencyFundFromCFOData(data);
  const emergencyFloor = 15000000;
  const emergencyTarget = 30000000;
  const isaAnnualLimit = n(settings.isaAnnualLimit || 20000000);
  const isaContributed = getYearlyIsaContributionFromCFOData(data);
  const isaRemaining = Math.max(isaAnnualLimit - isaContributed, 0);
  const monthsLeft = Math.max(12 - new Date().getMonth(), 1);
  const isaMonthlyNeed = Math.ceil(isaRemaining / monthsLeft / 10000) * 10000;
  const completedKind = completedAction ? detectCFOActionKind(completedAction) : "";

  const withFlow = (action, stepNumber, nextLabel) => ({
    ...action,
    flowStepNumber: stepNumber,
    flowNextLabel: nextLabel || "다음 단계",
    flowGenerated: true,
  });

  if (emergencyFund < emergencyFloor) {
    const need = Math.max(emergencyFloor - emergencyFund, 0);
    return withFlow({
      title:"비상금 1차 기준까지 추가 저축",
      desc:`비상금 1차 기준 1,500만원까지 ${fmt(need)}원이 남았습니다. 이 금액을 채운 뒤 ISA 납입 단계로 넘어갑니다.`,
      priority:"high",
      expectedScore:8,
      recommendedAmount:Math.min(2000000, need),
      ruleId:"flow-emergency-floor",
    }, 1, "비상금 1차 확보 후 ISA 납입");
  }

  if (isaRemaining > 0 && completedKind !== "investment") {
    return withFlow({
      title:"ISA 납입 잔여 한도 현황",
      desc:`비상금 1차 기준은 충족했습니다. ISA 잔여 한도 ${fmt(isaRemaining)}원을 남은 ${monthsLeft}개월에 나눠 월 ${fmt(isaMonthlyNeed)}원이 ISA 납입 잔여 한도 참고값입니다.`,
      priority:"high",
      expectedScore:6,
      recommendedAmount:isaMonthlyNeed,
      ruleId:"flow-isa-after-emergency",
    }, 2, "ISA 납입 후 비중 현황 확인");
  }

  if (emergencyFund < emergencyTarget) {
    const need = Math.max(emergencyTarget - emergencyFund, 0);
    return withFlow({
      title:"비상금 최종 3,000만원까지 병행 보강",
      desc:`ISA 납입을 반영했습니다. 이제 비상금 최종 목표 3,000만원까지 ${fmt(need)}원을 월 50만원 단위로 보강하세요.`,
      priority:"mid",
      expectedScore:5,
      recommendedAmount:Math.min(500000, need),
      ruleId:"flow-emergency-target",
    }, 3, "최종 비상금 확보 후 월 200만원 투자");
  }

  return withFlow({
    title:"월 200만원 전액 투자 루틴 유지",
    desc:"비상금과 ISA 납입 흐름이 안정권입니다. 다음 실행은 나스닥100 90% / 배당 10% 기준으로 월 투자 루틴을 유지하는 단계입니다.",
    priority:"mid",
    expectedScore:4,
    recommendedAmount:n(settings.monthlyInvestDefault || settings.triggerMonthlyInvestAmount || 2000000),
    ruleId:"flow-full-invest-routine",
  }, 4, "월말 리밸런싱 점검");
}

function buildCFOActionPreview(model, action, form=null) {
  const currentScore = n(model?.totalScore);
  const baseExpected = n(action?.expectedScore);
  const title = String(action?.title || "");
  const desc = String(action?.desc || "");
  const text = `${title} ${desc}`;
  const kind = form?.kind || detectCFOActionKind(action);
  const amount = Math.max(n(form?.kind === "compound" ? (n(form?.emergencyAmount) + n(form?.isaAmount)) : (form?.actualDepositAmount ?? form?.amount)), 0);
  const data = model?.sourceData || {};

  let amountFactor = 1;
  if (amount > 0) {
    if (kind === "emergency") {
      const monthlyExpense = Math.max(
        (data.transactions || [])
          .filter(t=>monthOf(t.date)===thisMonthISO() && t.type==="지출")
          .reduce((sum,t)=>sum+n(t.amount),0),
        n(data.settings?.retirementMonthlyExpense),
        1
      );
      const target = monthlyExpense * 3;
      amountFactor = clamp(amount / Math.max(target, 1), 0.2, 1.5);
    } else if (kind === "budget") {
      const selectedBudget = (data.budgets || []).find(b=>b.cat1 === form?.budgetCategory);
      const target = Math.max(n(selectedBudget?.budget) * 0.1, 100000);
      amountFactor = clamp(amount / target, 0.2, 1.5);
    } else if (kind === "investment" || kind === "retirement" || kind === "compound") {
      const monthlyInvest = Math.max(n(data.settings?.monthlyInvestDefault), n(data.settings?.triggerMonthlyInvestAmount), 100000);
      amountFactor = clamp(amount / monthlyInvest, 0.2, 1.5);
    }
  }

  const expected = Math.max(0, Math.round(baseExpected * amountFactor));
  const nextScore = clamp(currentScore + expected, 0, 100);

  let target = "재무 구조";
  let before = "현재 상태 유지";
  let after = "개선안 반영";
  let effect = expected > 0 ? `입력 금액 기준 CFO 점수 +${expected}점 예상` : "점수 변동은 작지만 관리 기준이 정리됩니다.";

  if (kind === "compound") {
    target = "비상금 + ISA 복합 실행";
    before = "비상금 저축과 투자 실행이 분리되지 않음";
    after = amount > 0 ? `비상금 ${fmt(form?.emergencyAmount)}원 + ISA ${fmt(form?.isaAmount)}원을 분리 반영` : "비상금/ISA 실행 금액을 분리 입력";
  } else if (kind === "emergency" || text.includes("비상금")) {
    target = "비상금 목표";
    before = "비상금 부족/보강 필요";
    after = amount > 0 ? `${fmt(amount)}원을 비상금 이체 거래로 반영` : "비상금 목표를 생성하고 현금 우선 배분 기준을 설정";
  } else if (kind === "budget" || text.includes("지출") || text.includes("예산")) {
    target = "월 예산";
    before = "현재 예산 유지";
    after = amount > 0 ? `${form?.budgetCategory || "선택 항목"} 예산을 ${fmt(amount)}원 절감` : "예산 절감 기준을 설정";
  } else if (kind === "investment" || text.includes("자동투자") || text.includes("투자금") || text.includes("투자")) {
    target = "투자 루틴";
    before = "투자 실행 기준 미정";
    after = amount > 0 ? `${fmt(amount)}원을 투자 거래/월 투자 기준으로 반영` : "자동 투자 트리거와 월 투자 기준값 활성화";
  } else if (kind === "retirement" || text.includes("은퇴")) {
    target = "은퇴 계획";
    before = "기존 은퇴 가정 유지";
    after = amount > 0 ? `월 투자 기준을 ${fmt(amount)}원 이상으로 보강` : "월 투자금 기준을 보강하고 은퇴 시뮬레이션 재점검";
  }

  return { currentScore, expected, nextScore, target, before, after, effect, amountFactor };
}

function detectCFOActionKind(action) {
  const text = `${action?.title || ""} ${action?.desc || ""}`;
  const hasEmergency = text.includes("비상금");
  const hasInvestment = text.includes("ISA") || text.includes("ETF") || text.includes("납입") || text.includes("매수") || text.includes("리밸런싱") || text.includes("포트폴리오") || text.includes("투자") || text.includes("자동투자") || text.includes("투자금");
  // 복합 행동은 단일 ISA 입력이 아니라 비상금/ISA를 분리 입력하도록 처리합니다.
  if (hasEmergency && hasInvestment) return "compound";
  if (hasInvestment) return "investment";
  if (hasEmergency) return "emergency";
  if (text.includes("지출") || text.includes("예산") || text.includes("절감")) return "budget";
  if (text.includes("은퇴")) return "retirement";
  return "memo";
}

function defaultCFOActionForm({ action, model, data }) {
  const kind = detectCFOActionKind(action);
  const accounts = (data?.accounts || []).filter(a=>a.active);
  const defaultFrom = accounts.find(a=>a.defaultIn)?.name || accounts[0]?.name || "";
  const defaultInvestmentTo = accounts.find(a=>String(a.name||"").includes("ISA"))?.name || accounts.find(a=>String(a.type||"").includes("증권"))?.name || accounts[1]?.name || "";
  const emergencyAccount = accounts.find(a=>String(a.name||"").includes("비상") || String(a.name||"").includes("파킹") || String(a.name||"").includes("카카오") || String(a.name||"").includes("KOFR"))?.name || accounts.find(a=>String(a.category||"").includes("현금"))?.name || defaultFrom;
  const monthlyExpense = Math.max(n(model?.detailedDiagnosis?.[0]?.expense), n(data?.settings?.retirementMonthlyExpense), 0);
  const actionAmount = n(action?.recommendedAmount || action?.amount || 0);
  const baseAmount = actionAmount > 0
    ? actionAmount
    : kind === "budget" ? 100000 : (kind === "investment" || kind === "compound") ? n(data?.settings?.monthlyInvestDefault || data?.settings?.triggerMonthlyInvestAmount || 100000) : kind === "emergency" ? Math.max(Math.round(monthlyExpense || 3000000), 100000) : 0;

  const compoundEmergencyAmount = kind === "compound" ? n(action?.emergencyAmount || 500000) : 0;
  const compoundIsaAmount = kind === "compound" ? Math.max(baseAmount - compoundEmergencyAmount, 0) : 0;

  return {
    kind,
    date: todayISO(),
    recommendedAmount: baseAmount,
    amount: baseAmount,
    actualDepositAmount: baseAmount,
    emergencyAmount: kind === "compound" ? compoundEmergencyAmount : baseAmount,
    isaAmount: kind === "compound" ? compoundIsaAmount : baseAmount,
    fromAccount: defaultFrom,
    toAccount: kind === "emergency" ? emergencyAccount : defaultInvestmentTo,
    emergencyAccount,
    investmentAccount: defaultInvestmentTo,
    budgetCategory: "식비",
    applyScope: "이번 달",
    memo: `CFO 실행 - ${action?.title || ""}`,
  };
}

function getCFOActionRuleKey(action, form={}) {
  const raw = action?.ruleId || action?.id || action?.title || "cfo-action";
  return String(raw).toLowerCase().replace(/\s+/g,"-").replace(/[^a-z0-9가-힣_-]/g,"").slice(0,80) || "cfo-action";
}

function getCFOExecutionKey(action, form={}) {
  const month = monthOf(form.date || todayISO());
  const kind = form.kind || detectCFOActionKind(action);
  const ruleKey = getCFOActionRuleKey(action, form);
  const to = String(form.toAccount || "").trim();
  return `${month}:${kind}:${ruleKey}:${to}`;
}

function getCFOExecutionDuplicateInfo(data, action, form={}) {
  const executionKey = getCFOExecutionKey(action, form);
  const executionMonth = monthOf(form.date || todayISO());
  const kind = form.kind || detectCFOActionKind(action);
  const ruleKey = getCFOActionRuleKey(action, form);
  const history = Array.isArray(data?.cfoActionHistory) ? data.cfoActionHistory : [];
  const matched = history.find((h)=>{
    if (h.executionKey && h.executionKey === executionKey) return true;
    return monthOf(h.executedDate || h.executedAt) === executionMonth && (h.kind || "") === kind && (h.ruleKey || getCFOActionRuleKey({ title:h.title }, h)) === ruleKey;
  });
  return {
    isDuplicate: !!matched,
    executionKey,
    executionMonth,
    ruleKey,
    matched,
    message: matched ? `${executionMonth}에 같은 CFO 실행이 이미 반영되었습니다. 중복 반영하면 현금·포트폴리오·ISA 납입액이 한 번 더 바뀝니다.` : "",
  };
}

function getAccountAssetCurrent(data, accountName="") {
  const idx = findAssetIndexByAccountName(data?.assets || [], accountName);
  return idx >= 0 ? n(data.assets[idx].current) : 0;
}

function getPortfolioMarketValue(data) {
  return (data?.portfolio || []).reduce((sum,p)=>{
    const qty = n(p.qty);
    const price = n(p.currentPrice || p.avgPrice);
    const fallback = n(p.targetAmount);
    return sum + (qty > 0 && price > 0 ? qty * price : fallback);
  },0);
}

function buildCFOExecutionVerification(data, action, form={}) {
  const before = migrateData({ ...data });
  const after = applyCFOActionToData(before, action, { ...form, forceRun:true, __previewOnly:true });
  const kind = form.kind || detectCFOActionKind(action);
  const from = form.fromAccount || "출금계좌";
  const to = form.toAccount || "입금계좌";
  const rows = [];
  const add = (label, beforeValue, afterValue) => rows.push({ label, before: beforeValue, after: afterValue });

  if (["investment","retirement","emergency","compound"].includes(kind)) {
    add(`${from} 현금`, `${fmt(getAccountAssetCurrent(before, from))}원`, `${fmt(getAccountAssetCurrent(after, from))}원`);
    if (kind === "emergency") {
      add(`${to} 비상금`, `${fmt(getAccountAssetCurrent(before, to))}원`, `${fmt(getAccountAssetCurrent(after, to))}원`);
    }
    if (kind === "compound") {
      const emergencyTo = form.emergencyAccount || "비상금계좌";
      add(`${emergencyTo} 비상금`, `${fmt(getAccountAssetCurrent(before, emergencyTo))}원`, `${fmt(getAccountAssetCurrent(after, emergencyTo))}원`);
    }
  }
  if (["investment","retirement","compound"].includes(kind)) {
    const investTo = kind === "compound" ? (form.investmentAccount || to) : to;
    add(`${investTo} 계좌금액`, `${fmt(getAccountAssetCurrent(before, investTo))}원`, `${fmt(getAccountAssetCurrent(after, investTo))}원`);
    add("포트폴리오 반영액", `${fmt(getPortfolioMarketValue(before))}원`, `${fmt(getPortfolioMarketValue(after))}원`);
    add("ISA 연간 납입액", `${fmt(before.settings?.annualIsaContributionCurrent)}원`, `${fmt(after.settings?.annualIsaContributionCurrent)}원`);
  }
  if (kind === "budget") {
    const cat = form.budgetCategory || "예산";
    const b0 = (before.budgets || []).find(b=>b.cat1===cat);
    const b1 = (after.budgets || []).find(b=>b.cat1===cat);
    add(`${cat} 예산`, `${fmt(b0?.budget)}원`, `${fmt(b1?.budget)}원`);
  }
  add("거래내역", `${(before.transactions || []).length}건`, `${(after.transactions || []).length}건`);
  add("CFO 실행기록", `${(before.cfoActionHistory || []).length}건`, `${(after.cfoActionHistory || []).length}건`);
  return { rows, before, after };
}

function findAssetIndexByAccountName(assets=[], accountName="") {
  const key = String(accountName || "").trim();
  if (!key) return -1;
  let idx = assets.findIndex(a => String(a.name || "").trim() === key);
  if (idx >= 0) return idx;
  idx = assets.findIndex(a => key.includes(String(a.name || "").trim()) || String(a.name || "").trim().includes(key));
  return idx;
}

function ensureAssetRow(next, { name, category="은행예금", includeInEmergency=false }) {
  const key = String(name || "").trim();
  if (!key) return -1;
  let idx = findAssetIndexByAccountName(next.assets || [], key);
  if (idx >= 0) return idx;
  next.assets = [
    ...(next.assets || []),
    { id: uid(), kind:"자산", category, name:key, current:0, previous:0, includeInEmergency, note:"CFO 자동 실행으로 생성" },
  ];
  return next.assets.length - 1;
}

function addToAssetCurrent(next, accountName, delta, options={}) {
  const idx = ensureAssetRow(next, { name: accountName, category: options.category || "은행예금", includeInEmergency: options.includeInEmergency === true });
  if (idx < 0) return;
  const prev = n(next.assets[idx].current);
  next.assets[idx] = { ...next.assets[idx], current: Math.max(prev + n(delta), 0) };
}

function buildCFOInvestmentAllocation(amount=0) {
  const total = Math.max(n(amount), 0);
  const rows = [
    { name:"TIGER 나스닥100", assetClass:"나스닥", weight:0.45, code:"133690", symbol:"133690.KS", market:"KRX ETF", currency:"KRW" },
    { name:"TIGER 나스닥100(H)", assetClass:"나스닥", weight:0.45, code:"448300", symbol:"448300.KS", market:"KRX ETF", currency:"KRW" },
    { name:"TIGER 배당다우존스", assetClass:"배당", weight:0.10, code:"458730", symbol:"458730.KS", market:"KRX ETF", currency:"KRW" },
  ];
  let used = 0;
  return rows.map((r, idx) => {
    const buyAmount = idx === rows.length - 1 ? total - used : Math.round(total * r.weight / 1000) * 1000;
    used += buyAmount;
    return { ...r, buyAmount: Math.max(buyAmount, 0) };
  }).filter(r => r.buyAmount > 0);
}

function applyPortfolioBuy(next, { accountName="ISA", allocation=[], memo="" }) {
  const rows = Array.isArray(allocation) ? allocation : [];
  rows.forEach(item => {
    const buyAmount = n(item.buyAmount);
    if (buyAmount <= 0) return;
    let idx = (next.portfolio || []).findIndex(p => String(p.name || "").trim() === item.name);
    if (idx < 0) {
      next.portfolio = [
        ...(next.portfolio || []),
        { id: uid(), account: accountName || "ISA", name:item.name, code:item.code || "", symbol:item.symbol || "", ticker:item.code || "", market:item.market || "KRX ETF", currency:item.currency || "KRW", qty:0, avgPrice:0, currentPrice:0, targetAmount:0, riskSigma:item.assetClass === "배당" ? 0.15 : 0.22, assetClass:item.assetClass || "기타", memo:"CFO 목표비중 기반으로 추가됨" },
      ];
      idx = next.portfolio.length - 1;
    }
    const row = next.portfolio[idx];
    const price = n(row.currentPrice || row.avgPrice);
    const effectivePrice = price > 0 ? price : 1;
    const prevQty = n(row.qty);
    const prevAvg = n(row.avgPrice || row.currentPrice || effectivePrice);
    const addQty = buyAmount / effectivePrice;
    const nextQty = prevQty + addQty;
    const investedBefore = prevQty * prevAvg;
    const nextAvg = nextQty > 0 ? (investedBefore + buyAmount) / nextQty : prevAvg;
    next.portfolio[idx] = {
      ...row,
      account: accountName || row.account || "ISA",
      qty: Number(nextQty.toFixed(6)),
      avgPrice: Math.round(nextAvg),
      currentPrice: price > 0 ? row.currentPrice : 1,
      targetAmount: n(row.targetAmount) + buyAmount,
      assetClass: row.assetClass || item.assetClass || "기타",
      memo: [row.memo, memo ? `CFO 자동매수 ${fmt(buyAmount)}원` : ""].filter(Boolean).join(" / "),
      lastCfoBuyAt: new Date().toISOString(),
    };
  });
}

function applyCFOActionToData(data, action, form={}) {
  if (!action) return data;
  const now = form.date || todayISO();
  const title = String(action.title || "");
  const desc = String(action.desc || "");
  const executedAt = new Date().toISOString();
  const executionId = form.executionId || uid();
  const kind = form.kind || detectCFOActionKind(action);
  const emergencyAmount = Math.max(n(form.emergencyAmount), 0);
  const isaAmount = Math.max(n(form.isaAmount ?? form.actualDepositAmount ?? form.amount), 0);
  const amount = Math.max(n(kind === "compound" ? emergencyAmount + isaAmount : (kind === "investment" || kind === "retirement" ? (form.actualDepositAmount ?? form.amount) : form.amount)), 0);
  const next = migrateData({ ...data });
  const allocation = kind === "compound" ? buildCFOInvestmentAllocation(isaAmount) : (kind === "investment" || kind === "retirement" ? buildCFOInvestmentAllocation(amount) : []);

  const duplicateInfo = getCFOExecutionDuplicateInfo(data, action, form);
  if (duplicateInfo.isDuplicate && !form.forceRun && !form.__previewOnly) {
    return data;
  }

  next.cfoActionHistory = [
    { id: executionId, executionId, title, desc, executedAt, executedDate: now, executionMonth: duplicateInfo.executionMonth, executionKey: duplicateInfo.executionKey, ruleKey: duplicateInfo.ruleKey, forcedDuplicate: !!form.forceRun, expectedScore: n(action.expectedScore), priority: action.priority || "mid", kind, recommendedAmount: n(form.recommendedAmount), actualDepositAmount: kind === "compound" ? isaAmount : amount, emergencyAmount, isaAmount, amount, fromAccount: form.fromAccount || "", toAccount: kind === "compound" ? (form.investmentAccount || form.toAccount || "ISA") : (form.toAccount || ""), emergencyAccount: form.emergencyAccount || "", investmentAccount: form.investmentAccount || "", allocation, memo: form.memo || "", verificationRows: form.verification?.rows || [], rollbackPatch: { kind, amount, emergencyAmount, isaAmount, fromAccount: form.fromAccount || "", toAccount: kind === "compound" ? (form.investmentAccount || form.toAccount || "ISA") : (form.toAccount || ""), emergencyAccount: form.emergencyAccount || "", investmentAccount: form.investmentAccount || "", allocation, budgetCategory: form.budgetCategory || "", date: now } },
    ...((next.cfoActionHistory || []).slice(0, 29)),
  ];

  const addSystemEvent = (name, amountNeeded=0, priority="중간") => {
    const exists = (next.events || []).some(e => String(e.name || "").includes(name));
    if (!exists) next.events = [...(next.events || []), { id: uid(), name, yearsFromNow: 1, amountNeeded, currentPrepared: 0, priority }];
  };
  const addTx = (tx) => { next.transactions = [{ id: uid(), date: now, executionId, ...tx }, ...(next.transactions || [])]; };

  if (kind === "compound") {
    const emergencyAccount = form.emergencyAccount || form.toAccount || "비상금";
    const investmentAccount = form.investmentAccount || form.toAccount || "ISA";
    const totalOut = emergencyAmount + isaAmount;
    addSystemEvent("🛡️ 비상금 3개월치 확보", emergencyAmount || 3000000, "높음");
    addToAssetCurrent(next, form.fromAccount, -totalOut, { category:"은행예금" });
    if (emergencyAmount > 0) {
      addToAssetCurrent(next, emergencyAccount, emergencyAmount, { category:"현금성", includeInEmergency:true });
      addTx({ type:"자산이동", cat1:"계좌이체", cat2:"내계좌간이체", amount:emergencyAmount, fromAccount:form.fromAccount || "", toAccount:emergencyAccount, memo:form.memo || `CFO 자동실행 - 비상금 저축 ${fmt(emergencyAmount)}원`, source:"CFO_COMPOUND_EMERGENCY", editable:true });
    }
    if (isaAmount > 0) {
      addToAssetCurrent(next, investmentAccount, isaAmount, { category:"주식계좌", includeInEmergency:false });
      applyPortfolioBuy(next, { accountName: investmentAccount, allocation, memo: form.memo || `CFO 자동실행 - ETF 자동매수` });
      next.settings = {
        ...next.settings,
        autoTriggerEnabled:true,
        autoBuyTriggerEnabled:true,
        triggerMonthlyInvestAmount: Math.max(n(next.settings?.triggerMonthlyInvestAmount), isaAmount, n(next.settings?.monthlyInvestDefault)),
        monthlyInvestDefault: Math.max(n(next.settings?.monthlyInvestDefault), isaAmount),
        annualIsaContributionCurrent: String(investmentAccount || "").includes("ISA") ? Math.min(n(next.settings?.isaAnnualLimit || 20000000), n(next.settings?.annualIsaContributionCurrent) + isaAmount) : n(next.settings?.annualIsaContributionCurrent),
      };
      addTx({ type:"자산이동", cat1:"계좌이체", cat2:"내계좌간이체", amount:isaAmount, fromAccount:form.fromAccount || "", toAccount:investmentAccount, memo:form.memo || `CFO 자동실행 - ${investmentAccount} 입금 ${fmt(isaAmount)}원`, source:"CFO_COMPOUND_ISA", editable:true });
      addTx({ type:"자산이동", cat1:"투자", cat2:"ETF매수", amount:isaAmount, fromAccount:investmentAccount, toAccount:investmentAccount, memo:form.memo || `CFO 자동실행 - ETF 매수 ${allocation.map(a=>`${a.name} ${fmt(a.buyAmount)}원`).join(" / ")}`, source:"CFO_COMPOUND_ISA", editable:true });
    }
  } else if (kind === "emergency") {
    addSystemEvent("🛡️ 비상금 3개월치 확보", amount || 3000000, "높음");
    addToAssetCurrent(next, form.fromAccount, -amount, { category:"은행예금" });
    addToAssetCurrent(next, form.toAccount, amount, { category:"현금성", includeInEmergency:true });
    next.settings = { ...next.settings, triggerCashAvailable: Math.max(n(next.settings?.triggerCashAvailable), amount) };
    addTx({ type:"자산이동", cat1:"계좌이체", cat2:"내계좌간이체", amount, fromAccount:form.fromAccount || "", toAccount:form.toAccount || "", memo:form.memo || `CFO 자동실행 - 비상금 ${fmt(amount)}원 이체` });
  } else if (kind === "investment" || kind === "retirement") {
    const investmentAccount = form.toAccount || "ISA";
    addToAssetCurrent(next, form.fromAccount, -amount, { category:"은행예금" });
    // 사용자가 요청한 핵심: CFO 실행 시 ISA/투자계좌의 자산 금액도 함께 증가시킵니다.
    addToAssetCurrent(next, investmentAccount, amount, { category:"주식계좌", includeInEmergency:false });
    applyPortfolioBuy(next, { accountName: investmentAccount, allocation, memo: form.memo || `CFO 자동실행 - ETF 자동매수` });
    next.settings = {
      ...next.settings,
      autoTriggerEnabled:true,
      autoBuyTriggerEnabled:true,
      triggerMonthlyInvestAmount: Math.max(n(next.settings?.triggerMonthlyInvestAmount), amount, n(next.settings?.monthlyInvestDefault)),
      monthlyInvestDefault: Math.max(n(next.settings?.monthlyInvestDefault), amount),
      annualIsaContributionCurrent: String(investmentAccount || "").includes("ISA") ? Math.min(n(next.settings?.isaAnnualLimit || 20000000), n(next.settings?.annualIsaContributionCurrent) + amount) : n(next.settings?.annualIsaContributionCurrent),
    };
    addTx({ type:"자산이동", cat1:"계좌이체", cat2:"내계좌간이체", amount, fromAccount:form.fromAccount || "", toAccount:investmentAccount, memo:form.memo || `CFO 자동실행 - ${investmentAccount} 실제 입금 ${fmt(amount)}원`, source:"CFO_AUTO_INVEST", editable:true });
    addTx({ type:"자산이동", cat1:"투자", cat2:"ETF매수", amount, fromAccount:investmentAccount, toAccount:investmentAccount, memo:form.memo || `CFO 자동실행 - ETF 매수 ${allocation.map(a=>`${a.name} ${fmt(a.buyAmount)}원`).join(" / ")}`, source:"CFO_AUTO_INVEST", editable:true });
  } else if (kind === "budget") {
    const targetCat = form.budgetCategory || "";
    next.budgets = (next.budgets || []).map(b => targetCat && b.cat1 !== targetCat ? b : { ...b, budget: Math.max(n(b.budget) - amount, 0) });
    addTx({ type:"지출", cat1:targetCat || "기타지출", cat2:"기타", amount:0, fromAccount:"", toAccount:"", memo:form.memo || `CFO 자동실행 - ${targetCat || "예산"} ${fmt(amount)}원 절감 목표` });
  } else {
    addTx({ type:"자산이동", cat1:"계좌이체", cat2:"내계좌간이체", amount:0, fromAccount:"", toAccount:"", memo:form.memo || `CFO 입력 반영 완료: ${title}` });
  }

  next.lastCfoActionAt = executedAt;
  return next;
}

function undoPortfolioBuy(next, allocation=[]) {
  (Array.isArray(allocation) ? allocation : []).forEach(item => {
    const idx = (next.portfolio || []).findIndex(p => String(p.name || "").trim() === String(item.name || "").trim());
    if (idx < 0) return;
    const row = next.portfolio[idx];
    const buyAmount = n(item.buyAmount);
    const price = n(row.currentPrice || row.avgPrice) || 1;
    const removeQty = buyAmount / price;
    next.portfolio[idx] = {
      ...row,
      qty: Math.max(n(row.qty) - removeQty, 0),
      targetAmount: Math.max(n(row.targetAmount) - buyAmount, 0),
      memo: [row.memo, `CFO 실행 되돌리기 -${fmt(buyAmount)}원`].filter(Boolean).join(" / "),
      lastCfoRollbackAt: new Date().toISOString(),
    };
  });
}

function rollbackCFOActionFromData(data, historyId) {
  const next = migrateData({ ...data });
  const history = Array.isArray(next.cfoActionHistory) ? next.cfoActionHistory : [];
  const target = history.find(h => String(h.id || h.executionId) === String(historyId));
  if (!target) return next;

  const patch = target.rollbackPatch || target;
  const kind = patch.kind || target.kind || "memo";
  const amount = Math.max(n(patch.amount ?? target.actualDepositAmount ?? target.amount), 0);
  const fromAccount = patch.fromAccount || target.fromAccount || "";
  const toAccount = patch.toAccount || target.toAccount || "";
  const allocation = patch.allocation || target.allocation || [];

  if (kind === "compound") {
    const emergencyAmount = Math.max(n(patch.emergencyAmount ?? target.emergencyAmount), 0);
    const isaAmount = Math.max(n(patch.isaAmount ?? target.isaAmount ?? target.actualDepositAmount), 0);
    const emergencyAccount = patch.emergencyAccount || target.emergencyAccount || "";
    const investmentAccount = patch.investmentAccount || patch.toAccount || target.investmentAccount || target.toAccount || "ISA";
    addToAssetCurrent(next, fromAccount, emergencyAmount + isaAmount, { category:"은행예금" });
    addToAssetCurrent(next, emergencyAccount, -emergencyAmount, { category:"현금성", includeInEmergency:true });
    addToAssetCurrent(next, investmentAccount, -isaAmount, { category:"주식계좌" });
    undoPortfolioBuy(next, allocation);
    next.settings = {
      ...next.settings,
      annualIsaContributionCurrent: String(investmentAccount || "").includes("ISA")
        ? Math.max(n(next.settings?.annualIsaContributionCurrent) - isaAmount, 0)
        : n(next.settings?.annualIsaContributionCurrent),
    };
  } else if (kind === "emergency") {
    addToAssetCurrent(next, fromAccount, amount, { category:"은행예금" });
    addToAssetCurrent(next, toAccount, -amount, { category:"현금성", includeInEmergency:true });
  } else if (kind === "investment" || kind === "retirement") {
    addToAssetCurrent(next, fromAccount, amount, { category:"은행예금" });
    addToAssetCurrent(next, toAccount, -amount, { category:"주식계좌" });
    undoPortfolioBuy(next, allocation);
    next.settings = {
      ...next.settings,
      annualIsaContributionCurrent: String(toAccount || "").includes("ISA")
        ? Math.max(n(next.settings?.annualIsaContributionCurrent) - amount, 0)
        : n(next.settings?.annualIsaContributionCurrent),
    };
  } else if (kind === "budget") {
    const cat = patch.budgetCategory || target.budgetCategory || "";
    next.budgets = (next.budgets || []).map(b => cat && b.cat1 !== cat ? b : { ...b, budget: n(b.budget) + amount });
  }

  const executionId = target.executionId || target.id;
  next.transactions = (next.transactions || []).filter(t => String(t.executionId || "") !== String(executionId));
  next.cfoActionHistory = history.filter(h => String(h.id || h.executionId) !== String(historyId));
  next.lastCfoRollbackAt = new Date().toISOString();
  next.cfoRollbackHistory = [
    { id: uid(), rolledBackHistoryId: historyId, title: target.title || "CFO 실행", amount, kind, rolledBackAt: next.lastCfoRollbackAt },
    ...((next.cfoRollbackHistory || []).slice(0, 29)),
  ];
  return next;
}

// ─── Dashboard Tab ────────────────────────────────────────────────────────────


export { addToAssetCurrent, applyCFOActionToData, applyPortfolioBuy, buildCFOActionPreview, buildCFODecisionModel, buildCFOExecutionVerification, buildCFOInvestmentAllocation, buildCFOScoreSimulation, buildNextCFOFlowAction, defaultCFOActionForm, detectCFOActionKind, ensureAssetRow, findAssetIndexByAccountName, getAccountAssetCurrent, getCFOActionRuleKey, getCFOExecutionDuplicateInfo, getCFOExecutionKey, getEmergencyFundFromCFOData, getPortfolioMarketValue, getYearlyIsaContributionFromCFOData, modelSafeScore, normalizeReturnRate, rollbackCFOActionFromData, undoPortfolioBuy };
