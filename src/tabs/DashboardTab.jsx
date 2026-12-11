// DashboardTab — seasonCore.jsx에서 분리 (탭 화면과 이 탭에서만 쓰는 도우미)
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

import { AnimatedScoreBar, AssetDonutChart, MonthlyTrendChart, arcPath, areaPath, polarToCartesian, polylinePath } from "./dashboardCharts.jsx";
import { addToAssetCurrent, applyCFOActionToData, applyPortfolioBuy, buildCFOActionPreview, buildCFODecisionModel, buildCFOExecutionVerification, buildCFOInvestmentAllocation, buildCFOScoreSimulation, buildNextCFOFlowAction, defaultCFOActionForm, detectCFOActionKind, ensureAssetRow, findAssetIndexByAccountName, getAccountAssetCurrent, getCFOActionRuleKey, getCFOExecutionDuplicateInfo, getCFOExecutionKey, getEmergencyFundFromCFOData, getPortfolioMarketValue, getYearlyIsaContributionFromCFOData, modelSafeScore, normalizeReturnRate, rollbackCFOActionFromData, undoPortfolioBuy } from "./cfoEngine.jsx";
import { CFOActionInputModal, CFODecisionDashboard, CFOExecutionHistoryPanel, CFOFlowStrip, CFOUndoToast, CountUpNumber } from "./cfoWidgets.jsx";
// ─── SVG Charts ───────────────────────────────────────────────────────────────
function buildDashboardNLP({ advanced, dashboard, dashboardDetail, financialAnalysis, budgetAnalysis, monthlySeries, eventAnalysis, taxAnalysis, futureSim, data }) {
  const score = n(advanced?.score);
  const savingsRate = n(advanced?.savingsRate);
  const emergencyMonths = n(advanced?.emergencyMonths);
  const targetRate = n(advanced?.targetRate);
  const net = n(dashboard?.net);
  const expense = n(dashboard?.expense);
  const income = n(dashboard?.income);
  const netWorth = n(dashboard?.netWorth);
  const totalInvest = n(financialAnalysis?.total);
  const validationIssues = n(dashboardDetail?.totalValidationIssues);
  const overBudgets = (budgetAnalysis || []).filter(b => b.status === "초과");
  const warningBudgets = (budgetAnalysis || []).filter(b => b.status === "주의");
  const rows = financialAnalysis?.rows || [];
  const totalInvested = rows.reduce((sum, r) => sum + n(r.invested), 0);
  const totalProfit = totalInvest - totalInvested;
  const totalReturn = totalInvested > 0 ? totalProfit / totalInvested * 100 : 0;
  const concentrated = rows.filter(r => r.state === "쏠림 경고");
  const last6 = (monthlySeries || []).slice(-6);
  const avgNet = last6.length ? last6.reduce((sum, r) => sum + n(r.net), 0) / last6.length : 0;
  const deficitMonths = last6.filter(r => n(r.net) < 0).length;
  const urgentEvents = (eventAnalysis || []).filter(e => n(e.yearsFromNow) <= 1 && n(e.shortage) > 0);
  const eventNeed = (eventAnalysis || []).reduce((sum, e) => sum + n(e.monthlyNeed), 0);
  const eventTarget = (eventAnalysis || []).reduce((sum, e) => sum + n(e.amountNeeded), 0);
  const eventPrepared = (eventAnalysis || []).reduce((sum, e) => sum + n(e.currentPrepared), 0);
  const eventRate = eventTarget > 0 ? eventPrepared / eventTarget * 100 : 0;
  const pensionValue = (taxAnalysis || []).filter(t => ["연금저축", "IRP"].includes(t.name)).reduce((sum, t) => sum + n(t.value), 0);
  const taxableTax = (taxAnalysis || []).filter(t => t.name === "일반계좌").reduce((sum, t) => sum + n(t.estimatedTax), 0);
  const finalSim = Array.isArray(futureSim) && futureSim.length ? futureSim[futureSim.length - 1] : null;
  const projectedRetirement = n(finalSim?.total || dashboardDetail?.retirementRow?.total || 0);
  const targetAmount = n(data?.settings?.retirementTargetAmount || 0);
  const projectedGap = targetAmount > 0 ? projectedRetirement - targetAmount : 0;

  let tone = "accent";
  let icon = "🧭";
  let title = "통합 재무 결론";
  let conclusion = "현재 재무 상태는 대시보드·가계부·포트폴리오·절세·목표·시뮬레이션을 함께 봐야 정확합니다.";
  const reasons = [];
  const actions = [];
  const linked = [];

  if (score >= 80) { tone = "green"; icon = "✅"; conclusion = "현재 재무 흐름은 안정적입니다. 현금흐름을 유지하면서 투자·절세·목표 적립을 정기 점검하는 단계입니다."; }
  else if (score >= 65) { tone = "accent"; icon = "📊"; conclusion = "전체적으로는 양호하지만, 몇 가지 연결 지표를 조정하면 장기 목표 달성 가능성을 더 높일 수 있습니다."; }
  else if (score >= 50) { tone = "amber"; icon = "⚠️"; conclusion = "현재는 관리가 필요한 구간입니다. 투자 확대보다 현금흐름·예산·비상금·목표 적립 순서를 먼저 정리하는 것이 좋습니다."; }
  else { tone = "red"; icon = "🚨"; conclusion = "현재는 위험 신호가 있습니다. 지출·비상금·입력 오류를 먼저 정리한 뒤 투자와 은퇴 시뮬레이션을 다시 확인하는 것이 안전합니다."; }

  if (income <= 0 && expense <= 0) {
    conclusion = "아직 이번 달 수입·지출 데이터가 부족합니다. 거래 입력이 쌓이면 다른 분석 탭까지 연결해 통합 결론을 계산합니다.";
    reasons.push("이번 달 거래내역이 부족하여 현금흐름 판단 정확도가 낮습니다.");
    actions.push({ tag: "입력", label: "이번 달 수입·지출 먼저 입력" });
  } else {
    reasons.push(`현금흐름 ${fmt(net)}원, 저축률 ${fmtPct(savingsRate)}, 비상금 ${emergencyMonths.toFixed(1)}개월치입니다.`);
    reasons.push(`투자자산 ${fmt(totalInvest)}원, 전체 투자수익률 ${fmtPct(totalReturn)}, 은퇴 목표 달성률 ${fmtPct(targetRate)}입니다.`);
    reasons.push(`목표 준비율 ${fmtPct(eventRate)}, 예상 은퇴자산 ${fmt(projectedRetirement)}원입니다.`);
  }

  linked.push({ icon: net >= 0 ? "💵" : "🔻", title: "현금흐름", text: net >= 0 ? `이번 달 ${fmt(net)}원 흑자입니다. 투자·목표 적립 재원으로 활용 가능합니다.` : `이번 달 ${fmt(Math.abs(net))}원 적자입니다. 투자 증액보다 지출 조정이 우선입니다.`, tone: net >= 0 ? "green" : "red" });
  linked.push({ icon: overBudgets.length ? "💸" : warningBudgets.length ? "👀" : "📋", title: "가계부·예산", text: overBudgets.length ? `${overBudgets.length}개 예산 초과: ${overBudgets.slice(0,2).map(b=>b.cat1).join("·")} 우선 조정` : warningBudgets.length ? `${warningBudgets[0].cat1} 항목이 예산 80% 이상입니다.` : "예산 초과 항목이 크지 않습니다.", tone: overBudgets.length ? "red" : warningBudgets.length ? "amber" : "green" });
  linked.push({ icon: totalReturn >= 0 ? "📈" : "📉", title: "포트폴리오", text: rows.length ? `투자수익률 ${fmtPct(totalReturn)}, 평가손익 ${fmt(totalProfit)}원${concentrated.length ? `, 쏠림 경고 ${concentrated.length}건` : ""}` : "보유 종목을 입력하면 수익률·비중·쏠림 리스크를 연결합니다.", tone: !rows.length ? "info" : concentrated.length ? "amber" : totalReturn >= 0 ? "green" : "red" });
  linked.push({ icon: taxableTax > 0 ? "💡" : "🧾", title: "세금·절세", text: taxableTax > 0 ? `일반계좌 예상 세금 노출 ${fmt(taxableTax)}원입니다. ISA·연금계좌 활용을 검토하세요.` : `연금/IRP 평가액 ${fmt(pensionValue)}원, 큰 세금 노출은 제한적입니다.`, tone: taxableTax > 0 ? "amber" : "green" });
  linked.push({ icon: urgentEvents.length ? "⏰" : "🎯", title: "목표·이벤트", text: urgentEvents.length ? `1년 이내 부족 목표 ${urgentEvents.length}개가 있습니다. 월 ${fmt(urgentEvents.reduce((sum,e)=>sum+n(e.monthlyNeed),0))}원 우선 배정이 필요합니다.` : `전체 목표 준비율 ${fmtPct(eventRate)}, 월 필요 적립액 ${fmt(eventNeed)}원입니다.`, tone: urgentEvents.length ? "red" : eventRate >= 70 ? "green" : "accent" });
  linked.push({ icon: projectedGap >= 0 ? "🏁" : "🧮", title: "미래 시뮬레이션", text: targetAmount > 0 ? (projectedGap >= 0 ? `은퇴 목표 대비 ${fmt(projectedGap)}원 초과 예상입니다.` : `은퇴 목표 대비 ${fmt(Math.abs(projectedGap))}원 부족 예상입니다. 월 투자금·수익률·은퇴나이 가정 점검이 필요합니다.`) : "은퇴 목표금액을 설정하면 부족/초과 금액을 연결합니다.", tone: targetAmount <= 0 ? "info" : projectedGap >= 0 ? "green" : "amber" });

  if (net < 0) actions.push({ tag: "현금흐름", label: "이번 달 적자 원인부터 확인" });
  if (deficitMonths >= 2) actions.push({ tag: "추세", label: `최근 6개월 중 적자 ${deficitMonths}개월 원인 점검` });
  if (savingsRate < 20 && income > 0) actions.push({ tag: "저축률", label: "고정비·변동비를 줄여 저축률 20% 이상 회복" });
  if (emergencyMonths < 3 && expense > 0) actions.push({ tag: "비상금", label: "투자 증액보다 비상금 3개월치 우선 확보" });
  else if (emergencyMonths < 6 && expense > 0) actions.push({ tag: "안전", label: "비상금 6개월치까지 단계적으로 보강" });
  if (overBudgets.length) actions.push({ tag: "예산", label: `${overBudgets.slice(0,2).map(b=>b.cat1).join("·")} 예산 초과 항목 조정` });
  if (concentrated.length) actions.push({ tag: "리밸런싱", label: `${concentrated[0].name} 비중 쏠림 점검` });
  if (taxableTax > 100000) actions.push({ tag: "절세", label: "일반계좌 세금 노출을 절세계좌와 비교" });
  if (urgentEvents.length) actions.push({ tag: "목표", label: `${urgentEvents[0].name} 우선 적립 계획 설정` });
  if (targetRate < 70 && totalInvest > 0) actions.push({ tag: "은퇴", label: "월 투자금·기대수익률·은퇴나이 가정 재점검" });
  if (validationIssues > 0) actions.push({ tag: "데이터", label: `입력 점검 ${validationIssues}건 먼저 수정` });
  if (!actions.length) actions.push({ tag: "유지", label: "현재 전략 유지, 월 1회 리밸런싱·절세·목표 점검" });

  const message = `${conclusion}\n\n근거: ${reasons.slice(0,3).join(" ")} 현재 순자산은 ${fmt(netWorth)}원이며, 최근 6개월 평균 현금흐름은 ${fmt(avgNet)}원입니다.`;
  return { icon, title, tone, message, actions: actions.slice(0, 5), linked: linked.slice(0, 6) };
}

function DashboardAdvicePanel({ nlp }) {
  const actionList = Array.isArray(nlp?.actions) ? nlp.actions : [];
  return (
    <div className="card dashboard-advice-card">
      <div className="card-title">
        <h3>요약 및 결과 · 자동 조언</h3>
        <span className={`badge ${
          nlp.tone === "green" ? "badge-green" :
          nlp.tone === "amber" ? "badge-amber" :
          nlp.tone === "red" ? "badge-red" : "badge-accent"
        }`}>자동 분석</span>
      </div>

      <NaturalInsightCard
        icon={nlp.icon}
        title={nlp.title}
        message={nlp.message}
        tone={nlp.tone}
        actions={actionList}
        compact
      />

      {Array.isArray(nlp.linked) && nlp.linked.length > 0 && (
        <div className="dashboard-linked-grid">
          {nlp.linked.map((x, i) => (
            <div key={i} className={`dashboard-linked-card ${x.tone || "info"}`}>
              <span>{x.icon}</span>
              <div>
                <strong>{x.title}</strong>
                <p>{x.text}</p>
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="dashboard-advice-list">
        {actionList.map((a, i) => (
          <div key={i} className="dashboard-advice-item">
            <span className="dashboard-advice-no">{i + 1}</span>
            <div>
              <strong>{a.label}</strong>
              <p>{a.tag} 관점에서 우선 실행할 항목입니다.</p>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

// ─── 개인 CFO 판단 로직: 점수 → 이유 → 행동 → 점수상승 시뮬레이션 ────────────────────────────────
function DashboardQuickEntryPanel({ data, update }) {
  const [quickModal, setQuickModal] = useState(null);
  const activeAccounts = (data?.accounts || []).filter(a => a.active !== false).map(a => a.name).filter(Boolean);
  const transactions = Array.isArray(data?.transactions) ? data.transactions : [];
  const thisMonth = todayISO().slice(0, 7);
  const monthRows = transactions.filter(t => String(t.date || "").slice(0, 7) === thisMonth);
  const monthExpense = monthRows.filter(t => t.type === "지출").reduce((sum, t) => sum + n(t.amount), 0);
  const monthIncome = monthRows.filter(t => t.type === "수입").reduce((sum, t) => sum + n(t.amount), 0);
  const recentRows = transactions.slice(-3).reverse();

  const openQuick = (config) => setQuickModal(config);

  return (
    <>
      <div className="dashboard-quick-entry card compact">
        <div className="dq-head">
          <div>
            <span className="dq-eyebrow">빠른 입력</span>
            <h3>메인에서 바로 기록하고, 상세 입력은 터치로 열기</h3>
            <p>자주 쓰는 입력은 한 번에 열고, 세부 분류·계좌·분배 내역은 전용 입력창에서 확인 후 저장합니다.</p>
          </div>
          <button className="dq-all-btn" onClick={() => openQuick({ mode:"split" })}>전체 입력 열기</button>
        </div>

        <div className="dq-action-grid">
          <button className="dq-action-card expense" onClick={() => openQuick({ mode:"normal", type:"지출" })}>
            <span className="dq-action-icon">💳</span>
            <strong>지출 입력</strong>
            <em>식비·쇼핑·카드 사용</em>
            <b>이번 달 {fmt(monthExpense)}원</b>
          </button>
          <button className="dq-action-card income" onClick={() => openQuick({ mode:"normal", type:"수입" })}>
            <span className="dq-action-icon">💰</span>
            <strong>수입 입력</strong>
            <em>급여·배당·환급</em>
            <b>이번 달 {fmt(monthIncome)}원</b>
          </button>
          <button className="dq-action-card split" onClick={() => openQuick({ mode:"split" })}>
            <span className="dq-action-icon">🧩</span>
            <strong>비상금·투자 분배</strong>
            <em>비상금 / ISA / 연금 / 생활비</em>
            <b>분리 저장</b>
          </button>
        </div>

        <div className="dq-mini-footer">
          <div>
            <span>최근 입력</span>
            {recentRows.length === 0 ? (
              <p>아직 입력된 거래가 없습니다.</p>
            ) : (
              <p>{recentRows.map(t => `${t.type || "거래"} ${fmt(t.amount)}원`).join(" · ")}</p>
            )}
          </div>
          <button className="dq-detail-link" onClick={() => openQuick({ mode:"guide" })}>입력 검증 기준 보기</button>
        </div>
      </div>

      {quickModal && (
        <QuickAddModal
          data={data}
          update={update}
          accountNamesIn={activeAccounts}
          accountNamesOut={activeAccounts}
          initialMode={quickModal.mode || "split"}
          initialType={quickModal.type || "지출"}
          onClose={() => setQuickModal(null)}
        />
      )}
    </>
  );
}

function DashboardTab({ data, update, dashboard, dashboardDetail, dashboardChartData, financialAnalysis, budgetAnalysis, monthlySeries, eventAnalysis, taxAnalysis, futureSim, anomalyAlerts }) {
  const recentTx=dashboardDetail.recentTx||[];
  const topExp=dashboardDetail.topExpenseCats||[];
  const streak = useStreak(data.transactions || []);
  const prevScoreRef = useRef(null);

  const advanced=useMemo(()=>{
    const rows=dashboardChartData.monthlyTrend||[];
    const curMonth=rows[rows.length-1]||{income:dashboard.income,expense:dashboard.expense,net:dashboard.net};
    const prevMonth=rows[rows.length-2]||{income:0,expense:0,net:0};
    const income=n(curMonth.income), expense=n(curMonth.expense), net=n(curMonth.net);
    const prevNet=n(prevMonth.net), prevExpense=n(prevMonth.expense);
    const savingsRate=income>0 ? (net/income)*100 : 0;
    const monthlyInvest=n(data.settings?.monthlyInvestDefault||0);
    const investRate=income>0 ? (monthlyInvest/income)*100 : 0;
    const debtRatio=dashboard.totalAssets>0 ? (dashboard.totalLiabs/dashboard.totalAssets)*100 : 0;
    const emergencyMonths=expense>0 ? n(dashboardDetail.emergencyFund)/expense : 0;
    const budgetOver=(budgetAnalysis||[]).filter(b=>b.status==="초과").length;
    const target=n(data.settings?.retirementTargetAmount||dashboardChartData.retirementTarget||0);
    const projected=n(dashboardDetail.retirementRow?.total||dashboardChartData.retirementProjected||0);
    const targetRate=target>0 ? projected/target*100 : 0;
    const expenseChange=prevExpense>0 ? (expense-prevExpense)/prevExpense*100 : 0;
    const netChange=prevNet!==0 ? (net-prevNet)/Math.abs(prevNet)*100 : 0;

    let score=50;
    score += clamp(savingsRate, -20, 50)*0.45;
    score += clamp(investRate, 0, 50)*0.25;
    score += clamp(emergencyMonths, 0, 12)*2.1;
    score -= clamp(debtRatio, 0, 80)*0.22;
    score -= budgetOver*6;
    score += targetRate>=100 ? 8 : targetRate>=70 ? 4 : 0;
    score=clamp(Math.round(score),0,100);

    const grade=score>=80?"우수":score>=65?"양호":score>=50?"주의":"위험";
    const tone=score>=80?"green":score>=65?"accent":score>=50?"amber":"red";

    const topBudget=[...(budgetAnalysis||[])].sort((a,b)=>n(b.rate)-n(a.rate)).slice(0,3);
    const issueCards=[];
    if(savingsRate<20) issueCards.push({icon:"💧",title:"저축률 점검",text:`현재 저축률 ${fmtPct(savingsRate)}입니다. 지출 또는 투자 여력을 점검하세요.`,tone:"warn"});
    if(emergencyMonths<3) issueCards.push({icon:"🛟",title:"비상금 부족",text:`현재 비상금은 약 ${emergencyMonths.toFixed(1)}개월치입니다. 최소 3~6개월치를 권장합니다.`,tone:"danger"});
    if(budgetOver>0) issueCards.push({icon:"💸",title:"예산 초과",text:`${budgetOver}개 항목이 예산을 초과했습니다.`,tone:"warn"});
    if(expenseChange>20) issueCards.push({icon:"📈",title:"지출 급증",text:`전월 대비 지출이 ${fmtPct(expenseChange)} 증가했습니다.`,tone:"warn"});
    if(dashboardDetail.totalValidationIssues>0) issueCards.push({icon:"🔍",title:"입력 점검",text:`거래 입력 이슈 ${dashboardDetail.totalValidationIssues}건을 확인하세요.`,tone:"info"});
    if(anomalyAlerts&&anomalyAlerts.length>0){
      anomalyAlerts.slice(0,3).forEach(a=>{
        issueCards.push({icon:a.level==="danger"?"🚨":"⚠️",title:`${a.cat} 이상 지출`,text:a.msg,tone:a.level==="danger"?"red":"warn"});
      });
    }
    if(issueCards.length===0) issueCards.push({icon:"✅",title:"특이 이슈 없음",text:"이번 달 주요 재무 이상 신호가 크지 않습니다.",tone:"green"});

    const actions=[];
    if(budgetOver>0) actions.push({title:"예산 초과 항목부터 조정",desc:topBudget.filter(b=>b.status==="초과").map(b=>b.cat1).join(" · ") || "지출 항목",tag:"지출"});
    if(emergencyMonths<6) actions.push({title:"비상금 우선 보강",desc:`현재 ${emergencyMonths.toFixed(1)}개월치 → 6개월치까지 보강`,tag:"안전"});
    if(targetRate<100) actions.push({title:"월 투자금 점검",desc:`목표 달성률 ${fmtPct(targetRate)} 기준, 투자금 증액 여지 검토`,tag:"투자"});
    if(data.settings?.annualPensionContribution < data.settings?.pensionAnnualTaxCreditLimit) actions.push({title:"연금/IRP 절세 여력 확인",desc:"세액공제 한도 미사용분이 있는지 확인",tag:"절세"});
    if(actions.length===0) actions.push({title:"현재 전략 유지",desc:"큰 이탈 없이 관리되고 있습니다.",tag:"유지"});

    return {income,expense,net,savingsRate,investRate,debtRatio,emergencyMonths,score,grade,tone,expenseChange,netChange,targetRate,topBudget,issueCards:issueCards.slice(0,4),actions:actions.slice(0,4)};
  },[data,dashboard,dashboardDetail,dashboardChartData,budgetAnalysis]);

  const dashboardNLP = useMemo(
    () => buildDashboardNLP({ advanced, dashboard, dashboardDetail, financialAnalysis, budgetAnalysis, monthlySeries, eventAnalysis, taxAnalysis, futureSim, data }),
    [advanced, dashboard, dashboardDetail, financialAnalysis, budgetAnalysis, monthlySeries, eventAnalysis, taxAnalysis, futureSim, data]
  );

  const cfoDecisionModel = useMemo(
    () => buildCFODecisionModel({ data, dashboard, dashboardDetail, financialAnalysis, budgetAnalysis, futureSim }),
    [data, dashboard, dashboardDetail, financialAnalysis, budgetAnalysis, futureSim]
  );

  const [cfoUndoState, setCfoUndoState] = useState(null);
  const handleCFOExecuteAction = (action, form) => {
    if (!action || !update) return;
    const previousData = JSON.parse(JSON.stringify(data));
    update(d=>applyCFOActionToData(d, action, form));
    setCfoUndoState({
      available: true,
      title: action.title,
      previousData,
      createdAt: Date.now(),
    });
  };
  const handleCFOUndoAction = () => {
    if (!cfoUndoState?.previousData || !update) return;
    update(()=>cfoUndoState.previousData);
    setCfoUndoState(null);
  };

  const handleCFORollbackHistory = (historyId) => {
    if (!historyId || !update) return;
    const previousData = JSON.parse(JSON.stringify(data));
    const target = (data.cfoActionHistory || []).find(h => String(h.id || h.executionId) === String(historyId));
    update(d=>rollbackCFOActionFromData(d, historyId));
    setCfoUndoState({
      available: true,
      title: `${target?.title || "CFO 실행"} 되돌림`,
      previousData,
      createdAt: Date.now(),
    });
  };


  const healthColor=advanced.tone==="green"?"var(--green)":advanced.tone==="accent"?"var(--accent)":advanced.tone==="amber"?"var(--amber)":"var(--red)";
  const healthBg=advanced.tone==="green"?"var(--green-bg)":advanced.tone==="accent"?"var(--accent-bg)":advanced.tone==="amber"?"var(--amber-bg)":"var(--red-bg)";

  const hasAnyData = data.transactions.length > 0 || data.assets.length > 0 || data.portfolio.length > 0;
  const userName = data.settings?.userName || "";

  return (
    <div className="stack dashboard-pro">
      {/* 성취 피드백 토스트 */}
      <AchievementToast advanced={advanced} prevScoreRef={prevScoreRef}/>

      {/* 월간 리포트 자동 알림 배너 (매월 1~7일) */}
      {(() => {
        const today = new Date();
        const day = today.getDate();
        const prevM = new Date(today.getFullYear(), today.getMonth() - 1, 1);
        const prevMonthKey = `${prevM.getFullYear()}-${String(prevM.getMonth()+1).padStart(2,"0")}`;
        const dismissKey = `season-report-banner-${prevMonthKey}`;
        const [dismissed, setDismissed] = useState(() => !!localStorage.getItem(dismissKey));
        const hasPrevData = monthlySeries.some(r => r.month === prevMonthKey);
        if (day > 7 || dismissed || !hasPrevData) return null;
        const prev = monthlySeries.find(r => r.month === prevMonthKey) || {};
        const netSign = prev.net >= 0 ? "흑자" : "적자";
        const netAbs = Math.abs(prev.net || 0);
        return (
          <div className="report-banner">
            <div className="report-banner-icon">📋</div>
            <div className="report-banner-body">
              <div className="report-banner-title">{prevMonthKey} 리포트가 준비됐어요</div>
              <div className="report-banner-desc">
                지난달 {netSign} {fmt(netAbs)}원 · 수입 {fmt(prev.income||0)}원 · 지출 {fmt(prev.expense||0)}원
              </div>
            </div>
            <button
              className="report-banner-btn"
              onClick={() => window.dispatchEvent(new CustomEvent("season-settab", {detail:"monthlyReport"}))}
            >
              리포트 보기 →
            </button>
            <button
              className="report-banner-close"
              onClick={() => { localStorage.setItem(dismissKey,"1"); setDismissed(true); }}
            >✕</button>
          </div>
        );
      })()}

      {/* 사용자 이름 인사 + streak */}
      <div className="dashboard-greeting-row">
        {userName && (
          <div className="dashboard-greeting">
            안녕하세요, <strong>{userName}</strong>님 👋
          </div>
        )}
        {streak >= 3 && (
          <div className="streak-badge">
            🔥 {streak}일 연속 기록 중
          </div>
        )}
      </div>

      {/* 빈 상태 가이드 — 데이터가 없을 때만 표시 */}
      {!hasAnyData && (
        <div className="empty-state-banner">
          <div className="esb-icon">🌱</div>
          <div className="esb-body">
            <div className="esb-title">아직 데이터가 없어요</div>
            <div className="esb-desc">거래를 입력하거나 자산을 등록하면 여기에 분석이 표시돼요.</div>
            <div className="esb-steps">
              <div className="esb-step"><span className="esb-num">1</span>오른쪽 아래 <strong>+</strong> 버튼으로 첫 거래 입력</div>
              <div className="esb-step"><span className="esb-num">2</span><strong>자산·부채</strong> 탭에서 은행·투자 잔고 등록</div>
              <div className="esb-step"><span className="esb-num">3</span><strong>거래내역 → SMS 가져오기</strong>로 한 번에 불러오기</div>
            </div>
          </div>
        </div>
      )}

      <DashboardAdvicePanel nlp={dashboardNLP} />
      <CFODecisionDashboard model={cfoDecisionModel} data={data} onExecuteAction={handleCFOExecuteAction} onUndoAction={handleCFOUndoAction} undoState={cfoUndoState} onRollbackHistory={handleCFORollbackHistory} />
      <AICoachPanel coach={buildIntegratedCoach({ area:"대시보드", data, dashboard, dashboardDetail, financialAnalysis, budgetAnalysis, taxAnalysis, futureSim, eventAnalysis, monthlySeries })}/>
      <DashboardQuickEntryPanel data={data} update={update} />

      <div className="dashboard-hero">
        <div className="health-card">
          <div className="row-between">
            <div>
              <div className="kpi-label"><TermTip term="CFO Score">재무 건강도</TermTip> <span style={{fontSize:10,opacity:.6}}>(참고)</span></div>
              <div className="health-score" style={{color:healthColor}}>{advanced.score}<span>/100</span></div>
              <div className="health-grade" style={{background:healthBg,color:healthColor}}>{advanced.grade}</div>
            </div>
            <GoalGauge value={advanced.score} target={100} title="재무 건강 점수"/>
          </div>
        </div>
        <div className="dashboard-summary-grid">
          <div className="mini-metric">
            <span><TermTip term="저축률">저축률</TermTip></span>
            <strong className={advanced.savingsRate>=20?"text-green":"text-red"}>{fmtPct(advanced.savingsRate)}</strong>
            <small>이번달 순수입 / 수입</small>
          </div>
          <div className="mini-metric">
            <span>투자율</span>
            <strong className="text-accent">{fmtPct(advanced.investRate)}</strong>
            <small>월 투자계획 기준</small>
          </div>
          <div className="mini-metric">
            <span><TermTip term="비상금">비상금</TermTip></span>
            <strong className={advanced.emergencyMonths>=6?"text-green":advanced.emergencyMonths>=3?"text-accent":"text-red"}>{advanced.emergencyMonths.toFixed(1)}개월</strong>
            <small>월 지출 기준</small>
          </div>
          <div className="mini-metric">
            <span>목표 달성</span>
            <strong className="text-accent">{fmtPct(advanced.targetRate)}</strong>
            <small>은퇴 목표 대비</small>
          </div>
        </div>
      </div>

      {/* ── KPI 카드 개인화 ── */}
      {(() => {
        const ALL_KPIS = [
          { id:"netWorth",      label:"순자산",         unit:"원", getValue:()=>dashboard.netWorth,              accent:true,  tone:undefined,                                   tooltip:"총 자산에서 부채를 뺀 나의 실질 재산 (자산+투자-부채)" },
          { id:"cashflow",      label:"이번달 현금흐름", unit:"원", getValue:()=>dashboard.net,                   accent:false, tone:dashboard.net>=0?"green":"red",               tooltip:"이번달 수입에서 지출을 뺀 금액. 플러스면 흑자, 마이너스면 적자" },
          { id:"portfolio",     label:"총 투자자산",     unit:"원", getValue:()=>financialAnalysis.total,         accent:false, tone:undefined,                                   tooltip:"포트폴리오에 등록된 주식·ETF의 현재가 기준 총 평가금액" },
          { id:"emergency",     label:"비상금",          unit:"원", getValue:()=>dashboardDetail.emergencyFund,   accent:false, tone:undefined,                                   tooltip:"즉시 인출 가능한 현금성 자산. 월 지출의 3~6개월치 권장" },
          { id:"income",        label:"이번달 수입",     unit:"원", getValue:()=>dashboard.income,                accent:false, tone:"green",                                     tooltip:"이번달 수입 합계" },
          { id:"expense",       label:"이번달 지출",     unit:"원", getValue:()=>dashboard.expense,               accent:false, tone:"red",                                       tooltip:"이번달 지출 합계" },
          { id:"savingsRate",   label:"저축률",          unit:"%",  getValue:()=>advanced.savingsRate,            accent:false, tone:advanced.savingsRate>=20?"green":"red",       tooltip:"수입 대비 저축·투자 비율. 20% 이상 권장" },
          { id:"assets",        label:"총 자산",         unit:"원", getValue:()=>dashboard.totalAssets,           accent:false, tone:undefined,                                   tooltip:"자산 탭에 등록된 모든 자산의 합계" },
          { id:"liabilities",   label:"총 부채",         unit:"원", getValue:()=>dashboard.totalLiabs,            accent:false, tone:dashboard.totalLiabs>0?"red":undefined,      tooltip:"자산 탭에 등록된 모든 부채의 합계" },
          { id:"healthScore",   label:"재무 건강도",     unit:"점", getValue:()=>advanced.score,                  accent:false, tone:advanced.tone==="green"?"green":advanced.tone==="red"?"red":undefined, tooltip:"CFO Score: 저축률·비상금·투자율·부채비율 종합 점수 (0~100)" },
        ];
        const DEFAULT_PINNED = ["netWorth","cashflow","portfolio","emergency"];
        const pinned = (data.settings?.pinnedKpis || DEFAULT_PINNED).slice(0,4);
        const [editing, setEditing] = useState(false);
        const [draft, setDraft] = useState(pinned);
        const toggle = (id) => setDraft(prev =>
          prev.includes(id) ? prev.filter(x=>x!==id) : prev.length < 4 ? [...prev, id] : prev
        );
        const save = () => {
          update(d => ({...d, settings:{...d.settings, pinnedKpis: draft}}));
          setEditing(false);
        };
        const displayed = pinned.map(id => ALL_KPIS.find(k=>k.id===id)).filter(Boolean);
        return (
          <div>
            <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:8}}>
              <span style={{fontSize:11,fontWeight:700,color:"var(--text3)",letterSpacing:".06em",textTransform:"uppercase"}}>주요 지표</span>
              <button
                onClick={()=>{setDraft(pinned);setEditing(!editing);}}
                style={{fontSize:11,color:"var(--text3)",background:"none",border:"none",cursor:"pointer",fontFamily:"inherit",fontWeight:600,padding:"2px 6px",borderRadius:6}}
              >
                {editing ? "취소" : "⚙ 편집"}
              </button>
            </div>
            {editing ? (
              <div className="kpi-edit-panel">
                <div className="kpi-edit-hint">원하는 지표 4개를 선택하세요 ({draft.length}/4)</div>
                <div className="kpi-edit-grid">
                  {ALL_KPIS.map(k => (
                    <button
                      key={k.id}
                      className={`kpi-edit-chip ${draft.includes(k.id) ? "sel" : ""}`}
                      onClick={()=>toggle(k.id)}
                    >
                      {draft.includes(k.id) && <span className="kpi-edit-check">✓</span>}
                      {k.label}
                    </button>
                  ))}
                </div>
                <button
                  className="kpi-edit-save"
                  onClick={save}
                  disabled={draft.length === 0}
                >
                  저장
                </button>
              </div>
            ) : (
              <div className="kpi-grid">
                {displayed.map(k => (
                  <KpiCard
                    key={k.id}
                    label={k.label}
                    value={k.unit==="%"?k.getValue():k.getValue()}
                    unit={k.unit}
                    accent={k.accent}
                    tone={k.tone}
                    tooltip={k.tooltip}
                  />
                ))}
              </div>
            )}
          </div>
        );
      })()}

      <div className="g3">
        <div className="card">
          <div className="card-title"><h3>이번달 핵심 요약</h3></div>
          <div className="stat-row"><span className="stat-label">수입</span><span className="stat-value text-green">{fmt(dashboard.income)}원</span></div>
          <div className="stat-row"><span className="stat-label">지출</span><span className="stat-value text-red">{fmt(dashboard.expense)}원</span></div>
          <div className="stat-row"><span className="stat-label">순수입</span><span className={`stat-value ${dashboard.net>=0?"text-green":"text-red"}`}>{fmt(dashboard.net)}원</span></div>
          <div className="stat-row"><span className="stat-label">전월 대비 지출</span><span className={`stat-value ${advanced.expenseChange>0?"text-red":"text-green"}`}>{fmtPct(advanced.expenseChange)}</span></div>
        </div>

        <div className="card">
          <div className="card-title"><h3>문제 탐지</h3></div>
          <div className="stack" style={{gap:8}}>
            {advanced.issueCards.map((x,i)=>(
              <div key={i} className={`compact-insight ${x.tone}`}>
                <span>{x.icon}</span>
                <div><strong>{x.title}</strong><p>{x.text}</p></div>
              </div>
            ))}
          </div>
        </div>

        <div className="card">
          <div className="card-title"><h3>다음 행동 추천</h3></div>
          <div className="stack" style={{gap:8}}>
            {advanced.actions.map((a,i)=>(
              <div key={i} className="action-item">
                <span className="badge badge-accent">{a.tag}</span>
                <div><strong>{a.title}</strong><p>{a.desc}</p></div>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="g3">
        <div className="card">
          <h3>월별 수입·지출 추이</h3>
          <MonthlyTrendChart data={dashboardChartData.monthlyTrend}/>
        </div>
        <div className="card">
          <h3>자산 구성</h3>
          <AssetDonutChart segments={dashboardChartData.assetSegments}/>
        </div>
        <div className="card">
          <h3>은퇴 목표 달성률</h3>
          <GoalGauge value={dashboardChartData.retirementProjected} target={dashboardChartData.retirementTarget} title="은퇴 목표자산 도달률"/>
        </div>
      </div>

      <div className="g2">
        <div className="card">
          <div className="card-title"><h3>예산 초과 TOP 3</h3></div>
          {advanced.topBudget.map(b=>(
            <div key={b.cat1} className="budget-item">
              <div className="budget-header">
                <span className="budget-name">{b.cat1}</span>
                <div className="row" style={{gap:8}}>
                  <span className="budget-nums">{fmt(b.spent)} / {fmt(b.budget)}원</span>
                  <span className={`badge ${b.status==="초과"?"badge-red":b.status==="주의"?"badge-amber":"badge-green"}`}>{fmtPct(b.rate)}</span>
                </div>
              </div>
              <div className="progress">
                <div className={`progress-fill ${b.status==="초과"?"pf-red":b.status==="주의"?"pf-amber":"pf-accent"}`} style={{width:`${clamp(b.rate,0,100)}%`}}/>
              </div>
            </div>
          ))}
        </div>

        <div className="card">
          <div className="card-title"><h3>최근 거래</h3></div>
          {recentTx.length?recentTx.slice(0,6).map(t=>(
            <div key={t.id} className="tx-item">
              <div className="tx-icon" style={{background:t.type==="수입"?"var(--green-bg)":t.type==="지출"?"var(--red-bg)":"var(--surface2)"}}>
                {t.type==="수입"?"💰":t.type==="지출"?"💳":"🔄"}
              </div>
              <div className="tx-meta">
                <div className="tx-name">{t.content||t.cat2}</div>
                <div className="tx-date">{t.date} · {t.cat1}</div>
              </div>
              <div className={`tx-amt ${t.type==="수입"?"text-green":t.type==="지출"?"text-red":""}`}>{t.type==="수입"?"+":"-"}{fmt(t.amount)}</div>
            </div>
          )):<div className="empty">거래내역이 없습니다.</div>}
        </div>
      </div>

      <div className="g2">
        <div className="card">
          <h3>현재 상태</h3>
          <div className="stat-row"><span className="stat-label">총 자산</span><span className="stat-value">{fmt(dashboard.totalAssets)}원</span></div>
          <div className="stat-row"><span className="stat-label">총 부채</span><span className="stat-value text-red">{fmt(dashboard.totalLiabs)}원</span></div>
          <div className="stat-row"><span className="stat-label">부채비율</span><span className="stat-value">{fmtPct(advanced.debtRatio)}</span></div>
          <div className="stat-row"><span className="stat-label">유동자산</span><span className="stat-value">{fmt(dashboardDetail.liquidAssets)}원</span></div>
          <div className="stat-row"><span className="stat-label">입력 점검 필요</span><span className="stat-value">{dashboardDetail.totalValidationIssues}건</span></div>
        </div>
        <div className="card">
          <h3>목표 전망</h3>
          <div className="stat-row"><span className="stat-label">은퇴 시뮬 최종자산</span><span className="stat-value">{fmt(dashboardDetail.retirementRow?.total||0)}원</span></div>
          <div className="stat-row"><span className="stat-label">목표금액</span><span className="stat-value">{fmt(data.settings.retirementTargetAmount||0)}원</span></div>
          <div className="stat-row"><span className="stat-label">ISA 절세 예상</span><span className="stat-value">{fmt(dashboardDetail.retirementRow?.isaTaxSaved||0)}원</span></div>
          <div className="stat-row"><span className="stat-label">연금세액공제 누적</span><span className="stat-value">{fmt(dashboardDetail.retirementRow?.pensionCreditAcc||0)}원</span></div>
          <div className="stat-row"><span className="stat-label">은퇴까지 남은 기간</span><span className="stat-value">{Math.max(n(data.settings.retireAge)-n(data.settings.currentAge),0)}년</span></div>
        </div>
      </div>
    </div>
  );
}

// ─── 글로벌 간편입력 모달 v2: 일반거래 + 분배입력 + 저장 전 확인 ────────────────
function AchievementToast({ advanced, prevScoreRef }) {
  const showToast = useToast();

  useEffect(() => {
    if (!advanced || advanced.score === undefined) return;
    const prev = prevScoreRef.current;
    const cur  = advanced.score;

    if (prev !== null && cur > prev) {
      const diff = cur - prev;
      if (diff >= 3) showToast(`🎉 재무 건강도가 ${diff}점 올랐어요! (${prev} → ${cur})`, "success", 4000);
    }
    // 비상금 6개월 달성
    if (prev !== null && advanced.emergencyMonths >= 6 && prevScoreRef._emgNotified !== "done") {
      showToast("🛟 비상금 6개월치 달성! 안전자산 확보 완료", "success", 5000);
      prevScoreRef._emgNotified = "done";
    }
    prevScoreRef.current = cur;
  }, [advanced?.score]);

  return null;
}

// ─── 연속 입력 streak ─────────────────────────────────────────────────────────
function useStreak(transactions) {
  return useMemo(() => {
    const today = todayISO();
    const dates = new Set(transactions.map(t => t.date?.slice(0,10)).filter(Boolean));
    let streak = 0;
    let d = new Date(today);
    while (true) {
      const s = d.toISOString().slice(0,10);
      if (!dates.has(s)) break;
      streak++;
      d.setDate(d.getDate() - 1);
      if (streak > 365) break;
    }
    return streak;
  }, [transactions]);
}

// ─── 금융 용어 툴팁 래퍼 ──────────────────────────────────────────────────────
const TERM_TIPS = {
  "ISA":        "개인종합자산관리계좌. 연 2,000만원까지 납입 가능하며, 비과세·분리과세 혜택이 있어요.",
  "IRP":        "개인형 퇴직연금. 연 최대 900만원까지 세액공제(16.5%) 혜택을 받을 수 있어요.",
  "연금저축":   "세액공제 상품. 연 600만원까지 납입 시 최대 16.5% 세액공제. 55세 이후 연금 수령.",
  "CFO Score":  "재무 건강도 종합 점수. 저축률·비상금·투자율·부채비율·예산관리를 합산해 0~100점으로 표시.",
  "리밸런싱":   "포트폴리오 자산 비중이 목표에서 벗어났을 때 다시 맞추는 작업.",
  "MDD":        "최대 낙폭(Maximum DrawDown). 고점 대비 가장 많이 하락했던 비율.",
  "비상금":     "예상치 못한 지출에 대비한 즉시 인출 가능한 현금성 자산. 월 지출의 3~6개월치 권장.",
  "순자산":     "총 자산에서 부채를 뺀 실질 재산. 순자산 = 자산 - 부채.",
  "현금흐름":   "수입에서 지출을 뺀 값. 플러스면 흑자(저축 가능), 마이너스면 적자.",
  "저축률":     "수입 중 저축·투자에 쓰이는 비율. 일반적으로 20% 이상을 권장.",
  "세액공제":   "납부할 세금에서 직접 공제. 소득공제와 달리 세금 자체를 줄여줘요.",
};

function TermTip({ term, children }) {
  const tip = TERM_TIPS[term];
  if (!tip) return <>{children || term}</>;
  return (
    <span className="term-tip" data-tip={tip} tabIndex={0}>
      {children || term}
      <span className="term-tip-icon">?</span>
    </span>
  );
}


export { polarToCartesian, arcPath, polylinePath, areaPath, MonthlyTrendChart, AssetDonutChart, AnimatedScoreBar, buildDashboardNLP, DashboardAdvicePanel, normalizeReturnRate, buildCFOScoreSimulation, modelSafeScore, buildCFODecisionModel, getEmergencyFundFromCFOData, getYearlyIsaContributionFromCFOData, buildNextCFOFlowAction, CFOFlowStrip, buildCFOActionPreview, CountUpNumber, CFODecisionDashboard, CFOExecutionHistoryPanel, detectCFOActionKind, defaultCFOActionForm, getCFOActionRuleKey, getCFOExecutionKey, getCFOExecutionDuplicateInfo, getAccountAssetCurrent, getPortfolioMarketValue, buildCFOExecutionVerification, CFOActionInputModal, CFOUndoToast, findAssetIndexByAccountName, ensureAssetRow, addToAssetCurrent, buildCFOInvestmentAllocation, applyPortfolioBuy, applyCFOActionToData, undoPortfolioBuy, rollbackCFOActionFromData, DashboardTab, getAccountByKeyword, validateTransactionRows, buildSplitTransactions, QuickAddModal };
