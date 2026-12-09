// ProfessionalTab — seasonCore.jsx에서 분리 (탭 화면과 이 탭에서만 쓰는 도우미)
import React, { useMemo } from "react";
import {
  AICoachPanel,
  DisclaimerBanner,
  GoalGauge,
  KpiCard,
  buildIntegratedCoach,
  clamp,
  fmt,
  fmtPct,
  getInvestmentTargetMap,
  getWeightedExpectedReturn,
  n,
} from "../seasonCore.jsx";

function buildAutoTriggerPlan(rows, settings){
  const s=settings||{};
  const enabled=s.autoTriggerEnabled!==false;
  const total=rows.reduce((sum,r)=>sum+n(r.value),0);
  const investPool=n(s.triggerCashAvailable)>0?n(s.triggerCashAvailable):n(s.triggerMonthlyInvestAmount||s.monthlyInvestDefault||s.monthlyInvestStage1||0);
  const band=n(s.rebalanceBandPct||5);
  const targetMap=getInvestmentTargetMap(s);
  const byClass={};
  rows.forEach(r=>{ const cls=r.assetClass||"기타"; byClass[cls]=(byClass[cls]||0)+n(r.value); });
  Object.keys(byClass).forEach(cls=>{ if(targetMap[cls]===undefined) targetMap[cls]=0; });
  const sumTarget=Object.values(targetMap).reduce((a,b)=>a+n(b),0);
  if(sumTarget<1 && targetMap["기타"]===undefined) targetMap["기타"]=1-sumTarget;
  const rebalanceSignals=Object.entries(targetMap).map(([assetClass,targetWeight])=>{
    const currentAmount=byClass[assetClass]||0;
    const currentWeight=total>0?currentAmount/total:0;
    const gapPct=(targetWeight-currentWeight)*100;
    const gapAmount=targetWeight*total-currentAmount;
    const action=Math.abs(gapPct)<=band?"대기":gapAmount>0?"매수 우선":"비중 축소";
    return {assetClass,targetWeight,currentWeight,gapPct,gapAmount,action};
  }).sort((a,b)=>Math.abs(b.gapPct)-Math.abs(a.gapPct));
  const buyTargets=rebalanceSignals.filter(x=>x.gapAmount>0 && x.action!=="대기");
  const gapTotal=buyTargets.reduce((sum,x)=>sum+x.gapAmount,0);
  const rebalancePlan=enabled && s.autoRebalanceTriggerEnabled!==false ? buyTargets.map(x=>({
    type:"리밸런싱",
    assetClass:x.assetClass,
    action:"신규 투자금 우선 배분",
    amount:gapTotal>0?Math.round(investPool*x.gapAmount/gapTotal):0,
    reason:`목표비중 대비 ${fmtPct(Math.abs(x.gapPct))} 부족`,
  })).filter(x=>x.amount>0) : [];
  const dipCandidates=rows.filter(r=>n(r.avgPrice)>0&&n(r.currentPrice||r.avgPrice)>0).map(r=>{
    const cur=n(r.currentPrice||r.avgPrice), avg=n(r.avgPrice), dropPct=(cur-avg)/avg*100;
    let trigger=null, amount=0;
    if(dropPct<=-10){trigger="-10%";amount=n(s.dipBuy10PctAmount);}
    else if(dropPct<=-5){trigger="-5%";amount=n(s.dipBuy5PctAmount);}
    else if(dropPct<=-3){trigger="-3%";amount=n(s.dipBuy3PctAmount);}
    return {...r,cur,avg,dropPct,trigger,amount};
  }).filter(r=>r.trigger&&r.amount>0).sort((a,b)=>a.dropPct-b.dropPct);
  const dipPlan=enabled && s.autoBuyTriggerEnabled!==false ? dipCandidates.map(r=>({
    type:"하락매수",
    assetClass:r.assetClass||"기타",
    name:r.name,
    action:`${r.trigger} 구간 추가매수`,
    amount:r.amount,
    reason:`평단 대비 ${fmtPct(r.dropPct)} 하락`,
  })) : [];
  return {enabled,investPool,rebalanceSignals,rebalancePlan,dipPlan,all:[...dipPlan,...rebalancePlan]};
}

// ─── 목표비중 부족분 계산기 ─────────────────────────────────────────────
function AutoTriggerCard({rows,settings}){
  const plan=buildAutoTriggerPlan(rows,settings);
  const enabled=plan.enabled;
  return (
    <div style={{display:"flex",flexDirection:"column",gap:12}}>
      <div className={`alert ${enabled?"alert-info":"alert-warn"}`}>
        {enabled?`자동 트리거 감시 중 · 실행 예산 ${fmt(plan.investPool)}원 기준`:`자동 트리거가 꺼져 있습니다. 설정 탭에서 켤 수 있습니다.`}
      </div>
      {plan.all.length>0 ? (
        <div className="table-wrap">
          <table>
            <thead><tr><th>구분</th><th>대상</th><th>동작</th><th className="td-right">추천금액</th><th>근거</th></tr></thead>
            <tbody>
              {plan.all.map((x,i)=>(
                <tr key={`${x.type}-${x.name||x.assetClass}-${i}`}>
                  <td><span className={`badge ${x.type==="하락매수"?"badge-accent":"badge-amber"}`}>{x.type}</span></td>
                  <td className="td-name">{x.name||x.assetClass}</td>
                  <td>{x.action}</td>
                  <td className="td-right td-mono text-accent">{fmt(x.amount)}원</td>
                  <td>{x.reason}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="empty">현재 조건에서는 목표비중 대비 부족분 계산 결과가 없습니다.</div>
      )}
      {plan.rebalanceSignals.length>0&&(<div>
        <div style={{fontSize:12,fontWeight:700,color:"var(--text3)",letterSpacing:".06em",textTransform:"uppercase",margin:"4px 0 8px"}}>트리거 감시 상태</div>
        {plan.rebalanceSignals.map(s=>(
          <div key={s.assetClass} style={{display:"flex",alignItems:"center",gap:10,marginBottom:7,fontSize:12}}>
            <span style={{minWidth:85,fontWeight:700,color:"var(--text)"}}>{s.assetClass}</span>
            <div style={{flex:1,height:6,borderRadius:99,background:"var(--surface3)",overflow:"hidden"}}>
              <div style={{height:"100%",width:`${clamp(s.currentWeight*100,0,100)}%`,background:s.action==="대기"?"var(--green)":s.action==="비중 축소"?"var(--red)":"var(--accent)",borderRadius:99}}/>
            </div>
            <span style={{minWidth:120,textAlign:"right",color:"var(--text3)"}}>현재 {fmtPct(s.currentWeight*100)} / 목표 {fmtPct(s.targetWeight*100)}</span>
            <span className={`badge ${s.action==="대기"?"badge-green":s.action==="비중 축소"?"badge-red":"badge-accent"}`}>{s.action}</span>
          </div>
        ))}
      </div>)}
      <div style={{fontSize:11,color:"var(--text3)",lineHeight:1.5}}>⚠️ <strong>참고용 계산값입니다.</strong> 이 앱은 투자자문업 미등록 계산기이며, 실제 증권사 주문은 실행하지 않습니다. 조건 충족 시 "매수·배분 후보"를 계산해 보여주는 참고 정보이며, 실제 매수·이체는 증권사 앱에서 직접 진행하세요.</div>
    </div>
  );
}

// ─── Professional Top 3 Engines ──────────────────────────────────────────────
// 추가 기능: ① 리밸런싱 ② 리스크 분석 ③ 목표 달성/생존력 진단
const pfPortfolioValue = (p) => n(p.qty) * n(p.currentPrice || p.avgPrice);

const pfAnnualToMonthly = (r) => Math.pow(1 + n(r), 1 / 12) - 1;

function buildProfessionalRebalance(data) {
  const s = data?.settings || {};
  const portfolio = Array.isArray(data?.portfolio) ? data.portfolio : [];
  const total = portfolio.reduce((sum, p) => sum + pfPortfolioValue(p), 0);
  const targetMap = getInvestmentTargetMap(s);
  const usedTarget = Object.values(targetMap).reduce((sum, v) => sum + n(v), 0);
  if (usedTarget < 1 && targetMap.기타 === undefined) targetMap.기타 = 1 - usedTarget;
  const grouped = {};
  portfolio.forEach((p) => {
    const cls = p.assetClass || "기타";
    grouped[cls] = (grouped[cls] || 0) + pfPortfolioValue(p);
  });
  Object.keys(grouped).forEach((cls) => { if (targetMap[cls] === undefined) targetMap[cls] = 0; });
  const bandPct = n(s.rebalanceBandPct || 5);
  const rows = Object.entries(targetMap).map(([assetClass, targetWeight]) => {
    const currentAmount = grouped[assetClass] || 0;
    const currentWeight = total > 0 ? currentAmount / total : 0;
    const targetAmount = total * targetWeight;
    const gapAmount = targetAmount - currentAmount;
    const gapPct = currentWeight - targetWeight;
    let action = "유지";
    if (Math.abs(gapPct * 100) > bandPct) action = gapAmount > 0 ? "매수 우선" : "비중 축소";
    return { assetClass, currentAmount, currentWeight, targetWeight, targetAmount, gapAmount, gapPct, action };
  }).sort((a,b)=>Math.abs(b.gapPct)-Math.abs(a.gapPct));
  const alerts = rows.filter((r) => r.action !== "유지");
  const monthlyInvest = n(s.monthlyInvestDefault || s.monthlyInvestStage1 || 0);
  const positiveGap = rows.filter(r => r.gapAmount > 0).reduce((sum,r)=>sum+r.gapAmount,0);
  const buyPlan = rows.filter(r => r.gapAmount > 0).map(r => ({
    assetClass: r.assetClass,
    investAmount: positiveGap > 0 ? Math.round(monthlyInvest * (r.gapAmount / positiveGap)) : 0,
    reason: `${r.assetClass} 목표비중 부족분 보완`,
  }));
  return { total, bandPct, rows, alerts, buyPlan, status: alerts.length ? "리밸런싱 필요" : "정상 범위" };
}

function buildProfessionalRisk(data) {
  const portfolio = Array.isArray(data?.portfolio) ? data.portfolio : [];
  const total = portfolio.reduce((sum, p) => sum + pfPortfolioValue(p), 0);
  const rows = portfolio.map((p) => {
    const value = pfPortfolioValue(p);
    const weight = total > 0 ? value / total : 0;
    const sigma = n(p.riskSigma || 0.22);
    return { id:p.id, name:p.name, assetClass:p.assetClass || "기타", value, weight, sigma, riskContribution: weight * sigma };
  }).filter(r => r.value > 0).sort((a,b)=>b.riskContribution-a.riskContribution);
  const weightedVolatility = rows.reduce((sum, r) => sum + r.riskContribution, 0);
  const monthlyVol = weightedVolatility / Math.sqrt(12);
  const oneMonthVaR95 = total * monthlyVol * 1.65;
  const estimatedMddPct = clamp(weightedVolatility * 2.1, 0.05, 0.75);
  const estimatedMddAmount = total * estimatedMddPct;
  const concentration = rows.length ? Math.max(...rows.map(r => r.weight)) : 0;
  const riskScore = Math.round(clamp(weightedVolatility * 220 + concentration * 45, 0, 100));
  const riskLevel = riskScore >= 70 ? "높음" : riskScore >= 40 ? "중간" : "낮음";
  const warnings = [];
  if (concentration >= 0.7) warnings.push("단일 자산군 또는 종목 집중도가 높습니다.");
  if (estimatedMddPct >= 0.35) warnings.push("큰 하락장에서 손실폭이 클 수 있습니다.");
  if (weightedVolatility >= 0.2) warnings.push("포트폴리오 변동성이 높은 편입니다.");
  return { total, rows, weightedVolatility, monthlyVol, oneMonthVaR95, estimatedMddPct, estimatedMddAmount, concentration, riskScore, riskLevel, warnings };
}

function buildProfessionalGoal(data, dashboard, dashboardDetail, monthlySeries) {
  const s = data?.settings || {};
  const nowNetWorth = n(s.currentNetWorthOverride) > 0 ? n(s.currentNetWorthOverride) : n(dashboard?.netWorth);
  const target = n(s.retirementTargetAmount || 2000000000);
  const currentAge = n(s.currentAge || 36);
  const retireAge = n(s.retireAge || 55);
  const yearsLeft = Math.max(retireAge - currentAge, 0);
  const monthsLeft = yearsLeft * 12;
  const annualReturn = getWeightedExpectedReturn(s);
  const monthlyReturn = pfAnnualToMonthly(annualReturn);
  const monthlyInvest = n(s.monthlyInvestDefault || s.monthlyInvestStage1 || 0);
  let projected = nowNetWorth;
  for (let i = 0; i < monthsLeft; i++) projected = projected * (1 + monthlyReturn) + monthlyInvest;
  let requiredMonthlyInvest = 0;
  if (monthsLeft > 0 && monthlyReturn > 0) {
    const fvCurrent = nowNetWorth * Math.pow(1 + monthlyReturn, monthsLeft);
    const annuityFactor = (Math.pow(1 + monthlyReturn, monthsLeft) - 1) / monthlyReturn;
    requiredMonthlyInvest = Math.max(0, (target - fvCurrent) / annuityFactor);
  } else if (monthsLeft > 0) {
    requiredMonthlyInvest = Math.max(0, (target - nowNetWorth) / monthsLeft);
  }
  const recent = Array.isArray(monthlySeries) ? monthlySeries.slice(-6) : [];
  const avgExpense = recent.length ? recent.reduce((sum,r)=>sum+n(r.expense),0) / recent.length : n(dashboard?.expense);
  const emergencyFund = n(dashboardDetail?.emergencyFund || dashboardDetail?.liquidAssets || 0);
  const survivalMonths = avgExpense > 0 ? emergencyFund / avgExpense : 0;
  const achievementRate = target > 0 ? projected / target : 0;
  let status = achievementRate >= 1 ? "시뮬레이션 참고 수치" : achievementRate >= .75 ? "목표 근접" : "투자금 증액 필요";
  if (survivalMonths < 6) status += " / 비상금 보강 필요";
  return { nowNetWorth, target, currentAge, retireAge, yearsLeft, monthsLeft, annualReturn, monthlyInvest, projected, achievementRate, requiredMonthlyInvest, monthlyInvestGap: requiredMonthlyInvest - monthlyInvest, avgExpense, emergencyFund, survivalMonths, status };
}

function buildProfessionalDashboard(data, dashboard, dashboardDetail, monthlySeries) {
  const rebalance = buildProfessionalRebalance(data);
  const risk = buildProfessionalRisk(data);
  const goal = buildProfessionalGoal(data, dashboard, dashboardDetail, monthlySeries);
  const triggers = buildAutoTriggerPlan(risk.rows.map(r=>({ ...r, avgPrice:(data.portfolio||[]).find(p=>p.id===r.id)?.avgPrice, currentPrice:(data.portfolio||[]).find(p=>p.id===r.id)?.currentPrice, qty:(data.portfolio||[]).find(p=>p.id===r.id)?.qty })), data.settings);
  const priorityActions = [];
  if (triggers.all.length) priorityActions.push({ level:"계획", title:"자동 트리거 후보", message:`${triggers.all.length}개 매수·리밸런싱 후보가 있습니다.` });
  if (rebalance.alerts.length) priorityActions.push({ level:"주의", title:"리밸런싱 필요", message:`${rebalance.alerts.length}개 자산군이 목표 비중 허용범위를 벗어났습니다.` });
  if (risk.riskLevel === "높음") priorityActions.push({ level:"위험", title:"위험도 높음", message:`추정 최대낙폭은 약 ${fmtPct(risk.estimatedMddPct*100)}입니다.` });
  if (goal.monthlyInvestGap > 0) priorityActions.push({ level:"계획", title:"목표 투자금 부족", message:`월 ${fmt(goal.monthlyInvestGap)}원 증액이 필요합니다.` });
  if (goal.survivalMonths > 0 && goal.survivalMonths < 6) priorityActions.push({ level:"주의", title:"비상금 부족", message:`현재 비상금은 약 ${goal.survivalMonths.toFixed(1)}개월치입니다.` });
  return { rebalance, risk, goal, triggers, priorityActions };
}

function ProfessionalTab({ data, dashboard, dashboardDetail, monthlySeries }) {
  const pro = useMemo(() => buildProfessionalDashboard(data, dashboard, dashboardDetail, monthlySeries), [data, dashboard, dashboardDetail, monthlySeries]);
  const { rebalance, risk, goal, triggers, priorityActions } = pro;
  const levelClass = (v) => v === "위험" ? "badge-red" : v === "주의" ? "badge-amber" : "badge-accent";
  return (
    <div className="stack">
      <DisclaimerBanner context="investment"/>
      <AICoachPanel coach={buildIntegratedCoach({ area:"전문진단", data, dashboard, dashboardDetail, monthlySeries })}/>
      <div className="kpi-grid">
        <KpiCard label="리밸런싱 상태" value={rebalance.alerts.length} unit="건" tone={rebalance.alerts.length ? "red" : "green"}/>
        <KpiCard label="위험 점수" value={risk.riskScore} unit="점" tone={risk.riskLevel === "높음" ? "red" : risk.riskLevel === "중간" ? undefined : "green"}/>
        <KpiCard label="목표 달성률" value={goal.achievementRate * 100} unit="%" accent/>
        <KpiCard label="무소득 생존력" value={goal.survivalMonths} unit="개월" tone={goal.survivalMonths < 6 ? "red" : "green"}/>
      </div>

      <div className="card">
        <div className="card-title"><h3>🧠 전문 진단 요약</h3><span className="badge badge-accent">Top 3 Engine</span></div>
        {priorityActions.length ? priorityActions.map((a,i)=>(
          <div key={i} className="insight-card" style={{marginBottom:10}}>
            <div className="insight-icon" style={{background:a.level === "위험" ? "var(--red-bg)" : a.level === "주의" ? "var(--amber-bg)" : "var(--accent-bg)"}}>{a.level === "위험" ? "🚨" : a.level === "주의" ? "⚠️" : "📌"}</div>
            <div className="insight-body"><h4>{a.title} <span className={`badge ${levelClass(a.level)}`}>{a.level}</span></h4><p>{a.message}</p></div>
          </div>
        )) : <div className="alert alert-ok">현재 입력값 기준으로 즉시 조치가 필요한 항목은 없습니다.</div>}
      </div>

      <div className="g3">
        <div className="card">
          <div className="card-title"><h3>⚖️ 리밸런싱 엔진</h3><span className={`badge ${rebalance.alerts.length ? "badge-amber" : "badge-green"}`}>{rebalance.status}</span></div>
          <div className="stat-row"><span className="stat-label">포트폴리오 평가액</span><span className="stat-value">{fmt(rebalance.total)}원</span></div>
          <div className="stat-row"><span className="stat-label">허용 편차</span><span className="stat-value">±{fmtPct(rebalance.bandPct)}</span></div>
          <div className="hr" />
          {rebalance.rows.map(r=>(
            <div key={r.assetClass} style={{marginBottom:12}}>
              <div className="row-between small"><span className="fw7">{r.assetClass}</span><span className={r.action === "유지" ? "text-green" : r.action === "비중 축소" ? "text-red" : "text-accent"}>{r.action}</span></div>
              <div className="progress" style={{margin:"7px 0"}}><div className="progress-fill pf-accent" style={{width:`${clamp(r.currentWeight*100,0,100)}%`}}/></div>
              <div className="row-between small muted"><span>현재 {fmtPct(r.currentWeight*100)} / 목표 {fmtPct(r.targetWeight*100)}</span><span>{r.gapAmount>=0?"부족":"초과"} {fmt(Math.abs(r.gapAmount))}원</span></div>
            </div>
          ))}
          {rebalance.buyPlan.length > 0 && <div className="alert alert-info" style={{marginTop:12}}>이번달 신규 투자금은 {rebalance.buyPlan.map(p=>`${p.assetClass} ${fmt(p.investAmount)}원`).join(" · ")} 배분을 우선 검토하세요.</div>}
        </div>

        <div className="card">
          <div className="card-title"><h3>🛡️ 리스크 분석</h3><span className={`badge ${risk.riskLevel === "높음" ? "badge-red" : risk.riskLevel === "중간" ? "badge-amber" : "badge-green"}`}>{risk.riskLevel}</span></div>
          <div className="stat-row"><span className="stat-label">연 변동성 추정</span><span className="stat-value">{fmtPct(risk.weightedVolatility*100)}</span></div>
          <div className="stat-row"><span className="stat-label">1개월 VaR 95%</span><span className="stat-value text-red">-{fmt(risk.oneMonthVaR95)}원</span></div>
          <div className="stat-row"><span className="stat-label">추정 최대낙폭</span><span className="stat-value text-red">-{fmtPct(risk.estimatedMddPct*100)} / {fmt(risk.estimatedMddAmount)}원</span></div>
          <div className="stat-row"><span className="stat-label">최대 집중도</span><span className="stat-value">{fmtPct(risk.concentration*100)}</span></div>
          <div className="hr" />
          {risk.rows.slice(0,5).map(r=>(
            <div key={r.id} style={{marginBottom:10}}>
              <div className="row-between small"><span className="fw7">{r.name}</span><span>{fmtPct(r.weight*100)}</span></div>
              <div className="progress" style={{marginTop:6}}><div className="progress-fill pf-amber" style={{width:`${clamp(r.riskContribution*300,0,100)}%`}}/></div>
            </div>
          ))}
          {risk.warnings.length > 0 && <div className="alert alert-warn" style={{marginTop:12}}>{risk.warnings.join(" ")}</div>}
        </div>

        <div className="card">
          <div className="card-title"><h3>🎯 목표 달성·생존력</h3><span className="badge badge-accent">{goal.status}</span></div>
          <GoalGauge value={goal.projected} target={goal.target} title="은퇴 목표 예상 달성률" />
          <div className="hr" />
          <div className="stat-row"><span className="stat-label">현재 순자산</span><span className="stat-value">{fmt(goal.nowNetWorth)}원</span></div>
          <div className="stat-row"><span className="stat-label">은퇴 예상자산</span><span className="stat-value">{fmt(goal.projected)}원</span></div>
          <div className="stat-row"><span className="stat-label">필요 월투자금</span><span className="stat-value">{fmt(goal.requiredMonthlyInvest)}원</span></div>
          <div className="stat-row"><span className="stat-label">현재 대비 차이</span><span className={`stat-value ${goal.monthlyInvestGap>0?"text-red":"text-green"}`}>{goal.monthlyInvestGap>0?"+":""}{fmt(goal.monthlyInvestGap)}원</span></div>
          <div className="stat-row"><span className="stat-label">최근 평균 지출</span><span className="stat-value">{fmt(goal.avgExpense)}원</span></div>
        </div>
      </div>

      <div className="card">
        <div className="card-title"><h3>🤖 자동 트리거 후보</h3><span className="badge badge-accent">Manual Execute</span></div>
        <AutoTriggerCard rows={(data.portfolio||[]).map(p=>({ ...p, value:pfPortfolioValue(p), weight:0 }))} settings={data.settings}/>
      </div>

      <div className="alert alert-info">
        이 전문 기능은 현재 입력된 수량·현재가·평단·목표비중·월 투자금·수익률 가정을 바탕으로 계산합니다. 투자 판단의 참고용이며 실제 매수·매도 결정 전에는 계좌와 시장 상황을 다시 확인하세요.
      </div>
    </div>
  );
}

export { buildAutoTriggerPlan, AutoTriggerCard, pfPortfolioValue, pfAnnualToMonthly, buildProfessionalRebalance, buildProfessionalRisk, buildProfessionalGoal, buildProfessionalDashboard, ProfessionalTab };
