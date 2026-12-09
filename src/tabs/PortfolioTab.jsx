// PortfolioTab — seasonCore.jsx에서 분리 (탭 화면과 이 탭에서만 쓰는 도우미)
import React, { useState, useEffect, useMemo } from "react";
import { investedToKRW, priceToKRW, normalizeCurrency } from "../finance.js";
import {
  CHART_COLORS,
  DisclaimerBanner,
  Field,
  NaturalInsightCard,
  applyFxResult,
  applyQuoteResults,
  buildServerSymbolFromRow,
  clamp,
  fetchAllFx,
  fetchPortfolioQuotes,
  fetchQuoteWithFallback,
  fmt,
  fmtPct,
  getInvestmentTargetMap,
  n,
  summarizeQuoteResults,
  uid,
  useToast,
} from "../seasonCore.jsx";
import { STOCK_MASTER } from "../stockMaster.js";

// ─── 포트폴리오 자연어 요약 ─────────────────────────────────────────────────
function buildPortfolioNLP(financialAnalysis, data) {
  const { rows, total, byClass } = financialAnalysis;
  if (!rows || rows.length === 0) {
    return { tone: "info", icon: "📈", title: "포트폴리오 현황", message: "종목을 입력하면 수익률과 리스크를 분석해드릴게요.", actions: [] };
  }

  const totalInvested = rows.reduce((s, r) => s + n(r.invested), 0);
  const totalProfit = total - totalInvested;
  const totalRate = totalInvested > 0 ? totalProfit / totalInvested * 100 : 0;
  const overConcentrated = rows.filter(r => r.state === "쏠림 경고");
  const warnRows = rows.filter(r => r.state === "주의");
  const profitRows = rows.filter(r => n(r.value) > n(r.invested)).sort((a, b) => (n(b.value) - n(b.invested)) - (n(a.value) - n(a.invested)));
  const lossRows = rows.filter(r => n(r.value) < n(r.invested)).sort((a, b) => (n(a.value) - n(a.invested)) - (n(b.value) - n(b.invested)));
  const takeProfit = n(data.settings?.takeProfitPct || 20);

  let tone, icon, message;
  const actions = [];

  if (totalRate >= 15 && overConcentrated.length === 0) {
    tone = "green"; icon = "🚀";
    message = `전체 수익률 +${fmtPct(totalRate)}로 좋은 성과를 내고 있어요. 평가금액 ${fmt(total)}원, 수익 ${fmt(totalProfit)}원이에요.`;
    if (profitRows.length > 0) message += ` ${profitRows[0].name}이 가장 많이 올랐어요.`;
  } else if (totalRate >= 0 && overConcentrated.length === 0) {
    tone = "accent"; icon = "📈";
    message = `전체 수익률은 +${fmtPct(totalRate)}예요. 평가금액 ${fmt(total)}원으로 안정적으로 운용 중이에요.`;
  } else if (totalRate >= 0 && overConcentrated.length > 0) {
    tone = "amber"; icon = "⚖️";
    message = `수익률은 +${fmtPct(totalRate)}지만 ${overConcentrated.map(r => r.name).join(", ")} 비중이 높아요. 리밸런싱을 검토해보세요.`;
    actions.push({ label: "목표비중 현황 확인", tag: "리밸런싱" });
  } else if (totalRate < 0) {
    tone = "red"; icon = "📉";
    message = `현재 전체 수익률 ${fmtPct(totalRate)}, 평가손실 ${fmt(Math.abs(totalProfit))}원이에요.`;
    if (lossRows.length > 0) { message += ` ${lossRows[0].name}의 손실이 가장 커요.`; }
    message += " 장기 투자 관점에서 흔들리지 않는 게 중요해요.";
    if (overConcentrated.length > 0) actions.push({ label: "집중 리스크 점검", tag: "리스크" });
  } else {
    tone = "info"; icon = "💼";
    message = `평가금액 ${fmt(total)}원, 수익률 ${fmtPct(totalRate)}예요.`;
  }

  // 익절 기준 달성 종목 언급
  const takeProfitHits = rows.filter(r => {
    const rate = n(r.invested) > 0 ? (n(r.value) - n(r.invested)) / n(r.invested) * 100 : 0;
    return rate >= takeProfit;
  });
  if (takeProfitHits.length > 0) {
    message += ` ${takeProfitHits[0].name}이 익절 기준(+${fmtPct(takeProfit)})을 넘었어요.`;
    actions.push({ label: `${takeProfitHits[0].name} 익절 검토`, tag: "익절" });
  }

  return { tone, icon, title: "포트폴리오 진단", message, actions };
}

// ─── 리밸런싱 계산기 ──────────────────────────────────────────────────────────
function RebalanceCard({financialAnalysis,settings}){
  const{rows,total,byClass}=financialAnalysis;
  const band=n(settings.rebalanceBandPct),takeProfit=n(settings.takeProfitPct);
  const targetMap=getInvestmentTargetMap(settings);
  Object.keys(byClass).forEach(cls=>{ if(targetMap[cls]===undefined) targetMap[cls]=0; });
  const explicitSum=Object.values(targetMap).reduce((s,v)=>s+n(v),0);
  if(explicitSum<1 && targetMap["기타"]===undefined) targetMap["기타"]=parseFloat((1-explicitSum).toFixed(4));
  const classRows=Object.entries(byClass).map(([cls,val])=>{
    const cw=total>0?val/total:0,tw=targetMap[cls]??0,diff=cw-tw,diffPct=diff*100,needAmount=Math.abs(diff)*total;
    const status=Math.abs(diffPct)<=band?"정상":diff>0?"매도 필요":"매수 필요";
    return{cls,val,cw,tw,diff,diffPct,needAmount,status};
  });
  const takeProfitRows=rows.filter(r=>n(r.invested)>0&&(r.value-r.invested)/r.invested*100>=takeProfit).map(r=>({...r,rate:(r.value-r.invested)/r.invested*100,profit:r.value-r.invested}));
  const hasIssues=classRows.some(r=>r.status!=="정상")||takeProfitRows.length>0;
  const sc=s=>s==="정상"?"var(--green)":s==="매도 필요"?"var(--red)":"var(--accent)";
  const sb=s=>s==="정상"?"rgba(52,213,138,.1)":s==="매도 필요"?"rgba(255,92,114,.1)":"rgba(108,125,255,.1)";
  return(
    <div style={{display:"flex",flexDirection:"column",gap:14}}>
      <div style={{padding:"12px 16px",borderRadius:12,background:hasIssues?"rgba(240,180,41,.1)":"rgba(52,213,138,.1)",border:`1px solid ${hasIssues?"rgba(240,180,41,.3)":"rgba(52,213,138,.3)"}`,display:"flex",alignItems:"center",gap:10,fontSize:13}}>
        <span style={{fontSize:18}}>{hasIssues?"⚠️":"✅"}</span>
        <span style={{color:hasIssues?"var(--amber)":"var(--green)",fontWeight:600}}>{hasIssues?"리밸런싱이 필요한 자산군이 있습니다.":"현재 포트폴리오가 목표 비중 내에 있습니다."}</span>
        <span style={{marginLeft:"auto",fontSize:11,color:"var(--text3)"}}>허용 편차 ±{band}% · 익절 기준 +{takeProfit}%</span>
      </div>
      <div style={{fontSize:12,fontWeight:700,color:"var(--text3)",letterSpacing:".06em",textTransform:"uppercase",marginBottom:6}}>자산군별 비중 vs 목표</div>
      {classRows.length===0?<div className="empty">포트폴리오 종목을 입력하면 자동으로 계산됩니다.</div>:classRows.map(r=>(
        <div key={r.cls} style={{padding:"13px 16px",marginBottom:8,background:"var(--surface2)",border:"1px solid var(--border)",borderRadius:12}}>
          <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:8}}>
            <span style={{fontWeight:700,fontSize:13}}>{r.cls}</span>
            <span style={{padding:"3px 10px",borderRadius:99,fontSize:11,fontWeight:700,background:sb(r.status),color:sc(r.status)}}>{r.status}</span>
          </div>
          <div style={{display:"flex",justifyContent:"space-between",fontSize:11,color:"var(--text3)",marginBottom:4}}>
            <span>현재 {fmtPct(r.cw*100)} / 목표 {fmtPct(r.tw*100)}</span>
            <span style={{color:sc(r.status),fontWeight:600}}>{r.diffPct>0?"+":""}{fmtPct(r.diffPct)} 차이</span>
          </div>
          <div style={{position:"relative",height:8,borderRadius:99,background:"var(--surface3)",overflow:"hidden",marginBottom:3}}>
            <div style={{position:"absolute",left:0,top:0,height:"100%",width:`${clamp(r.cw*100,0,100)}%`,background:sc(r.status),borderRadius:99,transition:"width .4s ease"}}/>
            {r.tw>0&&<div style={{position:"absolute",top:0,bottom:0,left:`${clamp(r.tw*100,0,100)}%`,width:2,background:"rgba(255,255,255,.5)",transform:"translateX(-50%)"}}/>}
          </div>
          <div style={{fontSize:10,color:"var(--text3)"}}>│ = 목표 비중</div>
          {r.status!=="정상"&&<div style={{marginTop:8,padding:"9px 12px",borderRadius:9,background:sb(r.status),border:`1px solid ${sc(r.status)}44`,fontSize:12}}>
            <span style={{fontWeight:700,color:sc(r.status)}}>{r.status==="매도 필요"?"📉 ":"📈 "}{r.status}: 약 {fmt(r.needAmount)}원</span>
            <span style={{color:"var(--text3)",marginLeft:8}}>({r.status==="매도 필요"?"-":"+"}{fmtPct(Math.abs(r.diffPct))} 조정)</span>
          </div>}
        </div>
      ))}
      {rows.length>0&&(
        <div>
          <div style={{fontSize:12,fontWeight:700,color:"var(--text3)",letterSpacing:".06em",textTransform:"uppercase",marginBottom:8}}>종목별 현재 비중</div>
          {[...rows].sort((a,b)=>b.value-a.value).map((r,i)=>(
            <div key={r.id} style={{display:"flex",alignItems:"center",gap:10,marginBottom:6}}>
              <span style={{fontSize:12,minWidth:130,color:"var(--text2)",overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{r.name}</span>
              <div style={{flex:1,height:6,borderRadius:99,background:"var(--surface3)",overflow:"hidden"}}>
                <div style={{height:"100%",width:`${clamp(r.weight*100,0,100)}%`,background:CHART_COLORS[i%CHART_COLORS.length],borderRadius:99,transition:"width .4s ease"}}/>
              </div>
              <span style={{fontSize:11,color:"var(--text2)",minWidth:48,textAlign:"right",fontVariantNumeric:"tabular-nums"}}>{fmtPct(r.weight*100)}</span>
              <span style={{fontSize:11,color:"var(--text3)",minWidth:80,textAlign:"right",fontVariantNumeric:"tabular-nums"}}>{fmt(r.value)}원</span>
            </div>
          ))}
        </div>
      )}
      {takeProfitRows.length>0&&(
        <div style={{padding:"14px 16px",borderRadius:12,background:"rgba(240,180,41,.08)",border:"1px solid rgba(240,180,41,.3)"}}>
          <div style={{fontSize:13,fontWeight:700,color:"var(--amber)",marginBottom:10}}>🏆 익절 기준 도달 종목 (+{takeProfit}% 이상)</div>
          {takeProfitRows.map(r=>(
            <div key={r.id} style={{display:"flex",alignItems:"center",justifyContent:"space-between",padding:"8px 0",borderBottom:"1px solid rgba(240,180,41,.15)",fontSize:12}}>
              <span style={{fontWeight:600,color:"var(--text)"}}>{r.name}</span>
              <span style={{color:"var(--green)",fontVariantNumeric:"tabular-nums",fontWeight:700}}>+{fmtPct(r.rate)} · 수익 {fmt(r.profit)}원</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ─── 매수 알림 카드 ───────────────────────────────────────────────────────────
function DipBuyAlertCard({rows,settings}){
  const dip3=n(settings.dipBuy3PctAmount),dip5=n(settings.dipBuy5PctAmount),dip10=n(settings.dipBuy10PctAmount);
  const dipRows=rows.filter(r=>n(r.avgPrice)>0&&n(r.currentPrice||r.avgPrice)>0).map(r=>{
    const cur=n(r.currentPrice||r.avgPrice),avg=n(r.avgPrice),dropPct=(cur-avg)/avg*100;
    return{...r,cur,avg,dropPct};
  }).filter(r=>r.dropPct<0).sort((a,b)=>a.dropPct-b.dropPct);
  const dip3rows=dipRows.filter(r=>r.dropPct<=-3&&r.dropPct>-5);
  const dip5rows=dipRows.filter(r=>r.dropPct<=-5&&r.dropPct>-10);
  const dip10rows=dipRows.filter(r=>r.dropPct<=-10);
  const total=dip3rows.length+dip5rows.length+dip10rows.length;
  const DipRow=({r,amount,color})=>(
    <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",padding:"10px 14px",marginBottom:6,background:"var(--surface2)",border:`1px solid ${color}33`,borderRadius:10,fontSize:12,gap:12}}>
      <div style={{flex:1,minWidth:0}}>
        <div style={{fontWeight:700,color:"var(--text)",marginBottom:2,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{r.name}</div>
        <div style={{color:"var(--text3)"}}>평단 {fmt(r.avg)}원 → 현재 {fmt(r.cur)}원</div>
      </div>
      <div style={{textAlign:"right",flexShrink:0}}>
        <div style={{color,fontWeight:700,fontVariantNumeric:"tabular-nums"}}>{fmtPct(r.dropPct)} 하락</div>
        {amount>0&&<div style={{marginTop:4,padding:"3px 9px",borderRadius:99,background:`${color}22`,color,fontSize:11,fontWeight:600}}>추가매수 {fmt(amount)}원</div>}
      </div>
    </div>
  );
  const SecHdr=({emoji,label,color,count})=>(
    <div style={{display:"flex",alignItems:"center",gap:8,marginBottom:8,marginTop:4,fontSize:12,fontWeight:700,color}}>
      <span style={{fontSize:16}}>{emoji}</span>{label}
      <span style={{padding:"1px 8px",borderRadius:99,fontSize:10,background:`${color}22`,color,fontWeight:700}}>{count}종목</span>
    </div>
  );
  if(rows.length===0) return <div className="empty">포트폴리오에 종목과 현재가를 입력하면 매수 알림이 표시됩니다.</div>;
  return(
    <div style={{display:"flex",flexDirection:"column",gap:10}}>
      <div style={{padding:"11px 15px",borderRadius:11,fontSize:13,background:total>0?"rgba(108,125,255,.1)":"rgba(52,213,138,.1)",border:`1px solid ${total>0?"rgba(108,125,255,.3)":"rgba(52,213,138,.3)"}`,display:"flex",alignItems:"center",gap:10}}>
        <span style={{fontSize:18}}>{total>0?"📉":"📈"}</span>
        <span style={{fontWeight:600,color:total>0?"var(--accent)":"var(--green)"}}>{total>0?`${total}개 종목이 추가매수 구간에 진입했습니다.`:"현재 추가매수 구간에 진입한 종목이 없습니다."}</span>
        <span style={{marginLeft:"auto",fontSize:11,color:"var(--text3)"}}>-3% / -5% / -10% 기준</span>
      </div>
      {(dip3===0&&dip5===0&&dip10===0)&&<div style={{padding:"10px 14px",borderRadius:10,fontSize:12,background:"rgba(240,180,41,.08)",border:"1px solid rgba(240,180,41,.25)",color:"var(--amber)"}}>💡 설정 탭 → 투자 스케줄에서 -3%, -5%, -10% 추가매수 금액을 설정하면 구체적인 금액이 표시됩니다.</div>}
      {dip10rows.length>0&&<div><SecHdr emoji="🔴" label="-10% 이하 — 강력 매수 구간" color="#ff5c72" count={dip10rows.length}/>{dip10rows.map(r=><DipRow key={r.id} r={r} amount={dip10} color="#ff5c72"/>)}</div>}
      {dip5rows.length>0&&<div><SecHdr emoji="🟡" label="-5% ~ -10% — 분할매수 구간" color="#f0b429" count={dip5rows.length}/>{dip5rows.map(r=><DipRow key={r.id} r={r} amount={dip5} color="#f0b429"/>)}</div>}
      {dip3rows.length>0&&<div><SecHdr emoji="🔵" label="-3% ~ -5% — 관심 구간" color="#6c7dff" count={dip3rows.length}/>{dip3rows.map(r=><DipRow key={r.id} r={r} amount={dip3} color="#6c7dff"/>)}</div>}
      {total===0&&rows.filter(r=>n(r.avgPrice)>0).length>0&&(
        <div style={{display:"flex",flexDirection:"column",gap:6}}>
          <div style={{fontSize:11,color:"var(--text3)",padding:"0 2px"}}>보유 종목 현황 (평단 대비)</div>
          {[...rows].filter(r=>n(r.avgPrice)>0).sort((a,b)=>{const da=(n(b.currentPrice||b.avgPrice)-n(b.avgPrice))/n(b.avgPrice)*100,db=(n(a.currentPrice||a.avgPrice)-n(a.avgPrice))/n(a.avgPrice)*100;return db-da;}).map(r=>{
            const cur=n(r.currentPrice||r.avgPrice),avg=n(r.avgPrice),dp=(cur-avg)/avg*100;
            return<div key={r.id} style={{display:"flex",alignItems:"center",justifyContent:"space-between",padding:"9px 14px",background:"var(--surface2)",border:"1px solid var(--border)",borderRadius:10,fontSize:12,gap:10}}>
              <span style={{fontWeight:600,color:"var(--text)",overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{r.name}</span>
              <span style={{fontVariantNumeric:"tabular-nums",fontWeight:700,flexShrink:0,color:dp>=0?"var(--green)":"var(--red)"}}>{dp>=0?"+":""}{fmtPct(dp)}<span style={{fontWeight:400,color:"var(--text3)",marginLeft:6}}>({fmt(cur)}원)</span></span>
            </div>;
          })}
        </div>
      )}
    </div>
  );
}

// ─── Portfolio Tab ────────────────────────────────────────────────────────────
function normalizeStockQuery(v){ return String(v||"").toLowerCase().replace(/\s+/g,"").replace(/[()\-_.]/g,""); }

function PortfolioTab({ data, update, accountOptions, financialAnalysis }) {
  const showToast = useToast();

  const ef=()=>({ id:"",account:accountOptions[0]?.name||"",name:"",code:"",ticker:"",symbol:"",market:"",currency:"KRW",quoteAsOf:"",qty:"",avgPrice:"",currentPrice:"",targetAmount:"",riskSigma:"0.22",assetClass:"나스닥",memo:"" });
  const [form,setForm]=useState(ef());
  const [kw,setKw]=useState(""),  [sugs,setSugs]=useState([]),  [isOpen,setIsOpen]=useState(false);
  const [fetching,setFetching]=useState(false),  [bulkUp,setBulkUp]=useState(false),  [qErr,setQErr]=useState("");
  const [serverOk,setServerOk]=useState("checking");
  const [marketMsg,setMarketMsg]=useState("");
  const [fxBusy,setFxBusy]=useState(false);

  useEffect(()=>{ if(!form.account&&accountOptions[0]) setForm(f=>({...f,account:accountOptions[0].name})); },[accountOptions]);
  useEffect(()=>{
    fetch("/api/health").then(r=>{if(r.ok)setServerOk("ok");else setServerOk("down");}).catch(()=>setServerOk("down"));
  },[]);
  useEffect(()=>{
    if(!kw.trim()){setSugs([]);return;}
    const local=STOCK_MASTER.filter(item=>[item.name,item.code,item.ticker,item.market].map(normalizeStockQuery).some(x=>x.includes(normalizeStockQuery(kw)))).slice(0,8);
    setSugs(local);
    let active=true;
    const t=setTimeout(async()=>{
      try{
        const r=await fetch(`/api/search?q=${encodeURIComponent(kw)}`);
        if(!r.ok)throw new Error();
        const j=await r.json();
        if(!active)return;
        const merged=new Map();
        [...local,...(Array.isArray(j.items)?j.items:[]).map(r=>({name:r.name,code:r.code,ticker:r.code||r.symbol,symbol:r.symbol,market:r.market||"",currency:r.currency||"",assetClass:"기타"}))].forEach(item=>{const k=item.symbol||item.code||item.name;if(k)merged.set(k,item);});
        setSugs(Array.from(merged.values()).slice(0,10));
        setServerOk("ok");
      }catch{if(active)setServerOk("down");}
    },250);
    return()=>{active=false;clearTimeout(t);};
  },[kw]);

  const applySug=async(item)=>{
    setIsOpen(false);
    const next={...form,name:item.name,code:item.code||item.ticker||"",ticker:item.ticker||item.code||"",symbol:item.symbol||"",market:item.market||"",currency:item.currency||"KRW",assetClass:item.assetClass||form.assetClass||"기타"};
    setForm(next);setKw(item.name||"");
    try{
      setFetching(true);
      const q=await fetchQuoteWithFallback(next, null);
      setForm(f=>({...f,currentPrice:q.currentPrice?String(q.currentPrice):f.currentPrice,quoteAsOf:q.quoteAsOf||f.quoteAsOf,symbol:q.symbol||f.symbol,market:q.market||f.market,currency:q.currency||f.currency}));
      setQErr(q.stale?"현재가 API 실패로 캐시/기존 가격을 사용했습니다.":"");
    }catch{setQErr("현재가 자동 조회 실패. 기존 가격도 없어 직접 입력이 필요합니다.");}
    finally{setFetching(false);}
  };

  const save=()=>{
    if(!form.account||!form.name) return showToast('계좌와 종목명을 입력하세요.', 'warn');
    update(d=>{
      const row={...form,qty:n(form.qty),avgPrice:n(form.avgPrice),currentPrice:n(form.currentPrice||form.avgPrice),targetAmount:n(form.targetAmount),riskSigma:n(form.riskSigma),symbol:form.symbol||buildServerSymbolFromRow(form),id:form.id||uid()};
      const portfolio=form.id?d.portfolio.map(p=>p.id===form.id?row:p):[...d.portfolio,row];
      return {...d,portfolio};
    });
    setQErr("");setKw("");setForm(ef());
  };

  const bulkUpdate=async()=>{
    setBulkUp(true); setQErr("");
    try{
      const results=await fetchPortfolioQuotes(data.portfolio);
      const {okCount,staleCount,failCount}=summarizeQuoteResults(data.portfolio,results);
      update(d=>applyQuoteResults(d,results));
      const srcMap={};
      results.filter(r=>r.ok).forEach(r=>{ const s=r.source||"unknown"; srcMap[s]=(srcMap[s]||0)+1; });
      const srcText=Object.entries(srcMap).map(([s,c])=>`${{"internal":"서버","yahoo":"Yahoo","naver-jina":"네이버","cache":"캐시"}[s]||s} ${c}개`).join(" · ");
      setMarketMsg(`현재가 갱신: 성공 ${okCount}개${staleCount?` (캐시 ${staleCount}개)`:""}${failCount?`, 실패 ${failCount}개`:""} | 소스: ${srcText||"-"}`);
      if(failCount>0) setQErr("일부 종목은 API 실패로 기존 가격을 유지했습니다.");
    }catch(error){setQErr(`전체 업데이트 실패: ${error?.message||"알 수 없는 오류"}. 기존 가격은 유지됩니다.`);}
    finally{setBulkUp(false);}
  };

  const updateFx=async()=>{
    setFxBusy(true); setMarketMsg(""); setQErr("");
    try{
      const r=await fetchAllFx(data.settings||{});
      const {fx,fxJpy,fxEur,fxCny}=r;
      update(d=>applyFxResult(d,r));
      const extras=[fxJpy>0?`JPY ${fxJpy.toFixed(2)}`:null,fxEur>0?`EUR ${fmt(fxEur)}`:null,fxCny>0?`CNY ${fxCny.toFixed(1)}`:null].filter(Boolean).join(" / ");
      setMarketMsg(`${fx.stale?"환율 API 실패 · 기존/캐시 환율 유지":"환율 갱신 완료"}: 1 USD = ${fmt(fx.rate)} KRW${extras?" | "+extras:""}`);
      if(fx.stale) setQErr("환율 API가 실패하여 마지막 정상 환율을 사용했습니다. 환율 기준시각을 확인하세요.");
    }catch{
      setQErr("환율 자동 조회 실패. 기존 환율도 없어 USD 자산 평가는 차단됩니다. 설정에서 USD/KRW 환율을 직접 입력하세요.");
    }finally{setFxBusy(false);}
  };

  const updateAllMarketData=async()=>{
    await updateFx();
    await bulkUpdate();
  };

  // 자연어 요약
  const portNLP = useMemo(() => buildPortfolioNLP(financialAnalysis, data), [financialAnalysis, data]);

  return (
    <div className="stack">
      <DisclaimerBanner context="portfolio"/>
      {/* ── 자연어 요약 카드 ── */}
      <NaturalInsightCard icon={portNLP.icon} title={portNLP.title} message={portNLP.message} tone={portNLP.tone} actions={portNLP.actions}/>
      <div className="card">
        <div className="card-title">
          <h3>🌐 시장 데이터 자동 업데이트</h3>
          <div className="row">
            <span className="badge badge-muted">USD/KRW {n(data.settings.fxUsdKrw)>0?fmt(data.settings.fxUsdKrw):"미설정"}</span>
            <span className={`badge ${serverOk==="ok"?"badge-green":"badge-red"}`}>{serverOk==="ok"?"시세서버 연결":"시세서버 확인 필요"}</span>
          </div>
        </div>
        <div className="g3">
          <div className="card-sm">
            <div className="kpi-label">환율 기준</div>
            <div className="kpi-value" style={{fontSize:22}}>{n(data.settings.fxUsdKrw)>0?fmt(data.settings.fxUsdKrw):"-"}<span className="kpi-unit">KRW</span></div>
            <div className="kpi-sub muted">{data.settings.fxAsOf?String(data.settings.fxAsOf).replace("T"," ").slice(0,19):"환율 미갱신"}</div>
          </div>
          <div className="card-sm">
            <div className="kpi-label">마지막 갱신</div>
            <div style={{fontSize:14,fontWeight:700,color:"var(--text)",marginTop:8}}>{data.settings.marketDataLastUpdated?String(data.settings.marketDataLastUpdated).replace("T"," ").slice(0,19):"기록 없음"}</div>
            <div className="kpi-sub muted">현재가·환율 갱신 기록</div>
          </div>
          <div className="card-sm">
            <div className="row" style={{flexWrap:"wrap"}}>
              <button className="btn btn-primary btn-sm" onClick={updateAllMarketData} disabled={bulkUp||fxBusy}>{bulkUp||fxBusy?"갱신 중":"현재가+환율 갱신"}</button>
              <button className="btn btn-ghost btn-sm" onClick={updateFx} disabled={fxBusy}>{fxBusy?"환율 조회중":"환율만 갱신"}</button>
              <button className="btn btn-ghost btn-sm" onClick={bulkUpdate} disabled={bulkUp||!data.portfolio.length}>{bulkUp?"현재가 조회중":"현재가만 갱신"}</button>
            </div>
            <div className="kpi-sub muted">USD 종목은 환율을 곱해 원화 평가금액에 반영됩니다.</div>
          </div>
        </div>
        {marketMsg&&<div className="alert alert-ok" style={{marginTop:12}}>{marketMsg}</div>}
      </div>

      {/* ── 리밸런싱 계산기 + 매수 알림 ── */}
      <div className="g2">
        <div className="card">
          <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:14}}>
            <h3 style={{margin:0}}>⚖️ 리밸런싱 계산기</h3>
            <span style={{fontSize:11,color:"var(--text3)",background:"var(--surface2)",padding:"3px 9px",borderRadius:99,border:"1px solid var(--border)"}}>목표 비중은 설정 탭에서 변경</span>
          </div>
          <RebalanceCard financialAnalysis={financialAnalysis} settings={data.settings}/>
        </div>
        <div className="card">
          <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:14}}>
            <h3 style={{margin:0}}>📉 추가매수 알림</h3>
            <span style={{fontSize:11,color:"var(--text3)",background:"var(--surface2)",padding:"3px 9px",borderRadius:99,border:"1px solid var(--border)"}}>평단 대비 현재가 기준</span>
          </div>
          <DipBuyAlertCard rows={financialAnalysis.rows} settings={data.settings}/>
        </div>
      </div>

      {/* ── 종목 입력 ── */}
      <div className="card">
        <div className="card-title">
          <h3>종목 입력</h3>
          <span className={`badge ${serverOk==="ok"?"badge-green":serverOk==="checking"?"badge-accent":"badge-red"}`}>
            {serverOk==="ok"?"시세서버 연결":serverOk==="checking"?"확인중":"시세서버 오프라인"}
          </span>
        </div>
        <div className="form-grid">
          <Field label="계좌">
            <select value={form.account} onChange={e=>setForm({...form,account:e.target.value})}>
              <option value="">선택</option>{accountOptions.map(a=><option key={a.id} value={a.name}>{a.name}</option>)}
            </select>
          </Field>
          <Field label="종목 검색">
            <div style={{position:"relative"}}>
              <input value={kw} onFocus={()=>setIsOpen(true)} onChange={e=>{setKw(e.target.value);setForm(f=>({...f,name:e.target.value}));setIsOpen(true);}} placeholder="종목명, 코드, 티커"/>
              {isOpen&&sugs.length>0&&(
                <div style={{position:"absolute",top:"calc(100% + 4px)",left:0,right:0,zIndex:50,background:"var(--surface2)",border:"1px solid var(--border2)",borderRadius:10,boxShadow:"var(--shadow-lg)",maxHeight:240,overflowY:"auto"}}>
                  {sugs.map(item=>(
                    <button key={`${item.symbol||item.code}-${item.name}`} type="button" onClick={()=>applySug(item)}
                      style={{width:"100%",textAlign:"left",border:"none",background:"transparent",padding:"10px 12px",borderBottom:"1px solid var(--border)",cursor:"pointer",color:"var(--text)"}}>
                      <div style={{fontWeight:600,fontSize:13}}>{item.name}</div>
                      <div style={{fontSize:11,color:"var(--text3)"}}>{item.code} · {item.market}</div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </Field>
          <Field label="종목코드"><input value={form.code} onChange={e=>setForm({...form,code:e.target.value})}/></Field>
          <Field label="티커"><input value={form.ticker} onChange={e=>setForm({...form,ticker:e.target.value})}/></Field>
          <Field label="시장"><input value={form.market} onChange={e=>setForm({...form,market:e.target.value})}/></Field>
          <Field label="통화"><input value={form.currency} onChange={e=>setForm({...form,currency:e.target.value})}/></Field>
          <Field label="수량"><input value={form.qty} onChange={e=>setForm({...form,qty:e.target.value})}/></Field>
          <Field label="매입평균가"><input value={form.avgPrice} onChange={e=>setForm({...form,avgPrice:e.target.value})}/></Field>
          <Field label="현재가">
            <div className="row">
              <input value={form.currentPrice} onChange={e=>setForm({...form,currentPrice:e.target.value})} placeholder="자동 또는 직접 입력" style={{flex:1}}/>
              <button className="btn btn-sm btn-ghost" onClick={()=>applySug({...form})} disabled={fetching}>{fetching?"조회중":"현재가 조회"}</button>
            </div>
          </Field>
          <Field label="목표금액"><input value={form.targetAmount} onChange={e=>setForm({...form,targetAmount:e.target.value})}/></Field>
          <Field label="변동성 σ"><input value={form.riskSigma} onChange={e=>setForm({...form,riskSigma:e.target.value})}/></Field>
          <Field label="자산분류">
            <select value={form.assetClass} onChange={e=>setForm({...form,assetClass:e.target.value})}>
              <option>나스닥</option><option>배당</option><option>현금</option><option>개별주식</option><option>기타</option>
            </select>
          </Field>
        </div>
        <div className="g2" style={{marginTop:10}}>
          <Field label="시세 기준시각"><input value={form.quoteAsOf?String(form.quoteAsOf).replace("T"," ").slice(0,19):""} readOnly placeholder="자동 기입"/></Field>
          <Field label="시세 심볼"><input value={form.symbol} onChange={e=>setForm({...form,symbol:e.target.value})}/></Field>
        </div>
        <div style={{marginTop:10}}><Field label="메모"><input value={form.memo} onChange={e=>setForm({...form,memo:e.target.value})}/></Field></div>
        {qErr&&<div className="alert alert-danger" style={{marginTop:10}}>{qErr}</div>}
        <div className="form-actions">
          <button className="btn btn-primary" onClick={save}>저장</button>
          <button className="btn btn-ghost" onClick={()=>{setForm(ef());setKw("");setIsOpen(false);setQErr("");}}>초기화</button>
        </div>
      </div>

      <div className="card">
        <div className="card-title">
          <h3>보유 종목 ({data.portfolio.length}종목 · 총 {fmt(financialAnalysis.total)}원)</h3>
          <button className="btn btn-ghost btn-sm" onClick={bulkUpdate} disabled={bulkUp||!data.portfolio.length}>{bulkUp?"업데이트 중...":"전체 현재가 갱신"}</button>
        </div>
        <div className="table-wrap">
          <table>
            <thead><tr><th>계좌</th><th>종목명</th><th>코드</th><th>통화</th><th className="td-right">수량</th><th className="td-right">평단</th><th className="td-right">현재가</th><th className="td-right">매입원금(KRW)</th><th className="td-right">평가금액(KRW)</th><th className="td-right">손익</th><th className="td-right">수익률</th><th>작업</th></tr></thead>
            <tbody>
              {data.portfolio.map(p=>{
                const unitAvgKRW=investedToKRW(p,data.settings), unitCurKRW=priceToKRW(p,data.settings), invested=n(p.qty)*unitAvgKRW, value=n(p.qty)*unitCurKRW, profit=value-invested, rate=invested>0?profit/invested*100:0;
                return (
                  <tr key={p.id}>
                    <td>{p.account}</td><td className="td-name">{p.name}</td><td style={{color:"var(--text3)"}}>{p.code}</td><td><span className="badge badge-muted">{normalizeCurrency(p.currency)}</span></td>
                    <td className="td-right td-mono">{p.qty}</td>
                    <td className="td-right td-mono">{fmt(p.avgPrice)}</td>
                    <td className="td-right td-mono">{fmt(p.currentPrice||p.avgPrice)}</td>
                    <td className="td-right td-mono">{fmt(invested)}</td>
                    <td className="td-right td-mono">{fmt(value)}</td>
                    <td className={`td-right td-mono ${profit>=0?"text-green":"text-red"}`}>{fmt(profit)}</td>
                    <td className={`td-right td-mono ${rate>=0?"text-green":"text-red"}`}>{fmtPct(rate)}</td>
                    <td><div className="row"><button className="btn btn-sm btn-ghost" onClick={()=>{setForm({...ef(),...p,qty:p.qty??"",avgPrice:p.avgPrice??"",currentPrice:p.currentPrice??"",targetAmount:p.targetAmount??"",riskSigma:p.riskSigma??"0.22"});setKw(p.name||"");}}>수정</button><button className="btn btn-sm btn-danger" onClick={()=>update(d=>({...d,portfolio:d.portfolio.filter(x=>x.id!==p.id)}))}>삭제</button></div></td>
                  </tr>
                );
              })}
              {!data.portfolio.length&&<tr><td colSpan={12}><div className="empty">포트폴리오가 비어있습니다.</div></td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

export { buildPortfolioNLP, RebalanceCard, DipBuyAlertCard, normalizeStockQuery, PortfolioTab };
