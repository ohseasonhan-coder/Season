// CFOCenterTab — seasonCore.jsx에서 분리 (탭 화면과 이 탭에서만 쓰는 도우미)
import React, { useMemo } from "react";
import {
  AICoachPanel,
  DisclaimerBanner,
  KpiCard,
  buildIntegratedCoach,
  clamp,
  fmt,
  fmtPct,
  n,
} from "../seasonCore.jsx";

// ─── CFO Final Center ────────────────────────────────────────────────────────
function CFOCenterTab({ data, dashboard, dashboardDetail, financialAnalysis, budgetAnalysis, taxAnalysis, futureSim }) {
  const cfo=useMemo(()=>{
    const income=n(dashboard.income), expense=n(dashboard.expense), net=n(dashboard.net);
    const savingsRate=income>0?net/income*100:0;
    const emergencyMonths=expense>0?n(dashboardDetail.emergencyFund)/expense:0;
    const portfolioTotal=n(financialAnalysis.total);
    const retireLast=futureSim[futureSim.length-1]||{};
    const target=n(data.settings?.retirementTargetAmount||0);
    const retireRate=target>0?n(retireLast.total)/target*100:0;
    const budgetOver=(budgetAnalysis||[]).filter(b=>b.status==="초과").length;
    const pensionRemain=n(taxAnalysis?.pensionRemaining);
    const isaRemain=n(taxAnalysis?.isaRemaining);
    const goalNeeds=(data.events||[]).reduce((sum,e)=>{
      const shortage=Math.max(n(e.amountNeeded)-n(e.currentPrepared),0);
      const months=Math.max(n(e.yearsFromNow)*12,1);
      return sum+shortage/months;
    },0);

    let score=50;
    score+=clamp(savingsRate,-20,50)*0.45;
    score+=clamp(emergencyMonths,0,12)*2.2;
    score+=retireRate>=100?14:retireRate>=70?8:retireRate>=40?3:0;
    score-=budgetOver*6;
    score-=goalNeeds>Math.max(net,0)?12:0;
    score=clamp(Math.round(score),0,100);

    const agenda=[];
    if(net<0) agenda.push({tone:"danger",area:"현금흐름",title:"적자 구조 먼저 해결",desc:`이번 달 ${fmt(Math.abs(net))}원 적자입니다. 투자보다 지출 통제가 우선입니다.`});
    if(emergencyMonths<3) agenda.push({tone:"danger",area:"안전",title:"비상금 최소 3개월치 확보",desc:`현재 ${emergencyMonths.toFixed(1)}개월치입니다.`});
    else if(emergencyMonths<6) agenda.push({tone:"warn",area:"안전",title:"비상금 6개월치 보강",desc:`6개월 기준까지 ${fmt(Math.max(expense*6-dashboardDetail.emergencyFund,0))}원 부족합니다.`});
    if(budgetOver>0) agenda.push({tone:"warn",area:"소비",title:"예산 초과 항목 조정",desc:`초과 항목 ${budgetOver}개를 점검하세요.`});
    if(goalNeeds>Math.max(net,0)) agenda.push({tone:"warn",area:"목표",title:"목표 적립과 투자금 충돌",desc:`목표별 월 필요액 ${fmt(goalNeeds)}원이 현재 여유현금을 압박합니다.`});
    if(retireRate<70) agenda.push({tone:"warn",area:"은퇴",title:"은퇴 목표 달성률 점검",desc:`현재 가정상 목표 달성률은 ${fmtPct(retireRate)}입니다.`});
    if(pensionRemain>0||isaRemain>0) agenda.push({tone:"info",area:"절세",title:"절세계좌 활용 여력",desc:`연금 잔여 ${fmt(pensionRemain)}원, ISA 잔여 ${fmt(isaRemain)}원 확인.`});
    if(!agenda.length) agenda.push({tone:"green",area:"유지",title:"현재 전략 유지 가능",desc:"현금흐름, 비상금, 목표 진행에 큰 경고 신호가 없습니다."});

    const nextSteps=agenda.slice(0,5).map((a,i)=>({no:i+1,...a}));
    return {score,savingsRate,emergencyMonths,retireRate,goalNeeds,agenda,nextSteps,portfolioTotal};
  },[data,dashboard,dashboardDetail,financialAnalysis,budgetAnalysis,taxAnalysis,futureSim]);

  const color=cfo.score>=80?"var(--green)":cfo.score>=60?"var(--accent)":cfo.score>=45?"var(--amber)":"var(--red)";

  return (
    <div className="stack cfo-center">
      <AICoachPanel coach={buildIntegratedCoach({ area:"재무현황 요약", data, dashboard, dashboardDetail, financialAnalysis, budgetAnalysis, taxAnalysis, futureSim })}/>
      <DisclaimerBanner context="cfo"/>
      <div className="card cfo-hero">
        <div>
          <div className="kpi-label">재무 현황 계산기 (참고용)</div>
          <h2>내 재무현황 요약</h2>
          <p>대시보드, 의사결정, 목표, 세금, 은퇴 데이터를 통합해 이번 달 최우선 행동을 정리합니다.</p>
        </div>
        <div className="cfo-score" style={{color}}>{cfo.score}<span>/100</span></div>
      </div>

      <div className="kpi-grid">
        <KpiCard label="저축률" value={cfo.savingsRate} unit="%" accent/>
        <KpiCard label="비상금 커버" value={cfo.emergencyMonths} unit="개월" tone={cfo.emergencyMonths>=6?"green":cfo.emergencyMonths>=3?"":"red"}/>
        <KpiCard label="은퇴 목표 달성률" value={cfo.retireRate} unit="%" tone={cfo.retireRate>=100?"green":"red"}/>
        <KpiCard label="목표별 월 필요액" value={cfo.goalNeeds} unit="원"/>
      </div>

      <div className="g2">
        <div className="card">
          <h3>이번 달 입력값 기반 확인 사항</h3>
          <div className="stack" style={{gap:10}}>
            {cfo.nextSteps.map(s=>(
              <div key={s.no} className={`cfo-step ${s.tone}`}>
                <div className="cfo-step-no">{s.no}</div>
                <div>
                  <span className="badge badge-accent">{s.area}</span>
                  <strong>{s.title}</strong>
                  <p>{s.desc}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
        <div className="card">
          <h3>CFO 요약</h3>
          <div className="stat-row"><span className="stat-label">순현금흐름</span><span className={`stat-value ${dashboard.net>=0?"text-green":"text-red"}`}>{fmt(dashboard.net)}원</span></div>
          <div className="stat-row"><span className="stat-label">투자 포트폴리오</span><span className="stat-value">{fmt(cfo.portfolioTotal)}원</span></div>
          <div className="stat-row"><span className="stat-label">비상금</span><span className="stat-value">{fmt(dashboardDetail.emergencyFund)}원</span></div>
          <div className="stat-row"><span className="stat-label">입력 점검 이슈</span><span className="stat-value">{dashboardDetail.totalValidationIssues}건</span></div>
          <div className="alert alert-info" style={{marginTop:14}}>
            <strong>판단 기준</strong>
            <div style={{fontSize:12,marginTop:6,lineHeight:1.5}}>현금흐름 → 비상금 → 목표 충돌 → 절세 → 투자 순서로 우선순위를 정합니다.</div>
          </div>
        </div>
      </div>
    </div>
  );
}

export { CFOCenterTab };
