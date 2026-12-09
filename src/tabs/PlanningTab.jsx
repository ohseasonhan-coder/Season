// PlanningTab — seasonCore.jsx에서 분리 (탭 화면과 이 탭에서만 쓰는 도우미)
import React, { useState, useMemo } from "react";
import {
  Field,
  NaturalInsightCard,
  buildIntegratedCoach,
  clamp,
  fmt,
  fmtPct,
  n,
  uid,
  useToast,
} from "../seasonCore.jsx";

// ─── 목표·계획 자연어 요약 ──────────────────────────────────────────────────
function buildPlanningNLP(eventAnalysis, dashboard) {
  if (!eventAnalysis || eventAnalysis.length === 0) {
    return { tone: "info", icon: "🎯", title: "목표 현황", message: "라이프 이벤트를 등록하면 월 필요 적립액을 알려드릴게요.", actions: [] };
  }

  const totalNeeded = eventAnalysis.reduce((s, e) => s + n(e.amountNeeded), 0);
  const totalPrepared = eventAnalysis.reduce((s, e) => s + n(e.currentPrepared), 0);
  const totalRate = totalNeeded > 0 ? totalPrepared / totalNeeded * 100 : 0;
  const totalMonthlyNeed = eventAnalysis.reduce((s, e) => s + n(e.monthlyNeed), 0);
  const urgent = eventAnalysis.filter(e => n(e.yearsFromNow) <= 1 && n(e.shortage) > 0);
  const onTrack = eventAnalysis.filter(e => n(e.progress) >= 80);
  const net = n(dashboard?.net || 0);

  let tone, icon, message;
  const actions = [];

  if (totalRate >= 80) {
    tone = "green"; icon = "🎯";
    message = `등록된 ${eventAnalysis.length}개 목표의 평균 준비율이 ${fmtPct(totalRate)}예요. 대부분의 목표가 잘 진행 중이에요.`;
  } else if (urgent.length > 0) {
    tone = "red"; icon = "⏰";
    const urgentNames = urgent.map(e => e.name).join(", ");
    message = `${urgentNames}은 1년 이내 목표인데 아직 준비가 부족해요. 월 ${fmt(urgent.reduce((s, e) => s + n(e.monthlyNeed), 0))}원을 우선 배정해보세요.`;
    actions.push({ label: "긴급 목표 우선 적립", tag: "목표" });
  } else if (totalMonthlyNeed > net && net > 0) {
    tone = "amber"; icon = "⚖️";
    message = `목표 달성을 위해 월 ${fmt(totalMonthlyNeed)}원이 필요한데, 현재 월 여유 현금(${fmt(net)}원)보다 많아요. 우선순위를 정해서 중요한 목표부터 집중해보세요.`;
    actions.push({ label: "목표 우선순위 재정렬", tag: "목표" });
  } else {
    tone = "accent"; icon = "🌱";
    message = `전체 준비율 ${fmtPct(totalRate)}, 월 필요 적립액은 ${fmt(totalMonthlyNeed)}원이에요.`;
    if (onTrack.length > 0) message += ` ${onTrack[0].name} 등 ${onTrack.length}개 목표는 순조로워요.`;
    actions.push({ label: "목표별 월 적립 확인", tag: "목표" });
  }

  return { tone, icon, title: "목표 달성 진단", message, actions };
}

// ─── Planning Tab ─────────────────────────────────────────────────────────────
function PlanningTab({ data, update, eventAnalysis, dashboard }) {
  const showToast = useToast();

  const empty={id:"",name:"",yearsFromNow:1,amountNeeded:"",currentPrepared:"",priority:"높음"};
  const [form,setForm]=useState(empty);
  const saveEvent=()=>{
    if(!form.name||n(form.amountNeeded)<=0) return showToast('이름과 필요금액을 입력하세요.', 'warn');
    update(d=>{
      const row={...form,yearsFromNow:n(form.yearsFromNow),amountNeeded:n(form.amountNeeded),currentPrepared:n(form.currentPrepared),id:form.id||uid()};
      const events=form.id?d.events.map(e=>e.id===form.id?row:e):[...d.events,row];
      return {...d,events};
    });
    setForm(empty);
  };

  // 자연어 요약
  const planNLP = useMemo(() => buildPlanningNLP(eventAnalysis, dashboard), [eventAnalysis, dashboard]);
  const planningCoach = useMemo(() => buildIntegratedCoach({ area:"목표·이벤트", data, dashboard, eventAnalysis }), [data, dashboard, eventAnalysis]);

  return (
    <div className="stack">
      {/* ── 자연어 요약 카드 ── */}
      <NaturalInsightCard icon={planNLP.icon} title={planNLP.title} message={planNLP.message} tone={planNLP.tone} actions={planNLP.actions}/>
      <div className="card">
        <h3>라이프 이벤트 입력</h3>
        <div className="form-grid">
          <Field label="이름"><input value={form.name} onChange={e=>setForm({...form,name:e.target.value})} placeholder="예: 자동차 구매"/></Field>
          <Field label="몇 년 후"><input type="number" value={form.yearsFromNow} onChange={e=>setForm({...form,yearsFromNow:e.target.value})}/></Field>
          <Field label="필요 금액"><input value={form.amountNeeded} onChange={e=>setForm({...form,amountNeeded:e.target.value})}/></Field>
          <Field label="현재 준비금"><input value={form.currentPrepared} onChange={e=>setForm({...form,currentPrepared:e.target.value})}/></Field>
          <Field label="우선순위">
            <select value={form.priority} onChange={e=>setForm({...form,priority:e.target.value})}>
              <option>높음</option><option>중간</option><option>낮음</option>
            </select>
          </Field>
        </div>
        <div className="form-actions">
          <button className="btn btn-primary" onClick={saveEvent}>저장</button>
          <button className="btn btn-ghost" onClick={()=>setForm(empty)}>초기화</button>
        </div>
      </div>

      <div className="g2">
        {eventAnalysis.map(e=>(
          <div key={e.id} className="card-sm">
            <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:10}}>
              <div>
                <div style={{fontSize:14,fontWeight:700,color:"var(--text)"}}>{e.name}</div>
                <div style={{fontSize:11,color:"var(--text3)",marginTop:2}}>{e.yearsFromNow}년 후 · {e.age}세</div>
              </div>
              <span className={`badge ${e.priority==="높음"?"badge-red":e.priority==="중간"?"badge-amber":"badge-muted"}`}>{e.priority}</span>
            </div>
            <div className="progress" style={{marginBottom:8}}>
              <div className="progress-fill pf-accent" style={{width:`${clamp(e.progress,0,100)}%`}}/>
            </div>
            <div style={{fontSize:12,color:"var(--text3)",display:"flex",justifyContent:"space-between"}}>
              <span>준비 {fmt(e.currentPrepared)}원</span><span>목표 {fmt(e.amountNeeded)}원</span>
            </div>
            {e.shortage>0&&<div style={{fontSize:11,color:"var(--text3)",marginTop:6}}>월 {fmt(e.monthlyNeed)}원 추가 필요</div>}
            <div style={{marginTop:8,display:"flex",gap:6}}>
              <button className="btn btn-sm btn-ghost" onClick={()=>setForm({...e})}>수정</button>
              <button className="btn btn-sm btn-danger" onClick={()=>update(d=>({...d,events:d.events.filter(x=>x.id!==e.id)}))}>삭제</button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export { buildPlanningNLP, PlanningTab };
