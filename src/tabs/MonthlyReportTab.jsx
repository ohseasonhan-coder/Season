// MonthlyReportTab — seasonCore.jsx에서 분리 (탭 화면과 이 탭에서만 쓰는 도우미)
import React, { useMemo, useState } from "react";
import {
  KpiCard,
  clamp,
  fmt,
  fmtPct,
  monthOf,
  n,
  thisMonthISO,
  useToast,
} from "../seasonCore.jsx";

// ─── Monthly Report Tab ───────────────────────────────────────────────────────
function MonthlyReportTab({ data, monthlySeries, budgetAnalysis, financialAnalysis, dashboard, dashboardDetail, taxAnalysis }) {
  const showToast = useToast();

  const months=useMemo(()=>[...new Set((data.transactions||[]).map(t=>monthOf(t.date)).filter(Boolean))].sort().reverse(),[data.transactions]);
  const [month,setMonth]=useState(months[0]||thisMonthISO());

  const report=useMemo(()=>{
    const tx=(data.transactions||[]).filter(t=>monthOf(t.date)===month);
    const income=tx.filter(t=>t.type==="수입").reduce((sum,t)=>sum+n(t.amount),0);
    const expense=tx.filter(t=>t.type==="지출").reduce((sum,t)=>sum+n(t.amount),0);
    const transfer=tx.filter(t=>t.type==="자산이동").reduce((sum,t)=>sum+n(t.amount),0);
    const net=income-expense;
    const savingsRate=income>0?net/income*100:0;

    const prevMonth=(()=>{
      const d=new Date(`${month}-01T00:00:00`);
      d.setMonth(d.getMonth()-1);
      return d.toISOString().slice(0,7);
    })();
    const prev=monthlySeries.find(r=>r.month===prevMonth)||{income:0,expense:0,net:0};
    const incomeChange=n(prev.income)>0?(income-n(prev.income))/n(prev.income)*100:0;
    const expenseChange=n(prev.expense)>0?(expense-n(prev.expense))/n(prev.expense)*100:0;
    const netChange=n(prev.net)!==0?(net-n(prev.net))/Math.abs(n(prev.net))*100:0;

    const catMap={};
    tx.filter(t=>t.type==="지출").forEach(t=>{const k=t.cat1||"기타";catMap[k]=(catMap[k]||0)+n(t.amount);});
    const topExpenses=Object.entries(catMap).map(([cat,amount])=>({cat,amount,rate:expense>0?amount/expense*100:0})).sort((a,b)=>b.amount-a.amount).slice(0,5);

    const incomeMap={};
    tx.filter(t=>t.type==="수입").forEach(t=>{const k=t.cat1||"기타";incomeMap[k]=(incomeMap[k]||0)+n(t.amount);});
    const incomeBreakdown=Object.entries(incomeMap).map(([cat,amount])=>({cat,amount,rate:income>0?amount/income*100:0})).sort((a,b)=>b.amount-a.amount);

    const highTx=tx.filter(t=>n(t.amount)>=1000000).sort((a,b)=>n(b.amount)-n(a.amount)).slice(0,5);
    const dailyMap={};
    tx.filter(t=>t.type==="지출").forEach(t=>{dailyMap[t.date]=(dailyMap[t.date]||0)+n(t.amount);});
    const topDays=Object.entries(dailyMap).map(([date,amount])=>({date,amount})).sort((a,b)=>b.amount-a.amount).slice(0,3);

    const budgetRows=(budgetAnalysis||[]).map(b=>({...b})).sort((a,b)=>n(b.rate)-n(a.rate));
    const overBudget=budgetRows.filter(b=>b.status==="초과");
    const warningBudget=budgetRows.filter(b=>b.status==="주의");

    const emergencyMonths=expense>0?n(dashboardDetail?.emergencyFund)/expense:0;
    const pensionRemaining=n(taxAnalysis?.pensionRemaining);
    const investTotal=n(financialAnalysis?.total);
    const netWorth=n(dashboard?.netWorth);
    const investWeight=netWorth>0?investTotal/netWorth*100:0;
    const monthlyInvestTarget=n(data.settings?.monthlyInvestDefault||data.settings?.monthlyInvestStage1||data.settings?.triggerMonthlyInvestAmount||0);

    const issues=[];
    if(net<0) issues.push({tone:"danger",title:"월간 적자",text:`이번 달은 ${fmt(Math.abs(net))}원 적자입니다.`});
    if(expenseChange>20) issues.push({tone:"warn",title:"지출 급증",text:`전월 대비 지출이 ${fmtPct(expenseChange)} 증가했습니다.`});
    if(overBudget.length>0) issues.push({tone:"warn",title:"예산 초과",text:`${overBudget.map(b=>b.cat1).slice(0,3).join(" · ")} 항목이 예산을 초과했습니다.`});
    if(savingsRate<20) issues.push({tone:"warn",title:"저축률 낮음",text:`이번 달 저축률은 ${fmtPct(savingsRate)}입니다.`});
    if(emergencyMonths>0 && emergencyMonths<3) issues.push({tone:"danger",title:"비상금 부족",text:`현재 비상금은 월 지출 기준 약 ${emergencyMonths.toFixed(1)}개월치입니다.`});
    if(pensionRemaining>0) issues.push({tone:"info",title:"절세 여력",text:`연금 세액공제 한도 잔여분 ${fmt(pensionRemaining)}원이 남아 있습니다.`});
    if(issues.length===0) issues.push({tone:"green",title:"월간 상태 양호",text:"큰 이상 신호 없이 관리되고 있습니다."});

    const actions=[];
    if(overBudget.length>0) actions.push({tag:"지출",title:"예산 초과 항목 조정",text:`다음 달은 ${overBudget[0].cat1} 항목을 먼저 점검하세요.`});
    if(net<0) actions.push({tag:"방어",title:"고정비·큰 지출 우선 확인",text:"적자가 난 달은 투자 확대보다 현금흐름 복구가 우선입니다."});
    if(net>0 && emergencyMonths<6) actions.push({tag:"안전",title:"잉여 현금 일부를 비상금으로",text:`흑자 ${fmt(net)}원 중 일부를 비상금 6개월치 목표에 배분하는 방안을 참고하세요.`});
    if(net>0 && emergencyMonths>=3) actions.push({tag:"투자",title:"잉여 현금 투자 배분",text:`이번 달 잉여 현금 ${fmt(net)}원 중 일부를 목표 포트폴리오에 배분해도 좋습니다.`});
    if(pensionRemaining>0) actions.push({tag:"절세",title:"연금 세액공제 여력 확인",text:`잔여 한도 ${fmt(pensionRemaining)}원을 연말 전에 나눠 채우는 방식을 검토하세요.`});
    if(actions.length===0) actions.push({tag:"유지",title:"현재 전략 유지",text:"다음 달도 같은 기준으로 기록과 점검을 이어가세요."});

    let aiScore=50;
    if(net>0) aiScore+=16; else aiScore-=18;
    if(savingsRate>=40) aiScore+=18; else if(savingsRate>=20) aiScore+=10; else if(savingsRate<0) aiScore-=18; else aiScore-=8;
    if(expenseChange<=0) aiScore+=8; else if(expenseChange>20) aiScore-=10;
    if(overBudget.length===0) aiScore+=8; else aiScore-=Math.min(14,overBudget.length*5);
    if(emergencyMonths>=6) aiScore+=10; else if(emergencyMonths>=3) aiScore+=4; else aiScore-=10;
    if(pensionRemaining>0) aiScore-=2;
    aiScore=clamp(Math.round(aiScore),0,100);
    const aiTone=aiScore>=75?"good":aiScore>=55?"warn":"danger";
    const aiGrade=aiScore>=85?"매우 좋음":aiScore>=70?"양호":aiScore>=55?"주의":aiScore>=40?"개선 필요":"위험";

    const headline = net < 0
      ? `이번 달은 ${fmt(Math.abs(net))}원 적자라 지출 점검이 먼저예요.`
      : savingsRate >= 40
        ? `이번 달은 저축률 ${fmtPct(savingsRate)}로 아주 잘 관리되고 있어요.`
        : savingsRate >= 20
          ? `이번 달은 흑자 흐름이에요. 조금만 더 다듬으면 더 좋아져요.`
          : `이번 달은 흑자지만 저축률을 조금 더 끌어올리면 좋아요.`;

    const topExpenseSentence = topExpenses[0]
      ? `가장 많이 쓴 항목은 ${topExpenses[0].cat}이고, 금액은 ${fmt(topExpenses[0].amount)}원이에요.`
      : "아직 지출 항목이 충분히 입력되지 않았어요.";

    const aiMessage=[
      `이번 달 재무 컨디션은 ${aiGrade}로 볼 수 있어요.`,
      net>=0 ? `수입에서 지출을 제외하고 ${fmt(net)}원이 남았기 때문에 기본 흐름은 괜찮습니다.` : `수입보다 지출이 ${fmt(Math.abs(net))}원 더 컸기 때문에 다음 달은 방어 모드가 필요합니다.`,
      savingsRate>=30 ? `저축률도 ${fmtPct(savingsRate)}라 장기 목표를 향한 속도는 좋은 편이에요.` : `다만 저축률이 ${fmtPct(savingsRate)}라 목표 자산 형성 속도는 조금 느려질 수 있어요.`,
      topExpenseSentence,
      overBudget.length>0 ? `특히 ${overBudget.map(b=>b.cat1).slice(0,2).join(" · ")} 예산을 먼저 다듬으면 다음 달 결과가 바로 좋아질 가능성이 큽니다.` : `예산 초과 항목은 크지 않아 현재 소비 구조는 비교적 안정적이에요.`,
      emergencyMonths<3 ? `비상금은 아직 부족한 편이라 투자 확대보다 안전자금 보강을 우선하는 편이 좋습니다.` : emergencyMonths<6 ? `비상금은 최소 방어선은 갖췄지만 6개월치까지 채우면 더 안정적이에요.` : `비상금 방어력은 안정적이어서 남는 현금은 투자·절세로 연결하기 좋습니다.`
    ].join(" ");

    const coachingCards=[
      {tone:net>=0?"good":"danger",icon:"💸",title:"현금흐름 판단",text:net>=0?`이번 달 ${fmt(net)}원 흑자입니다. 남는 돈의 목적지를 정하면 좋아요.`:`${fmt(Math.abs(net))}원 적자입니다. 다음 달은 큰 지출과 고정비를 먼저 줄이세요.`},
      {tone:savingsRate>=30?"good":savingsRate>=20?"info":"warn",icon:"📈",title:"저축률 코칭",text:savingsRate>=30?"목표 자산 형성에 유리한 저축률입니다.":`현재 저축률은 ${fmtPct(savingsRate)}입니다. 1차 목표는 20%, 다음 목표는 30%로 잡아보세요.`},
      {tone:emergencyMonths>=6?"good":emergencyMonths>=3?"info":"danger",icon:"🛡️",title:"안전자금 판단",text:expense>0?`현재 비상금은 월 지출 기준 약 ${emergencyMonths.toFixed(1)}개월치입니다.`:"월 지출 데이터가 있어야 비상금 개월 수를 계산할 수 있어요."},
      {tone:overBudget.length?"warn":"good",icon:"🧾",title:"예산 습관",text:overBudget.length?`${overBudget.map(b=>b.cat1).slice(0,3).join(" · ")} 항목이 예산을 넘었습니다.`:"예산 초과 항목이 크지 않아 소비 통제는 양호합니다."},
      {tone:pensionRemaining>0?"info":"good",icon:"🏦",title:"절세 포인트",text:pensionRemaining>0?`연금 세액공제 여력 ${fmt(pensionRemaining)}원이 남아 있습니다.`:"현재 입력 기준으로 큰 절세 누락 신호는 없습니다."},
      {tone:investWeight>=50?"good":"info",icon:"🎯",title:"투자 연결",text:monthlyInvestTarget>0?`월 투자 기준금액은 ${fmt(monthlyInvestTarget)}원입니다. 흑자 달에는 자동 배분 규칙을 적용해보세요.`:"월 투자 기준금액을 설정하면 코칭 정확도가 올라갑니다."},
    ];

    const nextSteps=[];
    if(net<0) nextSteps.push({title:"적자 원인 1개만 먼저 찾기",text:"고액 거래와 지출 TOP 5에서 다음 달 줄일 항목을 하나만 고르세요."});
    if(overBudget.length>0) nextSteps.push({title:`${overBudget[0].cat1} 예산 재설계`,text:"예산을 올릴지, 소비 횟수를 줄일지 둘 중 하나를 정하세요."});
    if(net>0 && emergencyMonths<6) nextSteps.push({title:"흑자 금액 자동 분배",text:"잉여 현금을 비상금 50%, 투자 50%처럼 규칙화하세요."});
    if(net>0 && emergencyMonths>=6) nextSteps.push({title:"목표비중 기반 추가 배분 검토",text:"남는 현금을 목표 비중 기준으로 참고하여 직접 판단하세요."});
    if(pensionRemaining>0) nextSteps.push({title:"절세 한도 월할 계산",text:"남은 세액공제 한도를 남은 개월 수로 나눠 월 납입액을 정하세요."});
    if(nextSteps.length===0) nextSteps.push({title:"현재 루틴 유지",text:"거래 입력, 예산 점검, 월말 리포트 확인 루틴을 유지하세요."});

    const summaryText=[
      `${month} 월간 리포트예요 😊`,
      `재무 현황 참고 점수는 ${aiScore}점(${aiGrade})입니다. ${headline}`,
      `이번 달 수입은 ${fmt(income)}원, 지출은 ${fmt(expense)}원이에요. 그래서 최종 순현금흐름은 ${fmt(net)}원입니다.`,
      `저축률은 ${fmtPct(savingsRate)}이고, 전월 대비 지출 변화율은 ${fmtPct(expenseChange)}예요. ${topExpenseSentence}`,
      `AI 해석: ${aiMessage}`,
      issues.length ? `확인할 점\n${issues.map(i => `• ${i.title}: ${i.text}`).join("\n")}` : "확인할 점\n• 특별한 이상 신호는 크지 않아요.",
      actions.length ? `다음 달 추천 행동\n${actions.map(a => `• ${a.title}: ${a.text}`).join("\n")}` : "다음 달 추천 행동\n• 지금처럼 꾸준히 기록하고 점검하면 돼요.",
      nextSteps.length ? `실행 순서\n${nextSteps.slice(0,3).map((a,idx)=>`${idx+1}. ${a.title} - ${a.text}`).join("\n")}` : ""
    ].filter(Boolean).join("\n\n");

    return {tx,income,expense,transfer,net,savingsRate,incomeChange,expenseChange,netChange,topExpenses,incomeBreakdown,highTx,topDays,budgetRows,overBudget,warningBudget,issues,actions,summaryText,headline,topExpenseSentence,aiScore,aiTone,aiGrade,aiMessage,coachingCards,nextSteps,emergencyMonths};
  },[data,month,monthlySeries,budgetAnalysis,taxAnalysis,dashboardDetail,financialAnalysis,dashboard]);

  const copyReport=async()=>{
    try{await navigator.clipboard.writeText(report.summaryText);showToast('월간 리포트 요약을 복사했습니다.', 'success');}
    catch{showToast('복사에 실패했습니다. 브라우저 권한을 확인하세요.', 'error');}
  };

  const printReport=()=>window.print();

  const downloadReport=()=>{
    const toneColor={danger:"#c62828",warn:"#e65100",green:"#2d6a4f",info:"#1565c0",good:"#2d6a4f"};
    const html=`<!DOCTYPE html>
<html lang="ko">
<head>
<meta charset="UTF-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>${month} 월간 재무 리포트 — Season CFO</title>
<style>
  *{box-sizing:border-box;margin:0;padding:0}
  body{font-family:"Apple SD Gothic Neo","Malgun Gothic",sans-serif;background:#f4f6fa;color:#1a1a2e;padding:32px 16px}
  .wrap{max-width:720px;margin:0 auto}
  .header{background:linear-gradient(135deg,#1a1a2e 0%,#16213e 100%);color:#fff;border-radius:20px;padding:36px;margin-bottom:24px}
  .header-badge{font-size:11px;font-weight:700;letter-spacing:.12em;color:#6c7dff;margin-bottom:8px}
  .header h1{font-size:26px;font-weight:800;margin-bottom:6px}
  .header p{font-size:13px;color:rgba(255,255,255,.6)}
  .header-meta{display:flex;gap:24px;margin-top:20px}
  .meta-item{text-align:center}
  .meta-label{font-size:10px;color:rgba(255,255,255,.5);margin-bottom:4px}
  .meta-value{font-size:20px;font-weight:800}
  .meta-value.green{color:#4ade80}
  .meta-value.red{color:#f87171}
  .section{background:#fff;border-radius:16px;padding:24px;margin-bottom:16px;box-shadow:0 1px 4px rgba(0,0,0,.06)}
  .section h2{font-size:15px;font-weight:700;margin-bottom:16px;display:flex;align-items:center;gap:8px}
  table{width:100%;border-collapse:collapse}
  td{padding:10px 12px;font-size:13px;border-bottom:1px solid #f0f0f0}
  tr:last-child td{border-bottom:none}
  .td-label{color:#666;width:40%}
  .td-value{font-weight:600;text-align:right}
  .td-value.green{color:#2d6a4f}
  .td-value.red{color:#c62828}
  .issue{display:flex;gap:10px;padding:10px 14px;border-radius:10px;margin-bottom:8px;font-size:13px}
  .issue-title{font-weight:700;margin-bottom:2px}
  .issue-text{color:#555}
  .step{display:flex;gap:12px;padding:12px 0;border-bottom:1px solid #f0f0f0}
  .step:last-child{border-bottom:none}
  .step-num{width:24px;height:24px;border-radius:50%;background:#1a1a2e;color:#fff;font-size:11px;font-weight:700;display:flex;align-items:center;justify-content:center;flex-shrink:0;margin-top:1px}
  .step-title{font-size:13px;font-weight:700;margin-bottom:3px}
  .step-text{font-size:12px;color:#666}
  .summary{font-size:13px;line-height:1.8;color:#333;white-space:pre-wrap}
  .bar-wrap{margin-bottom:10px}
  .bar-label{display:flex;justify-content:space-between;font-size:12px;margin-bottom:4px}
  .bar-bg{height:8px;border-radius:4px;background:#f0f0f0;overflow:hidden}
  .bar-fill{height:100%;border-radius:4px;background:#6c7dff}
  .score-circle{width:80px;height:80px;border-radius:50%;display:flex;flex-direction:column;align-items:center;justify-content:center;margin:0 auto 12px;font-weight:800}
  .footer{text-align:center;font-size:11px;color:#aaa;margin-top:24px;padding-top:16px;border-top:1px solid #eee}
  @media print{body{padding:0;background:#fff}.section{box-shadow:none;border:1px solid #eee}}
</style>
</head>
<body>
<div class="wrap">

  <div class="header">
    <div class="header-badge">MONTHLY CFO REPORT</div>
    <h1>📊 ${month} 월간 재무 리포트</h1>
    <p>Season 개인 CFO 자산관리 · 자동 생성</p>
    <div class="header-meta">
      <div class="meta-item"><div class="meta-label">수입</div><div class="meta-value green">${fmt(report.income)}원</div></div>
      <div class="meta-item"><div class="meta-label">지출</div><div class="meta-value red">${fmt(report.expense)}원</div></div>
      <div class="meta-item"><div class="meta-label">순저축</div><div class="meta-value ${report.net>=0?"green":"red"}">${fmt(report.net)}원</div></div>
      <div class="meta-item"><div class="meta-label">저축률</div><div class="meta-value ${report.savingsRate>=20?"green":"red"}">${fmtPct(report.savingsRate)}</div></div>
    </div>
  </div>

  <div class="section">
    <h2>💬 이번 달 총평</h2>
    <p class="summary">${report.headline}\n\n${report.summaryText}</p>
  </div>

  <div class="section">
    <h2>📋 수입·지출 요약</h2>
    <table>
      <tr><td class="td-label">수입</td><td class="td-value green">${fmt(report.income)}원</td></tr>
      <tr><td class="td-label">지출</td><td class="td-value red">${fmt(report.expense)}원</td></tr>
      <tr><td class="td-label">순저축</td><td class="td-value ${report.net>=0?"green":"red"}">${fmt(report.net)}원</td></tr>
      <tr><td class="td-label">저축률</td><td class="td-value">${fmtPct(report.savingsRate)}</td></tr>
      <tr><td class="td-label">전월 대비 수입</td><td class="td-value ${report.incomeChange>=0?"green":"red"}">${report.incomeChange>=0?"+":""}${fmtPct(report.incomeChange)}</td></tr>
      <tr><td class="td-label">전월 대비 지출</td><td class="td-value ${report.expenseChange<=0?"green":"red"}">${report.expenseChange>=0?"+":""}${fmtPct(report.expenseChange)}</td></tr>
    </table>
  </div>

  ${report.topExpenses.length>0?`
  <div class="section">
    <h2>🏷️ 지출 TOP ${report.topExpenses.length}</h2>
    ${report.topExpenses.map(e=>`
    <div class="bar-wrap">
      <div class="bar-label"><span>${e.cat}</span><span>${fmt(e.amount)}원 (${fmtPct(e.rate)})</span></div>
      <div class="bar-bg"><div class="bar-fill" style="width:${Math.min(e.rate,100)}%"></div></div>
    </div>`).join("")}
  </div>`:``}

  <div class="section">
    <h2>⚠️ 주요 이슈</h2>
    ${report.issues.map(i=>`
    <div class="issue" style="background:${toneColor[i.tone]||"#666"}18;border-left:3px solid ${toneColor[i.tone]||"#666"}">
      <div><div class="issue-title" style="color:${toneColor[i.tone]||"#333"}">${i.title}</div><div class="issue-text">${i.text}</div></div>
    </div>`).join("")}
  </div>

  <div class="section">
    <h2>✅ 다음 달 액션</h2>
    ${report.nextSteps.map((s,i)=>`
    <div class="step">
      <div class="step-num">${i+1}</div>
      <div><div class="step-title">${s.title}</div><div class="step-text">${s.text}</div></div>
    </div>`).join("")}
  </div>

  <div class="section" style="text-align:center">
    <h2 style="justify-content:center">🎯 이번 달 재무 점수</h2>
    <div class="score-circle" style="background:${report.aiScore>=75?"#e8f5e9":report.aiScore>=55?"#fff8e1":"#ffebee"};color:${toneColor[report.aiTone]||"#333"}">
      <div style="font-size:28px">${report.aiScore}</div>
      <div style="font-size:10px">${report.aiGrade}</div>
    </div>
    <p style="font-size:13px;color:#555">${report.aiMessage||""}</p>
  </div>

  <div class="footer">
    Season 개인 CFO 자산관리 · ${month} 리포트 · ${new Date().toLocaleDateString("ko-KR")} 생성
  </div>

</div>
</body>
</html>`;

    const blob=new Blob([html],{type:"text/html;charset=utf-8"});
    const url=URL.createObjectURL(blob);
    const a=document.createElement("a");
    a.href=url;
    a.download=`Season_CFO_리포트_${month}.html`;
    document.body.appendChild(a);
    a.click();
    setTimeout(()=>{URL.revokeObjectURL(url);document.body.removeChild(a);},500);
    showToast(`${month} 리포트를 다운로드했습니다. 브라우저에서 열거나 인쇄하세요.`,"success");
  };

  return (
    <div className="stack monthly-report">
      <div className="card report-hero">
        <div>
          <div className="kpi-label">MONTHLY CFO REPORT</div>
          <h2>월간 리포트 자동 생성</h2>
          <p>거래내역을 기준으로 수입·지출·예산·투자·절세 행동을 월별로 자동 요약합니다.</p>
        </div>
        <div className="row">
          <select aria-label="리포트 월" value={month} onChange={e=>setMonth(e.target.value)}>
            {(months.length?months:[thisMonthISO()]).map(m=><option key={m} value={m}>{m}</option>)}
          </select>
          <button className="btn btn-sm btn-ghost" onClick={copyReport}>요약 복사</button>
          <button className="btn btn-sm btn-ghost" onClick={downloadReport}>⬇ HTML 다운로드</button>
          <button className="btn btn-sm btn-primary" onClick={printReport}>출력/PDF</button>
        </div>
      </div>

      <div className="ai-coach-hero">
        <div className={`ai-coach-panel ${report.aiTone}`}>
          <div className="ai-coach-kicker">이번 달 재무 현황 요약</div>
          <div className="ai-coach-title">{report.headline}</div>
          <div className="ai-coach-message">{report.aiMessage}</div>
          <div className="summary-chip-row">
            <span className="summary-chip-lg">💰 순현금흐름 {fmt(report.net)}원</span>
            <span className="summary-chip-lg">📈 저축률 {fmtPct(report.savingsRate)}</span>
            <span className="summary-chip-lg">🛡️ 비상금 {report.emergencyMonths.toFixed(1)}개월</span>
            <span className="summary-chip-lg">✅ 추천 행동 {report.actions.length}개</span>
          </div>
        </div>
        <div className="ai-coach-score-card">
          <div className="kpi-label">이달 재무 현황 참고 점수</div>
          <div className={`ai-coach-score ${report.aiTone==="good"?"text-green":report.aiTone==="danger"?"text-red":"text-accent"}`}>{report.aiScore}<span>/100</span></div>
          <span className={`badge ${report.aiTone==="good"?"badge-green":report.aiTone==="danger"?"badge-red":"badge-amber"}`}>{report.aiGrade}</span>
          <p className="small muted">현금흐름, 저축률, 예산 초과, 비상금, 절세 여력을 함께 반영한 참고 점수입니다. 투자자문이 아닌 현황 계산값입니다.</p>
        </div>
      </div>

      <div className="ai-coach-grid">
        {report.coachingCards.map((c,idx)=>(
          <div key={idx} className={`ai-coach-card ${c.tone}`}>
            <div className="ai-coach-card-head"><span>{c.icon}</span><strong>{c.title}</strong></div>
            <p>{c.text}</p>
          </div>
        ))}
      </div>

      <div className="card">
        <div className="card-title"><h3>다음 달 실행 순서</h3><span className="badge badge-accent">자동 코칭</span></div>
        <div className="g3">
          {report.nextSteps.slice(0,3).map((step,idx)=>(
            <div key={idx} className="ai-coach-next">
              <div className="ai-coach-next-no">{idx+1}</div>
              <div><strong>{step.title}</strong><p>{step.text}</p></div>
            </div>
          ))}
        </div>
      </div>

      <div className="kpi-grid">
        <KpiCard label="월 수입" value={report.income} unit="원" tone="green"/>
        <KpiCard label="월 지출" value={report.expense} unit="원" tone="red"/>
        <KpiCard label="순현금흐름" value={report.net} unit="원" tone={report.net>=0?"green":"red"}/>
        <KpiCard label="저축률" value={report.savingsRate} unit="%" accent/>
      </div>

      <div className="g3">
        <div className="card">
          <h3>월간 핵심 요약</h3>
          <div className="stat-row"><span className="stat-label">전월 대비 수입</span><span className={`stat-value ${report.incomeChange>=0?"text-green":"text-red"}`}>{fmtPct(report.incomeChange)}</span></div>
          <div className="stat-row"><span className="stat-label">전월 대비 지출</span><span className={`stat-value ${report.expenseChange>0?"text-red":"text-green"}`}>{fmtPct(report.expenseChange)}</span></div>
          <div className="stat-row"><span className="stat-label">전월 대비 순현금흐름</span><span className={`stat-value ${report.netChange>=0?"text-green":"text-red"}`}>{fmtPct(report.netChange)}</span></div>
          <div className="stat-row"><span className="stat-label">거래 건수</span><span className="stat-value">{report.tx.length}건</span></div>
        </div>

        <div className="card">
          <h3>자동 진단</h3>
          <div className="stack" style={{gap:8}}>
            {report.issues.map((i,idx)=>(
              <div key={idx} className={`compact-insight ${i.tone}`}>
                <span>{i.tone==="danger"?"🔥":i.tone==="warn"?"⚠️":i.tone==="info"?"💡":"✅"}</span>
                <div><strong>{i.title}</strong><p>{i.text}</p></div>
              </div>
            ))}
          </div>
        </div>

        <div className="card">
          <h3>다음 달 행동 추천</h3>
          <div className="stack" style={{gap:8}}>
            {report.actions.map((a,idx)=>(
              <div key={idx} className="action-item">
                <span className="badge badge-accent">{a.tag}</span>
                <div><strong>{a.title}</strong><p>{a.text}</p></div>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="g2">
        <div className="card">
          <h3>지출 TOP 5</h3>
          {report.topExpenses.length?report.topExpenses.map(x=>(
            <div key={x.cat} className="budget-item">
              <div className="budget-header">
                <span className="budget-name">{x.cat}</span>
                <span className="budget-nums">{fmt(x.amount)}원 · {fmtPct(x.rate)}</span>
              </div>
              <div className="progress"><div className="progress-fill pf-red" style={{width:`${clamp(x.rate,0,100)}%`}}/></div>
            </div>
          )):<div className="empty">지출 데이터가 없습니다.</div>}
        </div>

        <div className="card">
          <h3>예산 점검</h3>
          {report.budgetRows.slice(0,6).map(b=>(
            <div key={b.cat1} className="budget-item">
              <div className="budget-header">
                <span className="budget-name">{b.cat1}</span>
                <div className="row" style={{gap:8}}>
                  <span className="budget-nums">{fmt(b.spent)} / {fmt(b.budget)}원</span>
                  <span className={`badge ${b.status==="초과"?"badge-red":b.status==="주의"?"badge-amber":"badge-green"}`}>{b.status}</span>
                </div>
              </div>
              <div className="progress"><div className={`progress-fill ${b.status==="초과"?"pf-red":b.status==="주의"?"pf-amber":"pf-accent"}`} style={{width:`${clamp(b.rate,0,100)}%`}}/></div>
            </div>
          ))}
        </div>
      </div>

      <div className="g2">
        <div className="card">
          <h3>고액 거래 TOP 5</h3>
          {report.highTx.length?report.highTx.map(t=>(
            <div key={t.id} className="tx-item">
              <div className="tx-icon" style={{background:t.type==="수입"?"var(--green-bg)":t.type==="지출"?"var(--red-bg)":"var(--surface2)"}}>{t.type==="수입"?"💰":t.type==="지출"?"💳":"🔄"}</div>
              <div className="tx-meta"><div className="tx-name">{t.content||t.cat2}</div><div className="tx-date">{t.date} · {t.cat1}</div></div>
              <div className={`tx-amt ${t.type==="수입"?"text-green":t.type==="지출"?"text-red":""}`}>{fmt(t.amount)}원</div>
            </div>
          )):<div className="empty">100만원 이상 거래가 없습니다.</div>}
        </div>

        <div className="card">
          <h3>보고서 원문</h3>
          <textarea readOnly aria-label="리포트 요약 문장" value={report.summaryText} style={{width:"100%",minHeight:300,padding:14,borderRadius:12,border:"1px solid var(--border2)",background:"var(--surface2)",color:"var(--text2)",fontSize:12,lineHeight:1.6}}/>
        </div>
      </div>
    </div>
  );
}

export { MonthlyReportTab };
