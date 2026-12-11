// 대시보드 차트 (월별 추이·자산 도넛·점수 막대) — DashboardTab.jsx에서 분리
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

export { AnimatedScoreBar, AssetDonutChart, MonthlyTrendChart, arcPath, areaPath, polarToCartesian, polylinePath };
