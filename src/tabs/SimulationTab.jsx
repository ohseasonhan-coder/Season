// SimulationTab — seasonCore.jsx에서 분리 (탭 화면과 이 탭에서만 쓰는 도우미)
import React, { useState, useMemo } from "react";
import { calcRetirementWithdrawal } from "../finance.js";
import {
  AICoachPanel,
  DisclaimerBanner,
  KpiCard,
  NaturalInsightCard,
  buildIntegratedCoach,
  fmt,
  fmtPct,
  getInvestmentTargets,
  n,
  uid,
} from "../seasonCore.jsx";

// ─── 은퇴 시뮬레이션 자연어 요약 생성 ───────────────────────────────────────
function buildSimulationNLP({ advanced, base, w, targetRate, scenario }) {
  const retireAge = advanced.retireAge;
  const compareAge = advanced.compareAge;
  const survivalOk = w.success;
  const firstZero = w.firstZeroAge;
  const scenLabel = scenario === "stress" ? "보수적" : scenario === "optimistic" ? "낙관적" : "기본";

  let tone = "green";
  let icon = "😊";
  let message = "";
  const actions = [];

  if (targetRate >= 100 && survivalOk) {
    tone = "green"; icon = "🎉";
    message = `${scenLabel} 시나리오에서 ${retireAge}세 은퇴 목표를 ${fmtPct(targetRate)} 달성할 것으로 예상돼요. 은퇴 후 ${advanced.lifeAge}세까지 자산을 유지할 수 있을 것으로 보입니다.`;
  } else if (targetRate >= 100 && !survivalOk) {
    tone = "amber"; icon = "⚠️";
    message = `${retireAge}세 목표금액은 달성 가능하지만, ${firstZero}세 전후에 자산이 고갈될 수 있어요. 은퇴 후 생활비를 줄이거나 추가 연금 설정을 검토해보세요.`;
    actions.push({ label: "추가 연금 설정 검토", tag: "은퇴" });
  } else if (targetRate >= 70 && survivalOk) {
    tone = "accent"; icon = "🙂";
    message = `목표의 ${fmtPct(targetRate)}까지 도달할 전망이에요. 조금 더 저축하거나 은퇴 시기를 1~2년 늦추면 목표를 완전히 달성할 수 있어요.`;
    actions.push({ label: `${compareAge}세 은퇴 시 ${fmt(advanced.compareAcc.last.total - base.total)}원 추가`, tag: "비교" });
  } else if (!survivalOk) {
    tone = "red"; icon = "⚡";
    message = `현재 가정에서 ${firstZero}세 전후에 은퇴 자산이 고갈될 위험이 있어요. 월 투자금을 늘리거나, 은퇴 후 생활비를 줄이거나, 은퇴 시기를 조정해보세요.`;
    actions.push({ label: "월 투자금 증액 검토", tag: "투자" });
    actions.push({ label: "은퇴 후 생활비 재설정", tag: "설정" });
  } else {
    tone = "amber"; icon = "📊";
    message = `${scenLabel} 시나리오 기준 목표 달성률은 ${fmtPct(targetRate)}예요. 월 투자금 증액이나 기대수익률 조정으로 더 가까워질 수 있어요.`;
    actions.push({ label: "목표비중 설정 확인", tag: "설정" });
  }

  // 낙관 vs 보수 힌트
  if (scenario === "base") {
    message += ` (보수적 시나리오도 함께 확인해보세요.)`;
  }

  return { tone, icon, title: `은퇴 시뮬레이션 — ${scenLabel} 시나리오`, message, actions };
}

// ─── Simulation Tab ───────────────────────────────────────────────────────────
function SimulationTab({ data, futureSim }) {
  const [scenario,setScenario]=useState("base");
  const s=data.settings;

  const advanced=useMemo(()=>{
    const currentAge=n(s.currentAge), retireAge=n(s.retireAge), compareAge=n(s.compareRetireAge||60), lifeAge=n(s.lifeExpectancy||100);
    const inflation=n(s.annualInflation||0.025);
    const postReturnBase=n(s.postRetirementReturn||0.07);
    const monthlyExpenseBase=n(s.retirementMonthlyExpense||5000000);
    const additionalPensionEnabled=!!s.additionalPensionEnabled;
    const pension0=additionalPensionEnabled?n(s.additionalPensionMonthly||0):0;
    const pensionAnnualInc=additionalPensionEnabled?n(s.additionalPensionAnnualIncrease||0):0;
    const travelBucket=n(s.retirementTravelBucket||0);
    const travelYears=Math.max(n(s.retirementTravelYears||5),1);
    const target=n(s.retirementTargetAmount||0);

    const rawTargets=getInvestmentTargets(s).filter(t=>n(t.targetWeight)>0);
    const fallbackTargets=[
      {id:"target-nasdaq",name:"나스닥",expectedReturn:n(s.annualReturnNasdaq||0.12),targetWeight:n(s.targetNasdaqWeight)+n(s.targetNasdaqHWeight)},
      {id:"target-dividend",name:"배당",expectedReturn:n(s.annualReturnDividend||0.08),targetWeight:n(s.targetDividendWeight)}
    ].filter(t=>n(t.targetWeight)>0);
    const targetRows=(rawTargets.length?rawTargets:fallbackTargets).map(t=>({
      id:t.id||t.name||uid(),
      name:t.name||"전략",
      expectedReturn:n(t.expectedReturn),
      targetWeight:n(t.targetWeight)
    }));
    const totalWeight=targetRows.reduce((sum,t)=>sum+n(t.targetWeight),0)||1;
    const normalizedTargets=targetRows.map(t=>({...t,normalizedWeight:n(t.targetWeight)/totalWeight}));
    const weightedReturn=normalizedTargets.reduce((sum,t)=>sum+n(t.expectedReturn)*n(t.normalizedWeight),0);

    const scenarioReturnAdjust=scenario==="stress"?-0.03:scenario==="optimistic"?0.02:0;
    const scenarioExpenseMultiplier=scenario==="stress"?1.15:scenario==="optimistic"?0.95:1;
    const postReturn=Math.max(postReturnBase+scenarioReturnAdjust,0);
    const monthlyExpense0=monthlyExpenseBase*scenarioExpenseMultiplier;
    const scenarioLabel=scenario==="stress"?"보수":scenario==="optimistic"?"낙관":"기본";

    const buildAccumulation=(targetRetireAge)=>{
      const years=Math.max(targetRetireAge-currentAge,0);
      const buckets={};
      normalizedTargets.forEach(t=>{buckets[t.name]=0;});
      let isaBalance=0,isaPrincipalInCycle=0,realizedIsaTaxSavedAcc=0,pensionCreditAcc=0,total=0;
      const isaAnnualLimit=Math.max(n(s.isaAnnualLimit),0),isaCycleYears=Math.max(n(s.isaCycleYears),1);
      const isaTaxFreeLimit=Math.max(n(s.isaTaxFreeLimit),0),isaTaxRate=Math.max(n(s.isaTaxRate),0);
      const normalTaxRate=Math.max(n(s.taxableDividendTaxRate),0);
      const pensionTaxCreditRate=Math.max(n(s.pensionTaxCreditRate),0);
      const annualPensionContribution=Math.max(n(s.annualPensionContribution),0);
      const pensionAnnualTaxCreditLimit=Math.max(n(s.pensionAnnualTaxCreditLimit),0);
      const rows=[];
      for(let year=1;year<=years;year++){
        let monthlyInvest=n(s.monthlyInvestStage3);
        if(year<=n(s.stage1Years))monthlyInvest=n(s.monthlyInvestStage1);
        else if(year<=n(s.stage2Years))monthlyInvest=n(s.monthlyInvestStage2);
        const annualInvest=monthlyInvest*12;
        normalizedTargets.forEach(t=>{
          const r=Math.max(n(t.expectedReturn)+scenarioReturnAdjust, -0.95);
          buckets[t.name]=(n(buckets[t.name])+annualInvest*n(t.normalizedWeight))*(1+r);
        });
        total=Object.values(buckets).reduce((sum,v)=>sum+n(v),0);
        const annualIsaContribution=Math.min(annualInvest,isaAnnualLimit);
        const yearInCycle=((year-1)%isaCycleYears)+1;
        if(yearInCycle===1){isaBalance=0;isaPrincipalInCycle=0;}
        isaPrincipalInCycle+=annualIsaContribution;
        isaBalance=(isaBalance+annualIsaContribution)*(1+Math.max(weightedReturn+scenarioReturnAdjust,-0.95));
        const isaProfitInCycle=Math.max(isaBalance-isaPrincipalInCycle,0);
        const normalTaxIfTaxable=isaProfitInCycle*normalTaxRate;
        const isaTax=isaProfitInCycle<=isaTaxFreeLimit?0:(isaProfitInCycle-isaTaxFreeLimit)*isaTaxRate;
        const currentCycleTaxSaved=Math.max(normalTaxIfTaxable-isaTax,0);
        if(yearInCycle===isaCycleYears) realizedIsaTaxSavedAcc+=currentCycleTaxSaved;
        pensionCreditAcc+=Math.min(annualPensionContribution,pensionAnnualTaxCreditLimit)*pensionTaxCreditRate;
        rows.push({
          year,
          yearLabel:`${new Date().getFullYear()+year-1}`,
          age:currentAge+year,
          monthlyInvest,
          annualInvest,
          total,
          buckets:{...buckets},
          bucketValues:normalizedTargets.map(t=>({name:t.name,value:n(buckets[t.name]),weight:n(t.normalizedWeight),returnRate:n(t.expectedReturn)+scenarioReturnAdjust})),
          isaBalance,
          isaTaxSaved:realizedIsaTaxSavedAcc+(yearInCycle===isaCycleYears?0:currentCycleTaxSaved),
          pensionCreditAcc
        });
      }
      return {
        rows,
        last:rows[rows.length-1]||{
          age:targetRetireAge,total:0,buckets:{},bucketValues:normalizedTargets.map(t=>({name:t.name,value:0,weight:n(t.normalizedWeight),returnRate:n(t.expectedReturn)+scenarioReturnAdjust})),
          isaTaxSaved:0,pensionCreditAcc:0
        }
      };
    };

    const buildWithdrawal=(retireAge, startAsset)=>calcRetirementWithdrawal({
      retireAge, lifeAge, startAsset, monthlyExpense:monthlyExpense0, inflation, postReturn,
      pensionMonthly:pension0, pensionAnnualIncrease:pensionAnnualInc, travelBucket, travelYears,
    });

    const baseAcc=buildAccumulation(retireAge);
    const compareAcc=buildAccumulation(compareAge);
    const baseWithdraw=buildWithdrawal(retireAge,baseAcc.last.total);
    const compareWithdraw=buildWithdrawal(compareAge,compareAcc.last.total);

    return {currentAge,retireAge,compareAge,lifeAge,target,baseAcc,compareAcc,baseWithdraw,compareWithdraw,scenarioReturnAdjust,scenarioExpenseMultiplier,scenarioLabel,targets:normalizedTargets,weightedReturn,postReturn,monthlyExpense0};
  },[s,scenario]);

  const base=advanced.baseAcc.last;
  const w=advanced.baseWithdraw;
  const compare=advanced.compareAcc.last;
  const cw=advanced.compareWithdraw;
  const survivalAge=w.success?advanced.lifeAge:w.firstZeroAge;
  const targetRate=advanced.target>0?n(base.total)/advanced.target*100:0;

  return (
    <div className="stack retirement-pro">
      <DisclaimerBanner context="simulation"/>
      {/* ── 자연어 요약 카드 ── */}
      {(() => {
        const nlp = buildSimulationNLP({ advanced, base, w, targetRate, scenario });
        return <NaturalInsightCard icon={nlp.icon} title={nlp.title} message={nlp.message} tone={nlp.tone} actions={nlp.actions}/>;
      })()}
      <AICoachPanel coach={buildIntegratedCoach({ area:"미래 시뮬레이션", data, futureSim })}/>
      <div className="card retirement-hero">
        <div>
          <div className="kpi-label">ADVANCED RETIREMENT SIMULATION</div>
          <h2>은퇴 시뮬레이션 완전 고도화</h2>
          <p>설정 탭의 투자 수익률 / 목표 비중을 자동으로 가져와 연도별 시뮬레이션에 반영합니다.</p>
        </div>
        <div className="tab-row" style={{marginBottom:0}}>
          <button className={`tab-chip ${scenario==="base"?"active":""}`} onClick={()=>setScenario("base")}>기본</button>
          <button className={`tab-chip ${scenario==="stress"?"active":""}`} onClick={()=>setScenario("stress")}>보수</button>
          <button className={`tab-chip ${scenario==="optimistic"?"active":""}`} onClick={()=>setScenario("optimistic")}>낙관</button>
        </div>
      </div>

      <div className="kpi-grid">
        <KpiCard label={`${advanced.retireAge}세 예상자산`} value={base.total} unit="원" accent/>
        <KpiCard label="목표 달성률" value={targetRate} unit="%" tone={targetRate>=100?"green":"red"}/>
        <KpiCard label="은퇴 후 생존 가능 나이" value={survivalAge||0} unit="세" tone={w.success?"green":"red"}/>
        <KpiCard label="가중 기대수익률" value={advanced.weightedReturn*100} unit="%" />
      </div>

      <div className="card">
        <div className="card-title">
          <h3>시뮬레이션 반영 전략</h3>
          <span className="badge badge-accent">설정 탭에서 자동 반영</span>
        </div>
        <div className="table-wrap">
          <table>
            <thead><tr><th>전략/자산군</th><th className="td-right">목표비중</th><th className="td-right">연 기대수익률</th><th className="td-right">{advanced.retireAge}세 예상금액</th></tr></thead>
            <tbody>
              {base.bucketValues.map(b=>(
                <tr key={b.name}>
                  <td className="td-name">{b.name}</td>
                  <td className="td-right td-mono">{fmtPct(b.weight*100)}</td>
                  <td className="td-right td-mono">{fmtPct(b.returnRate*100)}</td>
                  <td className="td-right td-mono text-accent">{fmt(b.value)}원</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="g3">
        <div className="card">
          <h3>은퇴 후 인출 핵심</h3>
          <div className="stat-row"><span className="stat-label">은퇴 후 월 생활비</span><span className="stat-value">{fmt(s.retirementMonthlyExpense)}원</span></div>
          <div className="stat-row"><span className="stat-label">{s.additionalPensionEnabled?(s.additionalPensionName||"추가 연금"):"추가 연금 미사용"}</span><span className="stat-value text-green">{fmt(s.additionalPensionEnabled?s.additionalPensionMonthly:0)}원</span></div>
          <div className="stat-row"><span className="stat-label">여행비 선차감</span><span className="stat-value">{fmt(s.retirementTravelBucket)}원</span></div>
          <div className="stat-row"><span className="stat-label">은퇴 후 운용수익률</span><span className="stat-value">{fmtPct(n(s.postRetirementReturn)*100)}</span></div>
          <div className="stat-row"><span className="stat-label">물가상승률</span><span className="stat-value">{fmtPct(n(s.annualInflation)*100)}</span></div>
        </div>

        <div className="card">
          <h3>{advanced.retireAge}세 vs {advanced.compareAge}세 비교</h3>
          <div className="stat-row"><span className="stat-label">{advanced.retireAge}세 은퇴자산</span><span className="stat-value">{fmt(base.total)}원</span></div>
          <div className="stat-row"><span className="stat-label">{advanced.compareAge}세 은퇴자산</span><span className="stat-value text-accent">{fmt(compare.total)}원</span></div>
          <div className="stat-row"><span className="stat-label">차이</span><span className="stat-value text-green">{fmt(compare.total-base.total)}원</span></div>
          <div className="stat-row"><span className="stat-label">{advanced.retireAge}세 생존</span><span className={`stat-value ${w.success?"text-green":"text-red"}`}>{w.success?"기대수명까지":"중도 고갈"}</span></div>
          <div className="stat-row"><span className="stat-label">{advanced.compareAge}세 생존</span><span className={`stat-value ${cw.success?"text-green":"text-red"}`}>{cw.success?"기대수명까지":"중도 고갈"}</span></div>
        </div>

        <div className="card">
          <h3>판단 요약</h3>
          <div className={`compact-insight ${targetRate>=100?"green":"warn"}`}>
            <span>{targetRate>=100?"✅":"⚠️"}</span>
            <div><strong>목표 달성률</strong><p>{fmtPct(targetRate)}입니다. {targetRate>=100?"현재 가정상 목표를 초과합니다.":"월 투자금 또는 은퇴 나이 조정 검토가 필요합니다."}</p></div>
          </div>
          <div className={`compact-insight ${w.success?"green":"danger"}`} style={{marginTop:8}}>
            <span>{w.success?"🛡️":"🔥"}</span>
            <div><strong>은퇴 후 고갈 위험</strong><p>{w.success?`${advanced.lifeAge}세까지 자산 유지 가능`:`${w.firstZeroAge}세 전후 자산 고갈 가능`}</p></div>
          </div>
        </div>
      </div>

      <div className="g2">
        <div className="card">
          <h3>은퇴 전 적립 시뮬레이션</h3>
          <div className="table-wrap" style={{maxHeight:420}} tabIndex={0} role="region" aria-label="연도별 표 (스크롤 가능)">
            <table>
              <thead>
                <tr>
                  <th>연도</th><th>나이</th><th className="td-right">월투자금</th>
                  {advanced.targets.map(t=><th key={t.name} className="td-right">{t.name}</th>)}
                  <th className="td-right">총자산</th>
                </tr>
              </thead>
              <tbody>
                {advanced.baseAcc.rows.map(r=>(
                  <tr key={r.year}>
                    <td>{r.yearLabel}</td><td>{r.age}</td>
                    <td className="td-right td-mono">{fmt(r.monthlyInvest)}</td>
                    {advanced.targets.map(t=><td key={t.name} className="td-right td-mono">{fmt(r.buckets[t.name]||0)}</td>)}
                    <td className="td-right td-mono text-accent">{fmt(r.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="card">
          <h3>은퇴 후 인출 시뮬레이션</h3>
          <div className="table-wrap" style={{maxHeight:420}} tabIndex={0} role="region" aria-label="연도별 표 (스크롤 가능)">
            <table>
              <thead><tr><th>나이</th><th className="td-right">생활비</th><th className="td-right">추가연금</th><th className="td-right">여행비</th><th className="td-right">인출액</th><th className="td-right">연말자산</th></tr></thead>
              <tbody>
                {advanced.baseWithdraw.rows.map(r=>(
                  <tr key={r.age}>
                    <td>{r.age}</td>
                    <td className="td-right td-mono">{fmt(r.annualExpense)}</td>
                    <td className="td-right td-mono text-green">{fmt(r.annualPension)}</td>
                    <td className="td-right td-mono">{fmt(r.travelExtra)}</td>
                    <td className="td-right td-mono text-red">{fmt(r.needWithdraw)}</td>
                    <td className={`td-right td-mono ${r.endAsset>0?"text-accent":"text-red"}`}>{fmt(r.endAsset)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div className="card">
        <h3>연도별 시뮬레이션 결과</h3>
        <div className="table-wrap" style={{maxHeight:420}} tabIndex={0} role="region" aria-label="연도별 표 (스크롤 가능)">
          <table>
            <thead>
              <tr>
                <th>연도</th><th>나이</th><th>년차</th><th className="td-right">월투자금</th>
                {advanced.targets.map(t=><th key={t.name} className="td-right">{t.name}</th>)}
                <th className="td-right">ISA절세누적</th><th className="td-right">연금세액공제누적</th><th className="td-right">총자산</th>
              </tr>
            </thead>
            <tbody>
              {advanced.baseAcc.rows.map(r=>(
                <tr key={r.year}>
                  <td>{r.yearLabel}</td><td>{r.age}</td><td>{r.year}</td>
                  <td className="td-right td-mono">{fmt(r.monthlyInvest)}</td>
                  {advanced.targets.map(t=><td key={t.name} className="td-right td-mono">{fmt(r.buckets[t.name]||0)}</td>)}
                  <td className="td-right td-mono text-green">{fmt(r.isaTaxSaved)}</td>
                  <td className="td-right td-mono text-green">{fmt(r.pensionCreditAcc)}</td>
                  <td className="td-right td-mono text-accent">{fmt(r.total)}</td>
                </tr>
              ))}
              {!advanced.baseAcc.rows.length&&<tr><td colSpan={advanced.targets.length+7}><div className="empty">설정값을 확인하세요.</div></td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

export { buildSimulationNLP, SimulationTab };
