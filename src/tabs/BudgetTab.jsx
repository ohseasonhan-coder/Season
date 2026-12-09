// BudgetTab — seasonCore.jsx에서 분리 (탭 화면과 이 탭에서만 쓰는 도우미)
import React, { useState, useMemo } from "react";
import {
  Field,
  NaturalInsightCard,
  clamp,
  fmt,
  fmtPct,
  n,
  uid,
  useToast,
} from "../seasonCore.jsx";

// ─── 가계부(예산) 자연어 요약 ────────────────────────────────────────────────
function buildBudgetNLP(budgetAnalysis) {
  if (!budgetAnalysis || budgetAnalysis.length === 0) {
    return { tone: "info", icon: "📋", title: "이번 달 예산", message: "예산을 먼저 설정하면 소비 패턴을 한눈에 볼 수 있어요.", actions: [] };
  }
  const over = budgetAnalysis.filter(b => b.status === "초과");
  const warn = budgetAnalysis.filter(b => b.status === "주의");
  const ok = budgetAnalysis.filter(b => b.status === "정상");
  const totalBudget = budgetAnalysis.reduce((s, b) => s + n(b.budget), 0);
  const totalSpent = budgetAnalysis.reduce((s, b) => s + n(b.spent), 0);
  const totalRate = totalBudget > 0 ? totalSpent / totalBudget * 100 : 0;

  let tone, icon, message;
  const actions = [];

  if (over.length === 0 && warn.length === 0) {
    tone = "green"; icon = "✅";
    message = `모든 카테고리가 예산 내에서 잘 관리되고 있어요. 전체 예산 대비 ${fmtPct(totalRate)} 사용했습니다. 이 페이스를 유지하면 이번 달 마무리도 좋을 것 같아요.`;
  } else if (over.length === 0 && warn.length > 0) {
    tone = "amber"; icon = "👀";
    const warnNames = warn.map(b => b.cat1).join(", ");
    message = `전체적으로 괜찮지만 ${warnNames}${warn.length > 1 ? " 등" : ""}이 예산의 80%를 넘었어요. 이번 달 남은 기간 조금만 신경 쓰면 초과 없이 마무리할 수 있어요.`;
    actions.push({ label: `${warn[0].cat1} 지출 점검`, tag: "지출" });
  } else if (over.length <= 2) {
    tone = "amber"; icon = "💸";
    const overNames = over.map(b => b.cat1).join(", ");
    const overAmounts = over.reduce((s, b) => s + Math.max(b.spent - b.budget, 0), 0);
    message = `${overNames}에서 예산을 ${fmt(overAmounts)}원 초과했어요. 다음 달 같은 카테고리 예산을 현실에 맞게 조정하거나, 지출 패턴을 살펴보는 게 도움이 될 거예요.`;
    actions.push({ label: "예산 재조정 검토", tag: "예산" });
  } else {
    tone = "red"; icon = "⚠️";
    message = `이번 달 ${over.length}개 카테고리가 예산을 초과했어요. 전체 지출이 예산의 ${fmtPct(totalRate)}까지 올라왔어요. 지출 패턴 전체를 한번 점검해볼 시점이에요.`;
    actions.push({ label: "지출 전체 검토", tag: "지출" });
    actions.push({ label: "예산 현실화", tag: "예산" });
  }

  return { tone, icon, title: "이번 달 예산 건강도", message, actions };
}

// ─── Budget Tab ───────────────────────────────────────────────────────────────
function BudgetTab({ data, update, budgetAnalysis }) {
  const showToast = useToast();

  const empty={id:"",cat1:"식비",budget:"",targetWeight:""};
  const [form,setForm]=useState(empty);
  const saveBudget=()=>{
    if(!form.cat1||n(form.budget)<=0) return showToast('카테고리와 예산을 입력하세요.', 'warn');
    update(d=>{
      const row={...form,budget:n(form.budget),targetWeight:n(form.targetWeight),id:form.id||uid()};
      const budgets=form.id?d.budgets.map(b=>b.id===form.id?row:b):[...d.budgets,row];
      return {...d,budgets};
    });
    setForm(empty);
  };

  // 자연어 요약
  const budgetNLP = useMemo(() => buildBudgetNLP(budgetAnalysis), [budgetAnalysis]);

  return (
    <div className="stack">
      {/* ── 자연어 요약 카드 ── */}
      <NaturalInsightCard icon={budgetNLP.icon} title={budgetNLP.title} message={budgetNLP.message} tone={budgetNLP.tone} actions={budgetNLP.actions}/>
      <div className="card">
        <h3>예산 설정</h3>
        <div className="form-grid-3">
          <Field label="카테고리"><input value={form.cat1} onChange={e=>setForm({...form,cat1:e.target.value})}/></Field>
          <Field label="예산 (원)"><input value={form.budget} onChange={e=>setForm({...form,budget:e.target.value})}/></Field>
          <Field label="목표 비중 (0~1)"><input value={form.targetWeight} onChange={e=>setForm({...form,targetWeight:e.target.value})} placeholder="예: 0.15"/></Field>
        </div>
        <div className="form-actions">
          <button className="btn btn-primary" onClick={saveBudget}>저장</button>
          <button className="btn btn-ghost" onClick={()=>setForm(empty)}>초기화</button>
        </div>
      </div>

      <div className="g2">
        {budgetAnalysis.map(b=>(
          <div key={b.cat1} className="card-sm">
            <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:10}}>
              <div>
                <div style={{fontSize:14,fontWeight:700,color:"var(--text)"}}>{b.cat1}</div>
                <div style={{fontSize:11,color:"var(--text3)",marginTop:2}}>목표비중 {fmtPct((b.targetWeight||0)*100)}</div>
              </div>
              <span className={`badge ${b.status==="초과"?"badge-red":b.status==="주의"?"badge-amber":"badge-green"}`}>{b.status}</span>
            </div>
            <div style={{display:"flex",justifyContent:"space-between",fontSize:12,color:"var(--text3)",marginBottom:6}}>
              <span>지출 {fmt(b.spent)}원</span><span>예산 {fmt(b.budget)}원</span>
            </div>
            <div className="progress">
              <div className={`progress-fill ${b.status==="초과"?"pf-red":b.status==="주의"?"pf-amber":"pf-accent"}`} style={{width:`${clamp(b.rate,0,100)}%`}}/>
            </div>
            <div style={{display:"flex",justifyContent:"space-between",marginTop:8}}>
              <span style={{fontSize:11,color:"var(--text3)"}}>권장 {fmt(b.recommendedBudget)}원</span>
              <button className="btn btn-sm btn-ghost" onClick={()=>setForm({...b})}>수정</button>
            </div>
          </div>
        ))}
      </div>

      <div className="card">
        <h3>예산 목록</h3>
        <div className="table-wrap">
          <table>
            <thead><tr><th>카테고리</th><th className="td-right">예산</th><th className="td-right">지출</th><th className="td-right">잔여</th><th className="td-right">소진율</th><th>상태</th><th>작업</th></tr></thead>
            <tbody>
              {budgetAnalysis.map(b=>(
                <tr key={b.cat1}>
                  <td className="td-name">{b.cat1}</td>
                  <td className="td-right td-mono">{fmt(b.budget)}</td>
                  <td className="td-right td-mono">{fmt(b.spent)}</td>
                  <td className={`td-right td-mono ${b.budget-b.spent>=0?"text-green":"text-red"}`}>{fmt(b.budget-b.spent)}</td>
                  <td className="td-right td-mono">{fmtPct(b.rate)}</td>
                  <td><span className={`badge ${b.status==="초과"?"badge-red":b.status==="주의"?"badge-amber":"badge-green"}`}>{b.status}</span></td>
                  <td><div className="row"><button className="btn btn-sm btn-ghost" onClick={()=>setForm({...b})}>수정</button><button className="btn btn-sm btn-danger" onClick={()=>update(d=>({...d,budgets:d.budgets.filter(x=>x.id!==b.id)}))}>삭제</button></div></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

export { buildBudgetNLP, BudgetTab };
