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
import { frequentTransactions } from "../frequentTx.js";
import { parseVoiceEntry } from "../voiceEntry.js";

// ─── SVG Charts ───────────────────────────────────────────────────────────────
function polarToCartesian(cx,cy,r,deg){ const rad=(deg-90)*Math.PI/180; return {x:cx+r*Math.cos(rad),y:cy+r*Math.sin(rad)}; }

function arcPath(cx,cy,r,s,e){
  if(Math.abs(e-s)>=360) e=s+359.99;
  const ps=polarToCartesian(cx,cy,r,s), pe=polarToCartesian(cx,cy,r,e);
  return `M${ps.x} ${ps.y} A${r} ${r} 0 ${e-s>180?1:0} 1 ${pe.x} ${pe.y}`;
}

function polylinePath(pts){ return pts.map((p,i)=>`${i===0?"M":"L"}${p.x},${p.y}`).join(" "); }

function areaPath(pts,base){ if(!pts.length) return ""; const d=polylinePath(pts); return `${d} L${pts[pts.length-1].x},${base} L${pts[0].x},${base} Z`; }

function MonthlyTrendChart({ data }) {
  const rows = (data||[]).slice(-12);
  if(!rows.length) return <div className="empty">거래내역을 입력하면 차트가 표시됩니다.</div>;
  const [hovered, setHovered] = useState(null);
  const W=560,H=180,ml=52,mr=12,mt=12,mb=28,iW=W-ml-mr,iH=H-mt-mb;
  const maxVal=Math.max(...rows.map(r=>Math.max(n(r.income),n(r.expense))),1);
  const minNet=Math.min(...rows.map(r=>n(r.net)),0);
  const maxY=maxVal,minY=minNet,range=maxY-minY||1;
  const y=(v)=>mt+((maxY-v)/range)*iH;
  const step=iW/Math.max(rows.length,1);
  const linePts=rows.map((r,i)=>({x:ml+step*i+step/2,y:y(n(r.net))}));
  const incBars=rows.map((r,i)=>{ const bx=ml+step*i+step*.12,bw=step*.3,v=n(r.income),by=y(v); return {x:bx,y:by,w:bw,h:mt+iH-by}; });
  const expBars=rows.map((r,i)=>{ const bx=ml+step*i+step*.46,bw=step*.3,v=n(r.expense),by=y(v); return {x:bx,y:by,w:bw,h:mt+iH-by}; });
  const grids=Array.from({length:4}).map((_,i)=>minY+(range*i)/3);
  const hRow = hovered !== null ? rows[hovered] : null;
  const hX = hovered !== null ? ml+step*hovered+step/2 : null;
  return (
    <div style={{position:"relative"}}>
      <div className="chart-legend">
        <span><i className="legend-dot" style={{background:"#6c7dff"}}/>수입</span>
        <span><i className="legend-dot" style={{background:"#ff5c72"}}/>지출</span>
        <span><i className="legend-dot" style={{background:"#34d58a"}}/>순수입</span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="chart-svg" style={{overflow:"visible"}}
        onMouseLeave={()=>setHovered(null)}>
        <defs>
          <linearGradient id="netGrad" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor="#34d58a" stopOpacity=".2"/>
            <stop offset="100%" stopColor="#34d58a" stopOpacity=".02"/>
          </linearGradient>
        </defs>
        {grids.map((gv,i)=>(
          <g key={i}>
            <line x1={ml} x2={W-mr} y1={y(gv)} y2={y(gv)} stroke="#2a2d36" strokeDasharray="4 3"/>
            <text x={ml-6} y={y(gv)+4} textAnchor="end" fontSize="10" fill="#5a6278">{fmt(gv/10000)}만</text>
          </g>
        ))}
        <line x1={ml} x2={W-mr} y1={y(0)} y2={y(0)} stroke="#353840"/>
        {/* 호버 컬럼 하이라이트 */}
        {hovered!==null&&<rect x={ml+step*hovered} y={mt} width={step} height={iH} fill="rgba(255,255,255,.04)" rx="4"/>}
        {incBars.map((b,i)=><rect key={`i${i}`} x={b.x} y={b.y} width={b.w} height={b.h} rx="4" fill="#6c7dff" opacity={hovered===null||hovered===i?".85":".3"}
          style={{transition:"opacity .15s"}}/>)}
        {expBars.map((b,i)=><rect key={`e${i}`} x={b.x} y={b.y} width={b.w} height={b.h} rx="4" fill="#ff5c72" opacity={hovered===null||hovered===i?".85":".3"}
          style={{transition:"opacity .15s"}}/>)}
        <path d={areaPath(linePts,y(0))} fill="url(#netGrad)"/>
        <path d={polylinePath(linePts)} fill="none" stroke="#34d58a" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round"/>
        {linePts.map((p,i)=><circle key={`p${i}`} cx={p.x} cy={p.y} r={hovered===i?"5":"3.5"} fill="#34d58a"
          style={{transition:"r .15s"}}/>)}
        {/* 호버 수직선 */}
        {hovered!==null&&<line x1={hX} x2={hX} y1={mt} y2={mt+iH} stroke="#f0f1f3" strokeWidth=".8" strokeDasharray="3 3" opacity=".4"/>}
        {/* 마우스 이벤트 캡처용 투명 컬럼 */}
        {rows.map((r,i)=>(
          <rect key={`hit${i}`} x={ml+step*i} y={mt} width={step} height={iH} fill="transparent"
            onMouseEnter={()=>setHovered(i)} style={{cursor:"crosshair"}}/>
        ))}
        {rows.map((r,i)=>(
          <text key={r.month} x={ml+step*i+step/2} y={H-6} textAnchor="middle" fontSize="10"
            fill={hovered===i?"#f0f1f3":"#5a6278"} style={{transition:"fill .15s"}}>
            {String(r.month).slice(5)}
          </text>
        ))}
      </svg>
      {/* 호버 툴팁 */}
      {hRow&&hovered!==null&&(
        <div className="chart-hover-tooltip" style={{
          left: `${Math.min(Math.max(((ml+step*hovered+step/2)/W)*100, 10), 80)}%`,
        }}>
          <div className="cht-month">{hRow.month}</div>
          <div className="cht-row"><span style={{color:"#6c7dff"}}>■</span> 수입 {fmt(hRow.income)}원</div>
          <div className="cht-row"><span style={{color:"#ff5c72"}}>■</span> 지출 {fmt(hRow.expense)}원</div>
          <div className="cht-row" style={{borderTop:"0.5px solid rgba(255,255,255,.1)",marginTop:4,paddingTop:4}}>
            <span style={{color:"#34d58a"}}>■</span> 순수입 <strong style={{color:hRow.net>=0?"#34d58a":"#ff5c72"}}>{fmt(hRow.net)}원</strong>
          </div>
        </div>
      )}
    </div>
  );
}

function AssetDonutChart({ segments }) {
  const rows=(segments||[]).filter(s=>n(s.value)>0);
  if(!rows.length) return <div className="empty">자산 데이터가 없습니다.</div>;
  const [hovered, setHovered] = useState(null);
  const total=rows.reduce((s,r)=>s+n(r.value),0);
  const colors=["#6c7dff","#34d58a","#f0b429","#ff5c72","#60c5e8","#a78bfa"];
  let angle=0;
  const slices=rows.map((r,i)=>{ const value=n(r.value),sweep=(value/total)*360,start=angle,end=angle+sweep; angle=end; return {...r,color:colors[i%colors.length],start,end,pct:value/total*100}; });
  const hovSlice = hovered!==null ? slices[hovered] : null;
  return (
    <div className="donut-wrap">
      <div style={{position:"relative"}}>
        <svg viewBox="0 0 200 200" className="chart-svg">
          {slices.map((s,i)=>{
            const isHov = hovered===i;
            // hover 시 세그먼트를 바깥으로 살짝 이동
            const mid=(s.start+s.end)/2;
            const rad=mid*Math.PI/180;
            const dx=isHov?Math.cos(rad)*5:0;
            const dy=isHov?Math.sin(rad)*5:0;
            return (
              <path key={s.label}
                d={arcPath(100+dx,100+dy,72,s.start,s.end)}
                fill="none" stroke={s.color}
                strokeWidth={isHov?"34":"28"}
                strokeLinecap="butt"
                opacity={hovered===null||isHov?1:.5}
                style={{transition:"all .2s cubic-bezier(.2,.8,.2,1)",cursor:"pointer"}}
                onMouseEnter={()=>setHovered(i)}
                onMouseLeave={()=>setHovered(null)}
              />
            );
          })}
          <circle cx="100" cy="100" r="50" fill="#161920"/>
          {hovSlice ? (
            <>
              <text x="100" y="90" textAnchor="middle" fontSize="9" fill="#9ba3b5">{hovSlice.label}</text>
              <text x="100" y="108" textAnchor="middle" fontSize="13" fontWeight="800" fill={hovSlice.color}>
                {fmtPct(hovSlice.pct)}
              </text>
              <text x="100" y="122" textAnchor="middle" fontSize="9" fill="#9ba3b5">{fmt(n(hovSlice.value)/10000)}만</text>
            </>
          ) : (
            <>
              <text x="100" y="96" textAnchor="middle" fontSize="10" fill="#5a6278">총자산</text>
              <text x="100" y="116" textAnchor="middle" fontSize="16" fontWeight="800" fill="#f0f1f3">{fmt(total/100000000)}억</text>
            </>
          )}
        </svg>
      </div>
      <div>
        {slices.map((s,i)=>(
          <div key={s.label} className="stat-row"
            style={{padding:"7px 0",opacity:hovered===null||hovered===i?1:.4,transition:"opacity .15s",cursor:"pointer"}}
            onMouseEnter={()=>setHovered(i)}
            onMouseLeave={()=>setHovered(null)}
          >
            <span className="row" style={{gap:8}}>
              <i className="legend-dot" style={{background:s.color,width:10,height:10,borderRadius:"50%",display:"inline-block",flexShrink:0}}/>
              <span style={{fontSize:12,color:"var(--text2)"}}>{s.label}</span>
            </span>
            <span style={{fontSize:12,color:"var(--text)",fontVariantNumeric:"tabular-nums"}}>{fmtPct(s.pct)}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function AnimatedScoreBar({ value }) {
  const score = clamp(n(value), 0, 100);
  const color = score >= 70 ? "#34d58a" : score >= 50 ? "#6c7dff" : score >= 35 ? "#f0b429" : "#ff5c72";
  const label = score >= 70 ? "안정권" : score >= 50 ? "관리 필요" : score >= 35 ? "주의 구간" : "위험 구간";

  return (
    <div className="animated-score-wrap">
      <div className="animated-score-top">
        <span>{label}</span>
        <b>{Math.round(score)}%</b>
      </div>
      <div className="animated-score-track">
        <div className="animated-score-fill" style={{ width: `${score}%`, background: color }} />
        <div className="animated-score-glow" style={{ left: `${score}%`, background: color }} />
      </div>
      <div className="animated-score-scale">
        <span>0</span>
        <span>50</span>
        <span>100</span>
      </div>
    </div>
  );
}

// ─── 대시보드 자연어 요약/결론/조언 생성 ────────────────────────────────────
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

function CFOFlowStrip({ currentAction, nextAction, completedAction }) {
  return (
    <div className="cfo-flow-strip">
      <div className={`cfo-flow-step ${completedAction ? "done" : ""}`}>
        <div className="cfo-flow-no">{completedAction ? "✓" : (currentAction?.flowStepNumber || 1)}</div>
        <div className="cfo-flow-copy">
          <span>{completedAction ? "완료한 행동" : "현재 단계"}</span>
          <strong>{completedAction?.title || currentAction?.title || "현재 행동"}</strong>
          <p>{completedAction ? "입력한 금액 기준으로 반영 완료" : (currentAction?.flowNextLabel || "실행 후 다음 단계로 이동")}</p>
        </div>
      </div>
      <div className="cfo-flow-arrow">→</div>
      <div className="cfo-flow-step">
        <div className="cfo-flow-no">{nextAction?.flowStepNumber || ((currentAction?.flowStepNumber || 1) + 1)}</div>
        <div className="cfo-flow-copy">
          <span>다음 예정 행동</span>
          <strong>{nextAction?.title || "실행 후 자동 계산"}</strong>
          <p>{nextAction?.desc || "이번 실행 결과를 반영한 뒤 다음 행동을 보여줍니다."}</p>
        </div>
      </div>
    </div>
  );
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

function CountUpNumber({ value, duration=650 }) {
  const [display, setDisplay] = useState(0);
  useEffect(()=>{
    const end = Math.round(n(value));
    let frame = 0;
    const frames = Math.max(Math.round(duration / 16), 1);
    const timer = setInterval(()=>{
      frame += 1;
      const progress = 1 - Math.pow(1 - frame / frames, 3);
      setDisplay(Math.round(end * progress));
      if (frame >= frames) {
        setDisplay(end);
        clearInterval(timer);
      }
    }, 16);
    return ()=>clearInterval(timer);
  }, [value, duration]);
  return <>{display}</>;
}

function CFODecisionDashboard({ model, data, onExecuteAction, onUndoAction, undoState, onRollbackHistory }) {
  if (!model) return null;
  const [executedAction, setExecutedAction] = useState(null);
  const [pendingAction, setPendingAction] = useState(null);
  const [showWhy, setShowWhy] = useState(false);
  const [showMoreActions, setShowMoreActions] = useState(false);
  const [flowNextAction, setFlowNextAction] = useState(null);
  const [flowCompletedAction, setFlowCompletedAction] = useState(null);

  const priorityLabel = { high:"최우선", mid:"중요", low:"관리" };
  const baseTopAction = model.actions?.[0];
  const topAction = flowNextAction || baseTopAction;
  const otherActions = (model.actions || []).filter(a => getCFOActionRuleKey(a) !== getCFOActionRuleKey(topAction)).slice(0, 3);
  const cfoHistory = Array.isArray(data?.cfoActionHistory) ? data.cfoActionHistory.slice(0, 8) : [];
  const mainReason = model.scoreLosses?.[0];
  const statusEmoji = model.tone === "green" ? "🟢" : model.tone === "accent" ? "🔵" : model.tone === "amber" ? "🟡" : "🔴";
  const toneClass = model.tone === "green" ? "ok" : model.tone === "accent" ? "info" : model.tone === "amber" ? "warn" : "danger";

  const headline = model.status === "위험"
    ? "지금은 투자보다 재무 안전장치가 먼저입니다"
    : model.status === "주의 필요"
      ? "지금은 현금흐름을 먼저 정리해야 합니다"
      : model.status === "양호"
        ? "좋은 흐름입니다. 낮은 항목만 보강하세요"
        : "현재 재무 구조는 안정권입니다";

  const handleConfirmExecute = (action, form) => {
    if (!action) return;
    const preview = buildCFOActionPreview(model, action, form);
    const currentData = model.sourceData || data;
    const simulatedAfter = applyCFOActionToData(currentData, action, { ...form, forceRun:true, __previewOnly:true });
    const nextAction = buildNextCFOFlowAction(simulatedAfter, action);
    onExecuteAction?.(action, form);
    setExecutedAction({
      id: uid(),
      title: action.title,
      preview,
      nextAction,
      executedAt: new Date().toLocaleString("ko-KR"),
    });
    setFlowCompletedAction(action);
    setFlowNextAction(nextAction);
    setPendingAction(null);
  };

  const topPreview = topAction ? buildCFOActionPreview(model, topAction) : null;
  const previewNextAction = flowNextAction || (topAction ? buildNextCFOFlowAction(model.sourceData || data, null) : null);

  return (
    <section className={`cfo-app-screen ${toneClass}`}>
      <div className="cfo-app-status-card">
        <div className="cfo-app-status-left">
          <span className="cfo-app-kicker">이번 달 재무 현황 참고</span>
          <h2>재무 상태: {model.status} {statusEmoji}</h2>
          <p>{headline}</p>
        </div>

        <div className="cfo-app-score-card">
          <div className="cfo-app-score">
            <CountUpNumber value={model.totalScore} />
            <span>/100</span>
          </div>
          <AnimatedScoreBar value={model.totalScore} />
        </div>
      </div>

      <div className="cfo-app-conclusion">
        <span>핵심 결론</span>
        <strong>{headline}</strong>
        <p>{mainReason ? `${mainReason.label}에서 ${mainReason.lost}점 감점되었습니다. ${mainReason.reason}` : "현재 입력된 데이터 기준으로 큰 감점 요인이 없습니다."}</p>
      </div>

      {topAction ? (
        <div className="cfo-app-action-card">
          <div className="cfo-app-action-main">
            <div className="cfo-app-action-badge">1</div>
            <div className="cfo-app-action-copy">
              <div className="row-between">
                <span className="cfo-app-section-label">이번 달 점검 항목 (참고)</span>
                <span className={`badge ${topAction.priority==="high"?"badge-red":topAction.priority==="mid"?"badge-amber":"badge-accent"}`}>
                  {priorityLabel[topAction.priority] || "관리"}
                </span>
              </div>
              <h3>{topAction.title}</h3>
              <p>{topAction.desc}</p>
            </div>
          </div>

          <CFOFlowStrip currentAction={topAction} nextAction={previewNextAction} completedAction={flowCompletedAction} />

          <div className="cfo-app-preview-strip">
            <div>
              <span>현재</span>
              <strong>{topPreview?.currentScore ?? model.totalScore}</strong>
            </div>
            <em>→</em>
            <div>
              <span>예상</span>
              <strong className="after">{topPreview?.nextScore ?? model.totalScore}</strong>
            </div>
            <div className="cfo-app-preview-note">
              +{topAction.expectedScore || 0}점 개선 예상
            </div>
          </div>

          <button className="cfo-app-primary-btn" onClick={()=>setPendingAction(topAction)}>
            {flowNextAction ? "다음 항목 확인하기" : "입력값 기록하기"}
          </button>
        </div>
      ) : (
        <div className="card empty">추천 행동이 없습니다.</div>
      )}

      {executedAction && (
        <div className="cfo-app-result-card">
          <div className="cfo-app-result-icon">✓</div>
          <div>
            <strong>입력 완료</strong>
            <p>{executedAction.title}</p>
            <span>{executedAction.preview.currentScore} → {executedAction.preview.nextScore} 예상</span>
          </div>
        </div>
      )}

      {executedAction?.nextAction && (
        <div className="cfo-next-action-panel">
          <div>
            <small>NEXT ACTION</small>
            <strong>{executedAction.nextAction.title}</strong>
            <p>{executedAction.nextAction.desc}</p>
          </div>
          <button className="btn btn-success" onClick={()=>setPendingAction(executedAction.nextAction)}>
            확인하기
          </button>
        </div>
      )}

      <div className="cfo-app-accordion">
        <button onClick={()=>setShowWhy(v=>!v)}>
          왜 이걸 추천했나요? <span>{showWhy ? "접기" : "보기"}</span>
        </button>
        {showWhy && (
          <div className="cfo-app-accordion-body">
            <div className="cfo-app-score-grid">
              {(model.scoreItems || []).map((item, idx)=>{
                const rate = item.max > 0 ? item.score / item.max * 100 : 0;
                const color = rate >= 80 ? "var(--green)" : rate >= 55 ? "var(--accent)" : rate >= 35 ? "var(--amber)" : "var(--red)";
                return (
                  <div key={idx} className="cfo-app-score-item">
                    <div className="row-between">
                      <b>{item.label}</b>
                      <span style={{color}}>{item.score}/{item.max}</span>
                    </div>
                    <div className="progress"><div className="progress-fill" style={{width:`${clamp(rate,0,100)}%`,background:color}} /></div>
                    <p>{item.reason}</p>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        <button onClick={()=>setShowMoreActions(v=>!v)}>
          다른 행동 보기 <span>{showMoreActions ? "접기" : "보기"}</span>
        </button>
        {showMoreActions && showMoreActions !== "history" && (
          <div className="cfo-app-accordion-body">
            {otherActions.length ? otherActions.map((a, i)=>(
              <div key={i} className="cfo-app-secondary-action">
                <div>
                  <strong>{a.title}</strong>
                  <p>{a.desc}</p>
                </div>
                <button className="btn btn-ghost btn-sm" onClick={()=>setPendingAction(a)}>실행</button>
              </div>
            )) : <div className="empty">추가 행동이 없습니다.</div>}
          </div>
        )}

        <button onClick={()=>setShowMoreActions(v=>v === "history" ? false : "history")}>
          실행 기록 보기 <span>{showMoreActions === "history" ? "접기" : "보기"}</span>
        </button>
        {showMoreActions === "history" && (
          <div className="cfo-app-accordion-body">
            <CFOExecutionHistoryPanel history={cfoHistory} onRollback={onRollbackHistory} />
          </div>
        )}

      </div>

      {pendingAction && (
        <CFOActionInputModal
          action={pendingAction}
          model={model}
          data={model.sourceData}
          onClose={()=>setPendingAction(null)}
          onConfirm={(form)=>handleConfirmExecute(pendingAction, form)}
        />
      )}

      {undoState?.available && (
        <CFOUndoToast title={undoState.title} onUndo={onUndoAction} />
      )}
    </section>
  );
}

function CFOExecutionHistoryPanel({ history=[], onRollback }) {
  if (!history.length) return <div className="empty">아직 CFO 실행 기록이 없습니다.</div>;
  return (
    <div className="cfo-history-panel">
      <div className="cfo-history-head">
        <strong>최근 CFO 실행 기록</strong>
        <span>개별 실행만 되돌릴 수 있습니다</span>
      </div>
      <div className="cfo-history-list">
        {history.map((h)=>{
          const amount = n(h.actualDepositAmount ?? h.amount);
          const dateLabel = h.executedDate || (h.executedAt ? String(h.executedAt).slice(0,10) : "-");
          return (
            <div className="cfo-history-item" key={h.id || h.executionId || h.executionKey}>
              <div>
                <h4>{h.title || "CFO 실행"}</h4>
                <p>{dateLabel} · {h.fromAccount || "출금계좌"} → {h.toAccount || "반영계좌"}</p>
                <div className="cfo-history-tags">
                  <span className="cfo-history-tag">{h.kind || "action"}</span>
                  <span className="cfo-history-tag">{fmt(amount)}원</span>
                  {h.forcedDuplicate ? <span className="cfo-history-tag">강제 재실행</span> : null}
                  {h.executionMonth ? <span className="cfo-history-tag">{h.executionMonth}</span> : null}
                </div>
              </div>
              <button className="cfo-history-rollback" onClick={()=>onRollback?.(h.id || h.executionId)}>
                이 실행 되돌리기
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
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

function CFOActionInputModal({ action, model, data, onClose, onConfirm }) {
  const [form, setForm] = useState(()=>defaultCFOActionForm({ action, model, data }));
  const preview = buildCFOActionPreview(model, action, form);
  const duplicateInfo = getCFOExecutionDuplicateInfo(data, action, form);
  const verification = buildCFOExecutionVerification(data, action, form);
  const accounts = (data?.accounts || []).filter(a=>a.active);
  const updateForm = (patch) => setForm(prev=>({ ...prev, ...patch }));
  const isCompound = form.kind === "compound";
  const actualTotal = isCompound ? n(form.emergencyAmount) + n(form.isaAmount) : n(form.kind === "investment" ? (form.actualDepositAmount ?? form.amount) : form.amount);
  const amountLabel = form.kind === "budget" ? "절감 목표 금액" : form.kind === "investment" ? "실제 ISA 입금/투자금액" : form.kind === "emergency" ? "비상금 이체 금액" : "실제 실행금액";
  const confirmLabel = isCompound ? "비상금·ISA 분리 반영" : form.kind === "budget" ? "예산에 반영" : form.kind === "investment" ? "자산까지 자동 반영" : form.kind === "emergency" ? "거래내역에 비상금 반영" : "입력 반영";
  const amountError = form.kind !== "memo" && actualTotal <= 0;
  const accountError = isCompound
    ? (!form.fromAccount || (n(form.emergencyAmount) > 0 && !form.emergencyAccount) || (n(form.isaAmount) > 0 && !form.investmentAccount))
    : ["emergency","investment"].includes(form.kind) && (!form.fromAccount || !form.toAccount);

  return (
    <div className="apple-cfo-modal-overlay" role="dialog" aria-modal="true">
      <div className="apple-cfo-modal cfo-input-modal">
        <div className="apple-cfo-modal-handle" />
        <div className="apple-cfo-modal-head">
          <div>
            <span>실행 전 입력</span>
            <h3>{action.title}</h3>
          </div>
          <button className="apple-cfo-close" onClick={onClose}>×</button>
        </div>

        <p className="apple-cfo-modal-desc">{action.desc}</p>

        <div className="cfo-input-preview cfo-input-preview-live">
          <div>
            <small>반영 위치</small>
            <b>{isCompound ? "비상금계좌 + ISA + 포트폴리오" : form.kind === "budget" ? "예산/지출 관리" : form.kind === "investment" ? "거래내역 + 포트폴리오 + 현금자산" : form.kind === "emergency" ? "거래내역 + 비상금 목표" : "CFO 실행 기록"}</b>
          </div>
          <div>
            <small>예상 점수</small>
            <b>{preview.currentScore} → {preview.nextScore}</b>
          </div>
          <div className="cfo-live-wide">
            <small>입력값 반영 결과</small>
            <b>{preview.after}</b>
            <em>{preview.effect}</em>
          </div>
          {isCompound && n(form.isaAmount) > 0 && (
            <div className="cfo-live-wide">
              <small>ISA 투자 배분</small>
              <b>{buildCFOInvestmentAllocation(form.isaAmount).map(a=>`${a.name} ${fmt(a.buyAmount)}원`).join(" / ")}</b>
              <em>출금계좌에서 총 {fmt(n(form.emergencyAmount)+n(form.isaAmount))}원 차감 → 비상금 {fmt(form.emergencyAmount)}원 / ISA {fmt(form.isaAmount)}원 분리 반영</em>
            </div>
          )}
          {form.kind === "investment" && n(form.actualDepositAmount ?? form.amount) > 0 && (
            <div className="cfo-live-wide">
              <small>목표비중 부족분</small>
              <b>{buildCFOInvestmentAllocation(form.actualDepositAmount ?? form.amount).map(a=>`${a.name} ${fmt(a.buyAmount)}원`).join(" / ")}</b>
              <em>현금성 자산 차감 → ISA 계좌금액 증가 → 포트폴리오 수량/평균단가 증가 → 거래내역 2건 기록</em>
            </div>
          )}
        </div>

        <div className="cfo-input-grid">
          <div className="field">
            <label>날짜</label>
            <input type="date" value={form.date} onChange={(e)=>updateForm({date:e.target.value})} />
          </div>

          {isCompound && (
            <>
              <div className="field">
                <label>CFO 추천 총액</label>
                <input type="number" value={form.recommendedAmount ?? actualTotal} onChange={(e)=>updateForm({recommendedAmount:e.target.value})} placeholder="추천 총액" />
                <div className="field-hint">추천값은 참고용입니다. 아래 비상금/ISA 금액이 실제 반영 기준입니다.</div>
              </div>
              <div className={`field ${n(form.emergencyAmount) < 0 ? "field-has-error" : ""}`}>
                <label>비상금 저축금액</label>
                <input type="number" value={form.emergencyAmount} onChange={(e)=>updateForm({emergencyAmount:e.target.value})} placeholder="비상금으로 따로 넣을 금액" />
              </div>
              <div className={`field ${n(form.isaAmount) < 0 ? "field-has-error" : ""}`}>
                <label>ISA 입금/투자금액</label>
                <input type="number" value={form.isaAmount} onChange={(e)=>updateForm({isaAmount:e.target.value, actualDepositAmount:e.target.value})} placeholder="ISA에 따로 넣을 금액" />
              </div>
              <div className={`field ${accountError ? "field-has-error" : ""}`}>
                <label>출금계좌</label>
                <select value={form.fromAccount} onChange={(e)=>updateForm({fromAccount:e.target.value})}>
                  <option value="">선택</option>
                  {accounts.map(a=><option key={a.id} value={a.name}>{a.name}</option>)}
                </select>
              </div>
              <div className={`field ${accountError ? "field-has-error" : ""}`}>
                <label>비상금 입금계좌</label>
                <select value={form.emergencyAccount} onChange={(e)=>updateForm({emergencyAccount:e.target.value})}>
                  <option value="">선택</option>
                  {accounts.map(a=><option key={a.id} value={a.name}>{a.name}</option>)}
                </select>
              </div>
              <div className={`field ${accountError ? "field-has-error" : ""}`}>
                <label>ISA 투자계좌</label>
                <select value={form.investmentAccount} onChange={(e)=>updateForm({investmentAccount:e.target.value, toAccount:e.target.value})}>
                  <option value="">선택</option>
                  {accounts.map(a=><option key={a.id} value={a.name}>{a.name}</option>)}
                </select>
              </div>
            </>
          )}

          {!isCompound && form.kind === "investment" && (
            <>
              <div className="field">
                <label>CFO 추천금액</label>
                <input type="number" value={form.recommendedAmount ?? form.amount} onChange={(e)=>updateForm({recommendedAmount:e.target.value})} placeholder="추천 금액" />
                <div className="field-hint">추천금액도 수정 가능하지만, 실제 반영은 아래 실제 입금/투자금액을 기준으로 처리됩니다.</div>
              </div>
              <div className={`field ${amountError ? "field-has-error" : ""}`}>
                <label>실제 ISA 입금/투자금액</label>
                <input type="number" value={form.actualDepositAmount ?? form.amount} onChange={(e)=>updateForm({actualDepositAmount:e.target.value, amount:e.target.value})} placeholder="실제로 ISA에 넣을 금액을 입력" />
                <div className="field-hint">이 금액을 기준으로 점수·검증·거래내역·ISA 계좌금액·포트폴리오가 다시 계산됩니다.</div>
              </div>
            </>
          )}

          {!isCompound && form.kind !== "investment" && (
            <>
              <div className="field">
                <label>CFO 추천금액</label>
                <input type="number" value={form.recommendedAmount ?? form.amount} onChange={(e)=>updateForm({recommendedAmount:e.target.value})} placeholder="추천 금액" />
                <div className="field-hint">추천금액은 참고용입니다. 실제 반영은 아래 실제 실행금액 기준으로 처리됩니다.</div>
              </div>
              <div className={`field ${amountError ? "field-has-error" : ""}`}>
                <label>{form.kind === "memo" ? "실제 실행금액" : amountLabel}</label>
                <input type="number" value={form.amount} onChange={(e)=>updateForm({amount:e.target.value, actualDepositAmount:e.target.value})} placeholder="실제로 반영할 금액" />
              </div>
            </>
          )}

          {!isCompound && ["emergency","investment"].includes(form.kind) && (
            <>
              <div className={`field ${accountError ? "field-has-error" : ""}`}>
                <label>출금계좌</label>
                <select value={form.fromAccount} onChange={(e)=>updateForm({fromAccount:e.target.value})}>
                  <option value="">선택</option>
                  {accounts.map(a=><option key={a.id} value={a.name}>{a.name}</option>)}
                </select>
              </div>
              <div className={`field ${accountError ? "field-has-error" : ""}`}>
                <label>{form.kind === "investment" ? "투자계좌" : "입금계좌"}</label>
                <select value={form.toAccount} onChange={(e)=>updateForm({toAccount:e.target.value})}>
                  <option value="">선택</option>
                  {accounts.map(a=><option key={a.id} value={a.name}>{a.name}</option>)}
                </select>
              </div>
            </>
          )}

          {form.kind === "budget" && (
            <>
              <div className="field">
                <label>절감 항목</label>
                <select value={form.budgetCategory} onChange={(e)=>updateForm({budgetCategory:e.target.value})}>
                  {(data?.budgets || []).map(b=><option key={b.id} value={b.cat1}>{b.cat1}</option>)}
                </select>
              </div>
              <div className="field">
                <label>적용 방식</label>
                <select value={form.applyScope} onChange={(e)=>updateForm({applyScope:e.target.value})}>
                  <option value="이번 달">이번 달 예산만 줄이기</option>
                  <option value="다음 달부터">다음 달부터 기준 예산 줄이기</option>
                </select>
              </div>
            </>
          )}

          <div className="field cfo-input-full">
            <label>메모</label>
            <input value={form.memo} onChange={(e)=>updateForm({memo:e.target.value})} placeholder="메모 입력" />
          </div>
        </div>

        <div className="cfo-verification-panel">
          <div className="row-between">
            <div>
              <strong>실행 검증</strong>
              <p>버튼을 누르면 아래 항목이 동시에 바뀝니다.</p>
            </div>
            <span className={`badge ${duplicateInfo.isDuplicate ? "badge-amber" : "badge-green"}`}>{duplicateInfo.isDuplicate ? "중복 감지" : "실행 가능"}</span>
          </div>
          <div className="cfo-verification-grid">
            {verification.rows.map((row)=> (
              <div className="cfo-verification-row" key={row.label}>
                <span>{row.label}</span>
                <b>{row.before}</b>
                <em>→</em>
                <b>{row.after}</b>
              </div>
            ))}
          </div>
          {duplicateInfo.isDuplicate && (
            <div className="alert alert-warn" style={{marginTop:12}}>
              {duplicateInfo.message}
              <label className="cfo-force-run">
                <input type="checkbox" checked={!!form.forceRun} onChange={(e)=>updateForm({forceRun:e.target.checked})} />
                그래도 이번 달에 한 번 더 반영하기
              </label>
            </div>
          )}
        </div>

        {(amountError || accountError) && (
          <div className="alert alert-danger" style={{marginTop:12}}>
            금액과 계좌를 확인해야 실행할 수 있습니다.
          </div>
        )}

        <div className="apple-cfo-modal-note">
          {isCompound ? "비상금과 ISA를 각각 입력한 금액으로 분리 반영합니다. 출금계좌에서는 두 금액의 합계가 차감되고, 거래내역은 비상금 저축·ISA 입금·ETF 매수로 나뉘어 기록됩니다." : "입력한 실제 금액으로 거래내역·ISA 계좌금액·포트폴리오·현금성 자산·예산이 동시에 반영됩니다."} 같은 달 동일 실행은 기본 차단되며, 입력 후 <b>되돌리기</b>로 바로 복구할 수 있습니다. <b>이 앱은 실제 증권사 주문·이체를 실행하지 않습니다.</b> 실제 매수·이체는 증권사 앱에서 직접 진행하세요.
        </div>

        <div className="apple-cfo-modal-actions">
          <button className="btn btn-ghost" onClick={onClose}>취소</button>
          <button
            className="apple-cfo-confirm-btn"
            disabled={amountError || accountError || (duplicateInfo.isDuplicate && !form.forceRun)}
            onClick={()=>onConfirm({ ...form, duplicateInfo, verification, amount: actualTotal, actualDepositAmount: isCompound ? n(form.isaAmount) : (form.actualDepositAmount ?? form.amount) })}
            style={{opacity:(amountError || accountError || (duplicateInfo.isDuplicate && !form.forceRun))?0.45:1}}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

function CFOUndoToast({ title, onUndo }) {
  return (
    <div className="apple-cfo-undo-toast">
      <span>입력됨: {title}</span>
      <button onClick={onUndo}>되돌리기</button>
    </div>
  );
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
function getAccountByKeyword(accounts = [], keywords = []) {
  const active = (accounts || []).filter(a => a.active !== false);
  const words = Array.isArray(keywords) ? keywords : [keywords];
  return active.find(a => words.some(k => String(a.name || "").includes(k) || String(a.type || "").includes(k)))?.name
    || active[0]?.name
    || "";
}

function validateTransactionRows(rows = [], data = {}) {
  const issues = [];
  const accounts = new Set((data.accounts || []).map(a => a.name).filter(Boolean));
  rows.forEach((r, idx) => {
    const label = r.content || r.cat2 || `#${idx + 1}`;
    if (!r.date) issues.push({ level:"error", text:`${label}: 날짜가 없습니다.` });
    if (!r.type) issues.push({ level:"error", text:`${label}: 거래유형이 없습니다.` });
    if (n(r.amount) <= 0) issues.push({ level:"error", text:`${label}: 금액은 0원보다 커야 합니다.` });
    if (r.type === "수입" && !r.inAccount) issues.push({ level:"error", text:`${label}: 입금계좌가 필요합니다.` });
    if (r.type === "지출" && !r.outAccount) issues.push({ level:"error", text:`${label}: 출금계좌가 필요합니다.` });
    if (r.type === "자산이동") {
      if (!r.inAccount || !r.outAccount) issues.push({ level:"error", text:`${label}: 입금계좌와 출금계좌가 모두 필요합니다.` });
      if (r.inAccount && r.outAccount && r.inAccount === r.outAccount) issues.push({ level:"error", text:`${label}: 입금계좌와 출금계좌가 같습니다.` });
    }
    if (r.inAccount && accounts.size && !accounts.has(r.inAccount)) issues.push({ level:"warn", text:`${label}: 입금계좌가 계좌 목록에 없습니다.` });
    if (r.outAccount && accounts.size && !accounts.has(r.outAccount)) issues.push({ level:"warn", text:`${label}: 출금계좌가 계좌 목록에 없습니다.` });
  });

  const year = new Date().getFullYear();
  const isaRows = rows.filter(r => /ISA|isa/i.test(`${r.inAccount || ""} ${r.cat1 || ""} ${r.cat2 || ""} ${r.content || ""}`));
  const isaNew = isaRows.reduce((sum, r) => sum + n(r.amount), 0);
  const isaLimit = n(data.settings?.isaAnnualLimit || 0);
  const isaUsed = getIsaUsedThisYear(data.transactions || [], year);
  if (isaLimit > 0 && isaUsed + isaNew > isaLimit) {
    issues.push({ level:"error", text:`ISA 연간 한도 초과: 기존 ${fmt(isaUsed)}원 + 신규 ${fmt(isaNew)}원 > 한도 ${fmt(isaLimit)}원` });
  } else if (isaLimit > 0 && isaNew > 0) {
    issues.push({ level:"ok", text:`ISA 한도 확인: 저장 후 잔여 ${fmt(Math.max(isaLimit - isaUsed - isaNew, 0))}원` });
  }

  if (!issues.some(i => i.level === "error" || i.level === "warn")) {
    issues.push({ level:"ok", text:"필수 입력값과 계좌 규칙이 정상입니다." });
  }
  return issues;
}

function buildSplitTransactions({ split, data, accountNamesIn = [], accountNamesOut = [] }) {
  const date = split.date || todayISO();
  const source = split.outAccount || getAccountByKeyword(data.accounts, ["급여", "은행", "카카오"]);
  const isaAccount = split.isaAccount || getAccountByKeyword(data.accounts, ["ISA"]);
  const pensionAccount = split.pensionAccount || getAccountByKeyword(data.accounts, ["연금저축", "연금"]);
  const irpAccount = split.irpAccount || getAccountByKeyword(data.accounts, ["IRP"]);
  const emergencyAccount = split.emergencyAccount || getAccountByKeyword(data.accounts, ["KOFR", "파킹", "카카오", "현금"]);
  const taxableAccount = split.taxableAccount || getAccountByKeyword(data.accounts, ["증권", "일반", "투자"]);
  const livingAccount = split.livingAccount || getAccountByKeyword(data.accounts, ["카드", "생활", "급여"]);
  const mk = (amount, inAccount, cat2, content, memo) => n(amount) > 0 ? {
    id: uid(), date, type:"자산이동", cat1:"투자", cat2, amount:n(amount),
    inAccount, outAccount:source, content, memo,
    planGroupId: split.planGroupId, createdBy:"split-quick-add-v2",
  } : null;
  return [
    mk(split.emergencyAmount, emergencyAccount, "비상금적립", "비상금 분리 적립", "분배입력: 안전자금"),
    mk(split.isaAmount, isaAccount, "ISA납입", "ISA 투자금 분리 납입", "분배입력: ISA 연간 한도 반영"),
    mk(split.pensionAmount, pensionAccount, "연금저축납입", "연금저축 납입", "분배입력: 세액공제 계좌"),
    mk(split.irpAmount, irpAccount, "IRP납입", "IRP 납입", "분배입력: 세액공제 계좌"),
    mk(split.taxableInvestAmount, taxableAccount, "일반투자", "일반 투자금 분리", "분배입력: 일반계좌"),
    mk(split.livingAmount, livingAccount, "생활비분리", "생활비 계좌 분리", "분배입력: 소비예산"),
  ].filter(Boolean);
}

// ─── 성취 피드백 시스템 ─────────────────────────────────────────────────────────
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

function QuickAddModal({ data, update, accountNamesIn, accountNamesOut, onClose, initialMode="normal", initialType="지출" }) {
  // Esc로 닫기
  useEffect(() => {
    const onKey = (e) => { if (e.key === "Escape") onClose?.(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const EMPTY = { id:"", date:todayISO(), type:"지출", cat1:"", cat2:"", amount:"", inAccount:"", outAccount:"", content:"", memo:"" };
  const DEFAULT_SPLIT = {
    date: todayISO(), totalAmount: 2000000,
    emergencyAmount: 500000, isaAmount: 1500000, pensionAmount: 0, irpAmount: 0, taxableInvestAmount: 0, livingAmount: 0,
    outAccount: getAccountByKeyword(data.accounts, ["급여", "우리", "은행"]),
    emergencyAccount: getAccountByKeyword(data.accounts, ["KOFR", "파킹", "카카오", "현금"]),
    isaAccount: getAccountByKeyword(data.accounts, ["ISA"]),
    pensionAccount: getAccountByKeyword(data.accounts, ["연금저축", "연금"]),
    irpAccount: getAccountByKeyword(data.accounts, ["IRP"]),
    taxableAccount: getAccountByKeyword(data.accounts, ["증권", "일반"]),
    livingAccount: getAccountByKeyword(data.accounts, ["카드", "생활"]),
    planGroupId: uid(),
  };

  const initialCat1 = Object.keys(data.categories?.[initialType || "지출"] || {})[0] || "";
  const initialCat2 = ((data.categories?.[initialType || "지출"] || {})[initialCat1] || [""])[0] || "";
  const [mode, setMode] = useState(initialMode || "normal");
  const [form, setForm] = useState({ ...EMPTY, type: initialType || "지출", cat1: initialCat1, cat2: initialCat2 });
  const [split, setSplit] = useState(DEFAULT_SPLIT);
  const [pendingRows, setPendingRows] = useState([]);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [showSuccess, setShowSuccess] = useState(false);

  const txTemplates = Array.isArray(data.settings?.transactionTemplates) ? data.settings.transactionTemplates : [];
  const frequent = useMemo(() => frequentTransactions(data.transactions || [], { exclude: txTemplates }), [data.transactions, txTemplates]);
  // 한 줄 입력 → 일반거래 칸 채우기 (저장은 확인 후 사용자가)
  const [oneLine, setOneLine] = useState("");
  const showToast = useToast();
  const applyOneLine = () => {
    const r = parseVoiceEntry(oneLine, { accounts: data.accounts || [], learning: data.settings?.smsLearning, now: new Date() });
    if (r.error) { showToast(r.error, "warn"); return; }
    const t = r.tx;
    setMode("normal");
    setForm({ ...EMPTY, date: t.date, type: t.type, cat1: t.cat1, cat2: t.cat2, amount: String(t.amount), inAccount: t.inAccount, outAccount: t.outAccount, content: t.content, memo: "" });
    setOneLine("");
  };
  const cat1Opts = Object.keys(data.categories[form.type] || {});
  const cat2Opts = (data.categories[form.type] || {})[form.cat1] || [];
  const activeAccounts = (data.accounts || []).filter(a => a.active !== false).map(a => a.name).filter(Boolean);
  const incomeAccounts = accountNamesIn?.length ? accountNamesIn : activeAccounts;
  const outAccounts = accountNamesOut?.length ? accountNamesOut : activeAccounts;

  const splitAllocated = n(split.emergencyAmount) + n(split.isaAmount) + n(split.pensionAmount) + n(split.irpAmount) + n(split.taxableInvestAmount) + n(split.livingAmount);
  const splitDiff = n(split.totalAmount) - splitAllocated;
  const splitRows = useMemo(() => buildSplitTransactions({ split, data, accountNamesIn:incomeAccounts, accountNamesOut:outAccounts }), [split, data, incomeAccounts, outAccounts]);
  const rowsToValidate = mode === "split" ? splitRows : [{ ...form, amount:n(form.amount), id:form.id || uid() }];
  const validationIssues = validateTransactionRows(rowsToValidate, data);
  const hasError = validationIssues.some(i => i.level === "error") || (mode === "split" && splitDiff !== 0);

  const normalizedForm = { ...form, amount: n(form.amount) };
  const canSaveNormal = (() => {
    const f = normalizedForm;
    if (!f.date || !f.type || !f.cat1 || !f.cat2 || f.amount <= 0) return false;
    if (f.type === "수입" && !f.inAccount) return false;
    if (f.type === "지출" && !f.outAccount) return false;
    if (f.type === "자산이동" && (!f.inAccount || !f.outAccount || f.inAccount === f.outAccount)) return false;
    return !validateTransactionRows([{ ...f, id:uid() }], data).some(i => i.level === "error");
  })();
  const canSaveSplit = splitRows.length > 0 && splitDiff === 0 && !hasError;

  const smartSuggestions = useMemo(() => {
    const tx = (data.transactions || []).filter(t => t.type === form.type);
    const sameCat1 = tx.filter(t => !form.cat1 || t.cat1 === form.cat1);
    const sameCat2 = sameCat1.filter(t => !form.cat2 || t.cat2 === form.cat2);
    const pickTop = (arr, key, limit=4) => {
      const map = new Map();
      arr.forEach(t => { const v = String(t[key]||"").trim(); if(v) map.set(v, (map.get(v)||0)+1); });
      return [...map.entries()].sort((a,b)=>b[1]-a[1]).slice(0,limit).map(([value])=>value);
    };
    return {
      cat1: pickTop(tx, "cat1"),
      cat2: pickTop(sameCat1.length ? sameCat1 : tx, "cat2"),
      content: pickTop(sameCat2.length ? sameCat2 : sameCat1.length ? sameCat1 : tx, "content", 5),
      amount: (() => {
        const vals = (sameCat2.length ? sameCat2 : sameCat1).map(t => n(t.amount)).filter(v=>v>0);
        if (!vals.length) return [];
        const map = new Map();
        vals.forEach(v => map.set(v, (map.get(v)||0)+1));
        return [...map.entries()].sort((a,b)=>b[1]-a[1]).slice(0,4).map(([v])=>v);
      })(),
    };
  }, [data.transactions, form.type, form.cat1, form.cat2]);

  const QUICK_AMOUNTS = form.type === "수입" ? [300000, 1000000, 3000000, 5000000] : [10000, 30000, 50000, 100000, 300000];
  const updateSplit = (key, value) => setSplit(prev => ({ ...prev, [key]: value }));

  const applyTemplate = (tpl) => {
    setMode("normal");
    setForm({ ...EMPTY, date: todayISO(), type: tpl.type||"지출", cat1: tpl.cat1||"", cat2: tpl.cat2||"", amount: tpl.amount||"", inAccount: tpl.inAccount||"", outAccount: tpl.outAccount||"", content: tpl.content||tpl.name||"", memo: tpl.memo||"" });
  };

  const openConfirm = () => {
    const rows = mode === "split" ? splitRows : [{ ...form, amount:n(form.amount), id:uid() }];
    const bad = validateTransactionRows(rows, data).some(i => i.level === "error");
    if (bad || (mode === "split" && splitDiff !== 0)) return;
    setPendingRows(rows);
    setConfirmOpen(true);
  };

  const commitRows = () => {
    if (!pendingRows.length) return;
    update(d => {
      const newList = [...(d.transactions || []), ...pendingRows.map(r => ({ ...r, id:r.id || uid() }))];
      const newCount = newList.length;
      const MILESTONES={1:"🎉 첫 거래가 기록됐어요!",10:"✨ 거래 10건 달성!",50:"🔥 거래 50건!",100:"💪 거래 100건 달성!",300:"🏆 거래 300건!"};
      const msg=MILESTONES[newCount];
      if(msg&&!localStorage.getItem(`season-tx-ms-${newCount}`)){
        setTimeout(()=>{const t=document.createElement("div");t.className="milestone-toast";t.textContent=msg;document.body.appendChild(t);setTimeout(()=>t.remove(),3500);},300);
        localStorage.setItem(`season-tx-ms-${newCount}`,"1");
      }
      return { ...d, transactions: newList };
    });
    setConfirmOpen(false);
    setPendingRows([]);
    setShowSuccess(true);
    setTimeout(() => {
      setShowSuccess(false);
      if (mode === "normal") setForm({ ...EMPTY, type: form.type });
      if (mode === "split") setSplit(prev => ({ ...prev, planGroupId: uid() }));
    }, 900);
  };

  const typeClass = form.type === "수입" ? "income" : form.type === "지출" ? "expense" : "transfer";
  const typeBtnClass = (t) => form.type !== t ? "" : t === "수입" ? "active-income" : t === "지출" ? "active-expense" : "active-transfer";
  const previewRows = confirmOpen ? pendingRows : (mode === "split" ? splitRows : (canSaveNormal ? [{ ...form, amount:n(form.amount), id:"preview" }] : []));

  return (
    <>
      <div className="qa-overlay" onClick={onClose}/>
      <div className="qa-sheet" role="dialog" aria-modal="true" aria-labelledby="qa-title" onClick={e=>e.stopPropagation()}>
        <div className="qa-handle"/>
        <div className="qa-header">
          <span className="qa-title" id="qa-title">빠른 입력</span>
          <button className="qa-close" onClick={onClose} aria-label="닫기">✕</button>
        </div>
        <div className="qa-body">
          <div className="qa-template-section">
            <div className="qa-template-title">한 줄로 입력 · 예: 점심 9천원 현대카드, 어제 택시 만오천원</div>
            <div style={{ display: "flex", gap: 6 }}>
              <input className="qa-input" aria-label="한 줄로 입력" placeholder="점심 9천원 현대카드" value={oneLine}
                onChange={e => setOneLine(e.target.value)} onKeyDown={e => { if (e.key === "Enter") applyOneLine(); }} style={{ flex: 1 }} />
              <button className="btn btn-sm btn-primary" onClick={applyOneLine}>채우기</button>
            </div>
          </div>
          {frequent.length > 0 && (
            <div className="qa-template-section">
              <div className="qa-template-title">자주 쓰는 거래 · 누르면 오늘 날짜로 채워져요</div>
              <div className="qa-template-list">
                {frequent.map(f => <button key={f.key} className="qa-template-chip" title={`최근 90일 ${f.count}번`} onClick={() => applyTemplate(f)}>{f.name} · {fmt(f.amount)}원</button>)}
              </div>
            </div>
          )}
          <div className="qa-mode-row">
            <button className={`qa-mode-btn ${mode === "normal" ? "active" : ""}`} onClick={()=>setMode("normal")}>✍️ 일반거래</button>
            <button className={`qa-mode-btn ${mode === "split" ? "active" : ""}`} onClick={()=>setMode("split")}>🧩 저축 나눠 넣기</button>
            <button className={`qa-mode-btn ${mode === "guide" ? "active" : ""}`} onClick={()=>setMode("guide")}>🛡️ 검증안내</button>
          </div>

          {mode === "guide" && (
            <div className="qa-confirm-box">
              <h4>저장 전 검증 기준</h4>
              <p>금액 0원 초과, 계좌 누락, 입출금 동일 계좌, ISA 연간 한도, 분배 합계 불일치를 저장 전에 막습니다. SMS 자동인식도 바로 저장하지 말고 가져오기 화면의 미리보기에서 확인 후 반영하는 구조로 사용하세요.</p>
              <div className="qa-validation-list">
                <div className="qa-validation-item ok">비상금·ISA·연금·생활비를 각각 별도 거래로 저장</div>
                <div className="qa-validation-item ok">저장 직전 미리보기 확인 후 반영</div>
                <div className="qa-validation-item warn">세금·투자 추천은 참고용이며 실제 판단은 별도 확인 필요</div>
              </div>
            </div>
          )}

          {mode === "split" && (
            <>
              <div className="qa-confirm-box">
                <h4>이번 달 저축/투자 분배</h4>
                <p>예: 총 200만원을 비상금 50만원, ISA 150만원으로 나누면 각각 별도 거래로 저장되고 CFO 점수·비상금·ISA 한도 계산에 따로 반영됩니다.</p>
              </div>
              <div className="qa-form-grid">
                <div className="qa-field"><label className="qa-label">날짜</label><input className="qa-input" type="date" value={split.date} onChange={e=>updateSplit("date", e.target.value)}/></div>
                <div className="qa-field"><label className="qa-label">출금계좌</label><select className="qa-select" value={split.outAccount} onChange={e=>updateSplit("outAccount", e.target.value)}><option value="">선택</option>{outAccounts.map(x=><option key={x}>{x}</option>)}</select></div>
              </div>
              <div className="qa-amount-wrap">
                <input className="qa-amount-input" type="number" inputMode="numeric" value={split.totalAmount} onChange={e=>updateSplit("totalAmount", e.target.value)} placeholder="총 분배금액" />
                <span className="qa-amount-unit">원</span>
              </div>
              <div className="qa-split-summary">
                <div className="qa-split-metric">총 금액<strong>{fmt(split.totalAmount)}원</strong></div>
                <div className="qa-split-metric">배분 합계<strong>{fmt(splitAllocated)}원</strong></div>
                <div className="qa-split-metric">차액<strong className={splitDiff === 0 ? "text-green" : "text-red"}>{fmt(splitDiff)}원</strong></div>
              </div>
              <div className="qa-split-panel">
                <div className="qa-form-grid">
                  <div className="qa-field"><label className="qa-label">비상금</label><input className="qa-input" type="number" value={split.emergencyAmount} onChange={e=>updateSplit("emergencyAmount", e.target.value)}/></div>
                  <div className="qa-field"><label className="qa-label">비상금 계좌</label><select className="qa-select" value={split.emergencyAccount} onChange={e=>updateSplit("emergencyAccount", e.target.value)}><option value="">선택</option>{incomeAccounts.map(x=><option key={x}>{x}</option>)}</select></div>
                  <div className="qa-field"><label className="qa-label">ISA</label><input className="qa-input" type="number" value={split.isaAmount} onChange={e=>updateSplit("isaAmount", e.target.value)}/></div>
                  <div className="qa-field"><label className="qa-label">ISA 계좌</label><select className="qa-select" value={split.isaAccount} onChange={e=>updateSplit("isaAccount", e.target.value)}><option value="">선택</option>{incomeAccounts.map(x=><option key={x}>{x}</option>)}</select></div>
                  <div className="qa-field"><label className="qa-label">연금저축</label><input className="qa-input" type="number" value={split.pensionAmount} onChange={e=>updateSplit("pensionAmount", e.target.value)}/></div>
                  <div className="qa-field"><label className="qa-label">연금저축 계좌</label><select className="qa-select" value={split.pensionAccount} onChange={e=>updateSplit("pensionAccount", e.target.value)}><option value="">선택</option>{incomeAccounts.map(x=><option key={x}>{x}</option>)}</select></div>
                  <div className="qa-field"><label className="qa-label">IRP</label><input className="qa-input" type="number" value={split.irpAmount} onChange={e=>updateSplit("irpAmount", e.target.value)}/></div>
                  <div className="qa-field"><label className="qa-label">IRP 계좌</label><select className="qa-select" value={split.irpAccount} onChange={e=>updateSplit("irpAccount", e.target.value)}><option value="">선택</option>{incomeAccounts.map(x=><option key={x}>{x}</option>)}</select></div>
                  <div className="qa-field"><label className="qa-label">일반투자</label><input className="qa-input" type="number" value={split.taxableInvestAmount} onChange={e=>updateSplit("taxableInvestAmount", e.target.value)}/></div>
                  <div className="qa-field"><label className="qa-label">일반투자 계좌</label><select className="qa-select" value={split.taxableAccount} onChange={e=>updateSplit("taxableAccount", e.target.value)}><option value="">선택</option>{incomeAccounts.map(x=><option key={x}>{x}</option>)}</select></div>
                  <div className="qa-field"><label className="qa-label">생활비</label><input className="qa-input" type="number" value={split.livingAmount} onChange={e=>updateSplit("livingAmount", e.target.value)}/></div>
                  <div className="qa-field"><label className="qa-label">생활비 계좌</label><select className="qa-select" value={split.livingAccount} onChange={e=>updateSplit("livingAccount", e.target.value)}><option value="">선택</option>{incomeAccounts.map(x=><option key={x}>{x}</option>)}</select></div>
                </div>
              </div>
            </>
          )}

          {mode === "normal" && (
            <>
              {txTemplates.length > 0 && <div className="qa-template-section"><div className="qa-template-title">템플릿</div><div className="qa-template-list">{txTemplates.map(t => <button key={t.id} className="qa-template-chip" onClick={() => applyTemplate(t)}>{t.name}</button>)}</div></div>}
              <div className="qa-type-row">{["지출","수입","자산이동"].map(t => <button key={t} className={`qa-type-btn ${typeBtnClass(t)}`} onClick={() => setForm({...form, type:t, cat1:"", cat2:""})}>{t === "지출" ? "💳 지출" : t === "수입" ? "💰 수입" : "🔄 이동"}</button>)}</div>
              <div className="qa-amount-wrap">
                <input
                  className="qa-amount-input"
                  type="text"
                  inputMode="numeric"
                  placeholder="예: 35000 또는 3만5천"
                  value={form.amount}
                  onChange={e => {
                    const raw = e.target.value;
                    // 한국어 단위 파싱: 3만5천 → 35000, 1.5억 → 150000000
                    const parsed = raw
                      .replace(/억/g, "00000000")
                      .replace(/천만/g, "0000000")
                      .replace(/만/g, "0000")
                      .replace(/천/g, "000")
                      .replace(/백/g, "00")
                      .replace(/,/g, "")
                      .replace(/[^0-9.]/g, "");
                    const num = parsed ? Number(parsed) : "";
                    setForm({...form, amount: isFinite(num) && num > 0 ? num : raw});
                  }}
                  autoFocus
                />
                <span className="qa-amount-unit">원</span>
              </div>
              {form.amount > 0 && (
                <div className="qa-amount-preview">{fmt(n(form.amount))}원</div>
              )}
              <div className="qa-quick-amounts">{(smartSuggestions.amount.length > 0 ? smartSuggestions.amount : QUICK_AMOUNTS).map(v => <button key={v} className="qa-quick-amount" onClick={() => setForm({...form, amount:v})}>{fmt(v)}</button>)}</div>
              {/* 최근 카테고리 빠른 선택 */}
              {smartSuggestions.cat1.length > 0 && !form.cat1 && (
                <div className="qa-recent-cats">
                  <span className="qa-recent-label">최근 카테고리</span>
                  {smartSuggestions.cat1.map(v => (
                    <button key={v} className="qa-recent-chip" onClick={() => setForm({...form, cat1:v, cat2:""})}>
                      {v}
                    </button>
                  ))}
                </div>
              )}
              <div className="qa-form-grid"><div className="qa-field"><label className="qa-label">날짜</label><input className="qa-input" type="date" value={form.date} onChange={e=>setForm({...form,date:e.target.value})}/></div><div className="qa-field"><label className="qa-label">내용</label><input className="qa-input" value={form.content} onChange={e=>setForm({...form,content:e.target.value})} placeholder="무엇에 썼나요?"/>{smartSuggestions.content.length > 0 && <div className="qa-suggestion-row">{smartSuggestions.content.map(v => <button key={v} className="qa-suggestion-chip" onClick={() => setForm({...form,content:v})}>{v}</button>)}</div>}</div></div>
              <div className="qa-form-grid"><div className="qa-field"><label className="qa-label">대분류</label><select className="qa-select" value={form.cat1} onChange={e=>setForm({...form,cat1:e.target.value,cat2:""})}><option value="">선택</option>{cat1Opts.map(x=><option key={x}>{x}</option>)}</select>{smartSuggestions.cat1.length > 0 && <div className="qa-suggestion-row">{smartSuggestions.cat1.map(v => <button key={v} className="qa-suggestion-chip" onClick={()=>setForm({...form,cat1:v,cat2:""})}>{v}</button>)}</div>}</div><div className="qa-field"><label className="qa-label">소분류</label><select className="qa-select" value={form.cat2} onChange={e=>setForm({...form,cat2:e.target.value})} disabled={!form.cat1}><option value="">선택</option>{cat2Opts.map(x=><option key={x}>{x}</option>)}</select>{smartSuggestions.cat2.length > 0 && <div className="qa-suggestion-row">{smartSuggestions.cat2.map(v => <button key={v} className="qa-suggestion-chip" onClick={()=>setForm({...form,cat2:v})}>{v}</button>)}</div>}</div></div>
              <div className="qa-form-grid">{(form.type === "수입" || form.type === "자산이동") && <div className="qa-field"><label className="qa-label">입금계좌</label><select className="qa-select" value={form.inAccount} onChange={e=>setForm({...form,inAccount:e.target.value})}><option value="">선택</option>{incomeAccounts.map(x=><option key={x}>{x}</option>)}</select></div>}{(form.type === "지출" || form.type === "자산이동") && <div className="qa-field"><label className="qa-label">출금계좌</label><select className="qa-select" value={form.outAccount} onChange={e=>setForm({...form,outAccount:e.target.value})}><option value="">선택</option>{outAccounts.map(x=><option key={x}>{x}</option>)}</select></div>}</div>
            </>
          )}

          {mode !== "guide" && (
            <>
              <div className="qa-validation-list">
                {mode === "split" && splitDiff !== 0 && <div className="qa-validation-item error">총 금액과 배분 합계가 맞지 않습니다. 차액 {fmt(splitDiff)}원</div>}
                {validationIssues.map((v, i) => <div key={i} className={`qa-validation-item ${v.level}`}>{v.text}</div>)}
              </div>
              {previewRows.length > 0 && <div className="qa-preview-list">{previewRows.map((r, i)=><div key={i} className="qa-preview-row"><div><strong>{r.content || r.cat2}</strong><br/><span>{r.date} · {r.type} · {r.cat1}/{r.cat2} · {r.outAccount || "-"} → {r.inAccount || "-"}</span></div><strong>{fmt(r.amount)}원</strong></div>)}</div>}
              <button className={`qa-save-btn ${mode === "normal" ? typeClass : "transfer"}`} onClick={openConfirm} disabled={mode === "split" ? !canSaveSplit : !canSaveNormal}>{mode === "split" ? "🧩 분배 내역 확인 후 저장" : "저장 전 확인"}</button>
            </>
          )}
        </div>
      </div>

      {confirmOpen && (
        <>
          <div className="qa-overlay" onClick={()=>setConfirmOpen(false)} />
          <div className="qa-sheet" onClick={e=>e.stopPropagation()} style={{zIndex:260}}>
            <div className="qa-handle"/>
            <div className="qa-header"><span className="qa-title">저장 전 최종 확인</span><button className="qa-close" onClick={()=>setConfirmOpen(false)}>✕</button></div>
            <div className="qa-body">
              <div className="qa-confirm-box"><h4>아래 {pendingRows.length}건을 거래내역에 반영합니다.</h4><p>저장 후 대시보드, CFO 점수, 비상금, ISA 한도 계산이 함께 갱신됩니다.</p></div>
              <div className="qa-preview-list">{pendingRows.map((r, i)=><div key={i} className="qa-preview-row"><div><strong>{r.content || r.cat2}</strong><br/><span>{r.date} · {r.type} · {r.cat1}/{r.cat2} · {r.outAccount || "-"} → {r.inAccount || "-"}</span></div><strong>{fmt(r.amount)}원</strong></div>)}</div>
              <button className="qa-save-btn transfer" onClick={commitRows}>확인하고 저장</button>
              <button className="btn btn-ghost" style={{width:"100%",marginTop:8}} onClick={()=>setConfirmOpen(false)}>다시 수정</button>
            </div>
          </div>
        </>
      )}

      {showSuccess && <div className="qa-success-toast">✓ 저장되었어요!</div>}
    </>
  );
}

export { polarToCartesian, arcPath, polylinePath, areaPath, MonthlyTrendChart, AssetDonutChart, AnimatedScoreBar, buildDashboardNLP, DashboardAdvicePanel, normalizeReturnRate, buildCFOScoreSimulation, modelSafeScore, buildCFODecisionModel, getEmergencyFundFromCFOData, getYearlyIsaContributionFromCFOData, buildNextCFOFlowAction, CFOFlowStrip, buildCFOActionPreview, CountUpNumber, CFODecisionDashboard, CFOExecutionHistoryPanel, detectCFOActionKind, defaultCFOActionForm, getCFOActionRuleKey, getCFOExecutionKey, getCFOExecutionDuplicateInfo, getAccountAssetCurrent, getPortfolioMarketValue, buildCFOExecutionVerification, CFOActionInputModal, CFOUndoToast, findAssetIndexByAccountName, ensureAssetRow, addToAssetCurrent, buildCFOInvestmentAllocation, applyPortfolioBuy, applyCFOActionToData, undoPortfolioBuy, rollbackCFOActionFromData, DashboardTab, getAccountByKeyword, validateTransactionRows, buildSplitTransactions, QuickAddModal };
