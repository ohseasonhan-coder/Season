// SettingsTab — seasonCore.jsx에서 분리 (탭 화면과 이 탭에서만 쓰는 도우미)
import React from "react";
import {
  Field,
  clamp,
  fmt,
  fmtPct,
  getInvestmentTargets,
  getWeightedExpectedReturn,
  n,
  uid,
  useToast,
} from "../seasonCore.jsx";

const ratioToPercent = (v, d=2) => {
  const x = n(v) * 100;
  return Number.isInteger(x) ? String(x) : String(Number(x.toFixed(d)));
};

const percentToRatio = (v) => n(v) / 100;

function InvestmentTargetSettings({settings,set}){
  const showToast = useToast();

  const rows=getInvestmentTargets(settings);
  const totalWeight=rows.reduce((sum,r)=>sum+n(r.targetWeight),0);
  const weightedReturn=getWeightedExpectedReturn(settings);
  const totalWeightPct=totalWeight*100;
  const isOverWeight=totalWeight>1.000001;
  const isExactWeight=Math.abs(totalWeight-1)<=0.001;

  const commitRows=(nextRows)=>{
    const nextTotal=nextRows.reduce((sum,r)=>sum+n(r.targetWeight),0);
    if(nextTotal>1.000001){
      showToast(`목표비중 합계 ${fmtPct(nextTotal*100)} - 100% 이하로 조정해주세요.`, 'warn');
      return false;
    }
    set("investmentTargets", nextRows);
    return true;
  };

  const updateRow=(id,patch)=>{
    const nextRows=rows.map(r=>r.id===id?{...r,...patch}:r);
    if(Object.prototype.hasOwnProperty.call(patch,"targetWeight")) return commitRows(nextRows);
    set("investmentTargets", nextRows);
    return true;
  };
  const addRow=()=>{
    set("investmentTargets", [...rows,{id:uid(),name:"새 전략",expectedReturn:0.08,targetWeight:0,memo:""}]);
  };
  const removeRow=(id)=>{
    set("investmentTargets", rows.filter(r=>r.id!==id));
  };
  const remainingPctFor=(id)=>{
    const others=rows.filter(r=>r.id!==id).reduce((sum,r)=>sum+n(r.targetWeight),0)*100;
    return clamp(100-others,0,100);
  };

  return (
    <div className="card">
      <div className="card-title">
        <h3>투자 수익률 / 목표 비중</h3>
        <div className="row">
          <span className={`badge ${isOverWeight?"badge-red":isExactWeight?"badge-green":"badge-amber"}`}>합계 {fmtPct(totalWeightPct)}</span>
          <span className="badge badge-accent">가중 기대수익률 {fmtPct(weightedReturn*100)}</span>
          <button className="btn btn-sm btn-ghost" onClick={addRow}>+ 전략 추가</button>
        </div>
      </div>

      {isOverWeight && (
        <div className="alert alert-danger" style={{marginBottom:12}}>
          ⚠️ 투자 목표 비중 합계가 100%를 초과했습니다. 다른 화면으로 넘어가기 전에 반드시 100% 이하로 조정해주세요.
        </div>
      )}
      {!isOverWeight && !isExactWeight && (
        <div className="alert alert-warn" style={{marginBottom:12}}>
          현재 목표 비중 합계는 {fmtPct(totalWeightPct)}입니다. 장기 시뮬레이션과 리밸런싱 정확도를 위해 100%로 맞추는 것을 권장합니다.
        </div>
      )}

      <div className="table-wrap">
        <table>
          <thead><tr><th>전략/자산군명</th><th>연 기대수익률(%)</th><th>목표비중(%)</th><th>메모</th><th>작업</th></tr></thead>
          <tbody>
            {rows.map(r=>(
              <tr key={r.id}>
                <td><input value={r.name} onChange={e=>updateRow(r.id,{name:e.target.value})} placeholder="예: 나스닥, 배당, 현금"/></td>
                <td><input type="number" step="0.1" min="-100" max="100" value={ratioToPercent(r.expectedReturn,2)} onChange={e=>updateRow(r.id,{expectedReturn:percentToRatio(e.target.value)})} placeholder="예: 10"/></td>
                <td>
                  <input
                    type="number"
                    step="1"
                    min="0"
                    max={remainingPctFor(r.id)}
                    value={ratioToPercent(r.targetWeight,2)}
                    onChange={e=>updateRow(r.id,{targetWeight:percentToRatio(e.target.value)})}
                    placeholder="예: 90"
                  />
                  <div style={{fontSize:10,color:"var(--text3)",marginTop:4}}>입력 가능 최대 {fmtPct(remainingPctFor(r.id),0)}</div>
                </td>
                <td><input value={r.memo||""} onChange={e=>updateRow(r.id,{memo:e.target.value})} placeholder="설명"/></td>
                <td><button className="btn btn-sm btn-danger" onClick={()=>removeRow(r.id)}>삭제</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div style={{marginTop:10,fontSize:12,color:isExactWeight?"var(--text3)":"var(--amber)",lineHeight:1.5}}>
        목표비중은 이제 소수점이 아니라 퍼센트로 입력합니다. 예: 나스닥 90, 배당 10. 합계가 100%를 초과하면 저장되지 않습니다. 포트폴리오 종목의 자산군명과 이 표의 전략명이 같아야 리밸런싱에 반영됩니다.
      </div>
    </div>
  );
}

// ─── Settings Tab ─────────────────────────────────────────────────────────────
function SettingsTab({ data, update }) {
  const s=data.settings;
  const set=(k,v)=>update(d=>({...d,settings:{...d.settings,[k]:v}}));
  return (
    <div className="stack">
      <div className="g2">
        <div className="card">
          <h3>기본 정보</h3>
          <div className="form-grid-3">
            <Field label="현재 나이"><input type="number" value={s.currentAge} onChange={e=>set("currentAge",n(e.target.value))}/></Field>
            <Field label="은퇴 나이"><input type="number" value={s.retireAge} onChange={e=>set("retireAge",n(e.target.value))}/></Field>
            <Field label="기대 수명"><input type="number" value={s.lifeExpectancy} onChange={e=>set("lifeExpectancy",n(e.target.value))}/></Field>
            <Field label="월급(본인)"><input value={s.monthlySalary1} onChange={e=>set("monthlySalary1",n(e.target.value))}/></Field>
            <Field label="월급(배우자)"><input value={s.monthlySalary2} onChange={e=>set("monthlySalary2",n(e.target.value))}/></Field>
            <Field label="연 물가상승률"><input type="number" step="0.001" value={s.annualInflation} onChange={e=>set("annualInflation",Number(e.target.value))}/></Field>
            <Field label="은퇴 목표자산"><input value={s.retirementTargetAmount} onChange={e=>set("retirementTargetAmount",n(e.target.value))}/></Field>
            <Field label="은퇴 후 월 생활비"><input value={s.retirementMonthlyExpense} onChange={e=>set("retirementMonthlyExpense",n(e.target.value))}/></Field>
            <Field label="추가 연금 사용 여부">
              <select value={s.additionalPensionEnabled ? "사용" : "미사용"} onChange={e=>set("additionalPensionEnabled", e.target.value==="사용")}>
                <option value="미사용">미사용</option>
                <option value="사용">사용</option>
              </select>
            </Field>
            <Field label="추가 연금 명칭">
              <input value={s.additionalPensionName ?? "추가 연금"} onChange={e=>set("additionalPensionName", e.target.value)} placeholder="예: 보훈연금, 장애인연금, 개인연금"/>
            </Field>
            <Field label="추가 연금 월 수령액">
              <input value={s.additionalPensionMonthly ?? ""} onChange={e=>set("additionalPensionMonthly", n(e.target.value))} placeholder="0"/>
            </Field>
            <Field label="추가 연금 연 증가액">
              <input value={s.additionalPensionAnnualIncrease ?? ""} onChange={e=>set("additionalPensionAnnualIncrease", n(e.target.value))} placeholder="0"/>
            </Field>
            <Field label="여행비 예산"><input value={s.retirementTravelBucket} onChange={e=>set("retirementTravelBucket",n(e.target.value))}/></Field>
            <Field label="여행비 사용기간(년)"><input type="number" value={s.retirementTravelYears} onChange={e=>set("retirementTravelYears",n(e.target.value))}/></Field>
            <Field label="은퇴 후 운용수익률"><input type="number" step="0.001" value={s.postRetirementReturn} onChange={e=>set("postRetirementReturn",Number(e.target.value))}/></Field>
            <Field label="비교 은퇴나이"><input type="number" value={s.compareRetireAge} onChange={e=>set("compareRetireAge",n(e.target.value))}/></Field>
          </div>
          <div className={`alert ${s.additionalPensionEnabled?"alert-info":"alert-warn"}`} style={{marginTop:14}}>
            <strong>추가 연금 반영 상태: {s.additionalPensionEnabled ? "사용" : "미사용"}</strong>
            <div style={{marginTop:6,fontSize:12,lineHeight:1.5}}>
              {s.additionalPensionEnabled
                ? `${s.additionalPensionName || "추가 연금"} 월 ${fmt(s.additionalPensionMonthly || 0)}원, 연 증가액 ${fmt(s.additionalPensionAnnualIncrease || 0)}원이 은퇴 후 인출 시뮬레이션에 반영됩니다.`
                : "미사용 상태에서는 입력값이 저장되어도 은퇴 시뮬레이션에는 0원으로 반영됩니다."}
            </div>
          </div>
        </div>
        <div className="card">
          <h3>ISA / 절세 설정</h3>
          <div className="form-grid-3">
            <Field label="ISA 연간 납입 한도"><input value={s.isaAnnualLimit} onChange={e=>set("isaAnnualLimit",n(e.target.value))}/></Field>
            <Field label="ISA 만기 주기(년)"><input value={s.isaCycleYears} onChange={e=>set("isaCycleYears",n(e.target.value))}/></Field>
            <Field label="ISA 비과세 한도"><input value={s.isaTaxFreeLimit} onChange={e=>set("isaTaxFreeLimit",n(e.target.value))}/></Field>
            <Field label="ISA 초과분 세율"><input type="number" step="0.001" value={s.isaTaxRate} onChange={e=>set("isaTaxRate",Number(e.target.value))}/></Field>
            <Field label="연금 세액공제율"><input type="number" step="0.001" value={s.pensionTaxCreditRate} onChange={e=>set("pensionTaxCreditRate",Number(e.target.value))}/></Field>
            <Field label="일반 배당세율"><input type="number" step="0.001" value={s.taxableDividendTaxRate} onChange={e=>set("taxableDividendTaxRate",Number(e.target.value))}/></Field>
            <Field label="ISA→연금 이전 비율"><input type="number" step="0.1" value={s.isaPensionTransferRatio} onChange={e=>set("isaPensionTransferRatio",Number(e.target.value))}/></Field>
            <Field label="연금 납입액(연)"><input value={s.annualPensionContribution} onChange={e=>set("annualPensionContribution",n(e.target.value))}/></Field>
            <Field label="연금 공제한도(연)"><input value={s.pensionAnnualTaxCreditLimit} onChange={e=>set("pensionAnnualTaxCreditLimit",n(e.target.value))}/></Field>
          </div>
        </div>
      </div>
      <div className="card">
        <div className="card-title">
          <h3>시장 데이터 / 환율 설정</h3>
          <span className="badge badge-muted">자동 조회 기본 · 수동 입력은 비상용</span>
        </div>
        <div className="form-grid-3">
          <Field label="시장 데이터 모드">
            <select value={s.marketDataMode || "auto"} onChange={e=>set("marketDataMode", e.target.value)}>
              <option value="auto">자동 사용</option>
              <option value="manual">수동 입력</option>
            </select>
          </Field>
          <Field label="마지막 정상 USD/KRW">
            <input value={n(s.fxUsdKrw)>0?fmt(s.fxUsdKrw):""} readOnly placeholder="자동 조회 전"/>
          </Field>
          <Field label="마지막 시장데이터 갱신">
            <input value={s.marketDataLastUpdated?String(s.marketDataLastUpdated).replace("T"," ").slice(0,19):""} readOnly placeholder="자동 기록"/>
          </Field>
        </div>
        <label style={{display:"flex",alignItems:"center",gap:8,marginTop:12,fontSize:13,cursor:"pointer"}}>
          <input type="checkbox" checked={s.autoUpdateMarketDataOnStart!==false} onChange={e=>set("autoUpdateMarketDataOnStart",e.target.checked)}/>
          <span><b>앱을 열 때 현재가·환율 자동 갱신</b> <span style={{color:"var(--text3)"}}>— 보유 수량이 있는 종목만, 마지막 갱신 후 6시간이 지났을 때</span></span>
        </label>

        {(s.marketDataMode || "auto") === "manual" ? (
          <div className="form-grid-3" style={{marginTop:12}}>
            <Field label="수동 USD/KRW 환율"><input value={s.fxUsdKrw||""} onChange={e=>set("fxUsdKrw",n(e.target.value))} placeholder="예: 1380"/></Field>
            <Field label="수동 JPY/KRW 환율"><input value={s.fxJpyKrw||""} onChange={e=>set("fxJpyKrw",n(e.target.value))} placeholder="예: 9.2 (100엔→KRW)"/></Field>
            <Field label="수동 EUR/KRW 환율"><input value={s.fxEurKrw||""} onChange={e=>set("fxEurKrw",n(e.target.value))} placeholder="예: 1520"/></Field>
            <Field label="수동 CNY/KRW 환율"><input value={s.fxCnyKrw||""} onChange={e=>set("fxCnyKrw",n(e.target.value))} placeholder="예: 190"/></Field>
            <Field label="수동 환율 기준시각"><input value={s.fxAsOf?String(s.fxAsOf).replace("T"," ").slice(0,19):""} onChange={e=>set("fxAsOf",e.target.value)} placeholder="예: 2026-04-29 12:30"/></Field>
            <div className="alert alert-warn" style={{alignSelf:"end"}}>수동 모드는 API 실패·오프라인 검증용입니다.</div>
          </div>
        ) : (
          <div className="alert alert-info" style={{marginTop:12}}>
            자동 모드에서는 USD/KRW 환율만 자동 조회됩니다. JPY·EUR·CNY는 설정에서 수동 입력하거나 수동 모드로 전환하세요.
          </div>
        )}
      </div>
      <InvestmentTargetSettings settings={s} set={set}/>
      <div className="g2">
        <div className="card">
          <h3>투자 스케줄 / 규칙</h3>
          <div className="form-grid-3">
            <Field label="1단계 월 투자금"><input value={s.monthlyInvestStage1} onChange={e=>set("monthlyInvestStage1",n(e.target.value))}/></Field>
            <Field label="2단계 월 투자금"><input value={s.monthlyInvestStage2} onChange={e=>set("monthlyInvestStage2",n(e.target.value))}/></Field>
            <Field label="3단계 월 투자금"><input value={s.monthlyInvestStage3} onChange={e=>set("monthlyInvestStage3",n(e.target.value))}/></Field>
            <Field label="1단계 기간(년)"><input value={s.stage1Years} onChange={e=>set("stage1Years",n(e.target.value))}/></Field>
            <Field label="2단계 기간(년)"><input value={s.stage2Years} onChange={e=>set("stage2Years",n(e.target.value))}/></Field>
            <Field label="리밸런싱 허용편차(%)"><input value={s.rebalanceBandPct} onChange={e=>set("rebalanceBandPct",n(e.target.value))}/></Field>
            <Field label="익절 기준(%)"><input value={s.takeProfitPct} onChange={e=>set("takeProfitPct",n(e.target.value))}/></Field>
            <Field label="-3% 추가매수"><input value={s.dipBuy3PctAmount} onChange={e=>set("dipBuy3PctAmount",n(e.target.value))}/></Field>
            <Field label="-5% 추가매수"><input value={s.dipBuy5PctAmount} onChange={e=>set("dipBuy5PctAmount",n(e.target.value))}/></Field>
            <Field label="-10% 추가매수"><input value={s.dipBuy10PctAmount} onChange={e=>set("dipBuy10PctAmount",n(e.target.value))}/></Field>
            <Field label="트리거 월 실행예산"><input value={s.triggerMonthlyInvestAmount} onChange={e=>set("triggerMonthlyInvestAmount",n(e.target.value))}/></Field>
            <Field label="현재 사용가능 현금"><input value={s.triggerCashAvailable} onChange={e=>set("triggerCashAvailable",n(e.target.value))}/></Field>
            <Field label="전체 자동 트리거"><select value={String(s.autoTriggerEnabled!==false)} onChange={e=>set("autoTriggerEnabled",e.target.value==="true")}><option value="true">켜기</option><option value="false">끄기</option></select></Field>
            <Field label="리밸런싱 트리거"><select value={String(s.autoRebalanceTriggerEnabled!==false)} onChange={e=>set("autoRebalanceTriggerEnabled",e.target.value==="true")}><option value="true">켜기</option><option value="false">끄기</option></select></Field>
            <Field label="하락매수 트리거"><select value={String(s.autoBuyTriggerEnabled!==false)} onChange={e=>set("autoBuyTriggerEnabled",e.target.value==="true")}><option value="true">켜기</option><option value="false">끄기</option></select></Field>
          </div>
        </div>
      </div>
    </div>
  );
}

export { ratioToPercent, percentToRatio, InvestmentTargetSettings, SettingsTab };
