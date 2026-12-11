// TransactionsTab — seasonCore.jsx에서 분리 (탭 화면과 이 탭에서만 쓰는 도우미)
import { guessCategory, parseSmsMessages } from "../smsParser.js";
import { learnFromTransaction, applyToPendingSameMerchant } from "../merchantRules.js";
import { bulkUpdate, bulkDelete } from "../bulkEdit.js";
import { settleIncoming } from "../cancelMatch.js";
import React, { useState, useMemo, useRef, useEffect } from "react";
import { initialLastAutoMonth, fixedTxId } from "../fixedAuto.js";
import { ruleDoneInMonth } from "../recurring.js";
import { installmentMonths } from "../cardBill.js";
import {
  Field,
  InfoTooltip,
  KpiCard,
  clamp,
  fmt,
  monthOf,
  n,
  supabase,
  thisMonthISO,
  todayISO,
  uid,
  useToast,
} from "../seasonCore.jsx";

function FieldHint({ hint }) {
  if(!hint) return null;
  return <div className="field-hint">{hint}</div>;
}

// ─── 한국 금융기관 통합 SMS 자동기입 엔진 ─────────────────────────────────────
function parseCsvText(text, accountNamesIn=[], accountNamesOut=[]) {
  const lines = text.split(/\r?\n/).filter(l=>l.trim());
  if (lines.length < 2) return [];
  const results = [];
  const today = new Date().toISOString().slice(0,10);

  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split(",").map(c=>c.trim().replace(/^"|"$/g,""));
    if (cols.length < 3) continue;

    // 신한은행 포맷: 날짜, 내용, 출금, 입금, 잔액
    // KB포맷: 거래일자, 거래내용, 출금액, 입금액, 잔액
    // 공통: 날짜 컬럼, 내용 컬럼, 출금/입금 컬럼 탐지
    let date = "", content = "", outAmt = 0, inAmt = 0;
    
    // 날짜 탐지 (YYYY.MM.DD or YYYY-MM-DD or YYYYMMDD)
    const dateCol = cols.find(c => /^\d{4}[.\/\-]\d{1,2}[.\/\-]\d{1,2}$/.test(c) || /^\d{8}$/.test(c));
    if (dateCol) {
      date = dateCol.replace(/\./g,"-").replace(/\//g,"-");
      if (/^\d{8}$/.test(dateCol)) date = `${dateCol.slice(0,4)}-${dateCol.slice(4,6)}-${dateCol.slice(6,8)}`;
    }
    if (!date || date < "2020-01-01") continue;

    // 내용 탐지 (한글 2자 이상인 컬럼)
    content = cols.find(c => /[가-힣]{2,}/.test(c) && c.length > 1 && !c.includes(".")) || cols[1] || "";
    content = content.slice(0,40);

    // 금액 탐지 (숫자만 있는 컬럼)
    const numCols = cols.map(c=>Number(c.replace(/,/g,""))).filter(v=>Number.isFinite(v)&&v>=0);
    if (numCols.length >= 2) {
      outAmt = numCols.find(v=>v>0&&v<100000000) || 0;
      inAmt = numCols[1] > 0 ? numCols[1] : 0;
    }

    if (!content || (outAmt === 0 && inAmt === 0)) continue;

    if (outAmt > 0) {
      results.push({
        id: Math.random().toString(36).slice(2), date, type:"지출",
        cat1: guessCategory(content), cat2:"기타", amount:outAmt,
        inAccount:"", outAccount: accountNamesOut[0]||"",
        content, memo:"CSV 가져오기",
      });
    }
    if (inAmt > 0) {
      results.push({
        id: Math.random().toString(36).slice(2), date, type:"수입",
        cat1:"근로소득", cat2:"월급", amount:inAmt,
        inAccount: accountNamesIn[0]||"", outAccount:"",
        content, memo:"CSV 가져오기",
      });
    }
  }
  return results.slice(0, 500); // 최대 500건
}

// ─── SMS/CSV 가져오기 패널 ────────────────────────────────────────────────────
function ImportPanel({ data, update, accountNamesIn, accountNamesOut, onClose }) {
  const [mode, setMode] = React.useState("sms"); // "sms" | "csv"
  const [smsText, setSmsText] = React.useState("");
  const [csvText, setCsvText] = React.useState("");
  const [parsed, setParsed] = React.useState([]);
  const [selected, setSelected] = React.useState(new Set());
  const [done, setDone] = React.useState(false);
  const showToast = useToast();
  const fileRef = React.useRef();

  const handleParse = () => {
    const text = mode === "sms" ? smsText : csvText;
    if (!text.trim()) { showToast("텍스트를 먼저 붙여넣어 주세요.", "warn"); return; }
    const rows = mode === "sms"
      ? parseSmsMessages(text, accountNamesIn, accountNamesOut, { learning: data.settings?.smsLearning })
      : parseCsvText(text, accountNamesIn, accountNamesOut);
    if (!rows.length) { showToast("인식된 거래가 없습니다. 형식을 확인하세요.", "warn"); return; }
    setParsed(rows);
    setSelected(new Set(rows.map(r=>r.id)));
  };

  const handleFileLoad = (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => setCsvText(ev.target.result);
    reader.readAsText(file, "UTF-8");
    e.target.value = "";
  };

  const toggleAll = () => {
    if (selected.size === parsed.length) setSelected(new Set());
    else setSelected(new Set(parsed.map(r=>r.id)));
  };

  const handleImport = () => {
    const toAdd = parsed.filter(r => selected.has(r.id));
    if (!toAdd.length) { showToast("가져올 항목을 선택하세요.", "warn"); return; }
    // 승인취소 문자는 원래 결제를 찾아 함께 지움 (지출·환급 이중 계산 방지)
    const preview = settleIncoming(data.transactions, toAdd);
    update(d => {
      const r = settleIncoming(d.transactions, toAdd);
      const drop = new Set(r.removeIds);
      return { ...d, transactions: [...d.transactions.filter(t => !drop.has(t.id)), ...r.add] };
    });
    const offsetMsg = preview.offsets.length ? ` · 승인취소 ${preview.offsets.length}건은 원래 결제와 함께 지웠어요` : "";
    showToast(`${preview.add.length}건을 가져왔습니다${offsetMsg}.`, "success");
    setDone(true);
    setTimeout(onClose, 1200);
  };

  const typeColor = (type) => type==="수입"?"var(--green)":type==="지출"?"var(--red)":"var(--accent)";

  return (
    <>
      <div className="qa-overlay" onClick={onClose}/>
      <div className="qa-sheet" onClick={e=>e.stopPropagation()} style={{maxHeight:"88vh"}}>
        <div className="qa-handle"/>
        <div className="qa-header">
          <span className="qa-title">📥 거래 가져오기</span>
          <button className="qa-close" onClick={onClose}>✕</button>
        </div>
        <div className="qa-body">
          {/* 탭 선택 */}
          <div className="qa-type-row" style={{marginBottom:14}}>
            <button className={`qa-type-btn ${mode==="sms"?"active-expense":""}`} onClick={()=>{setMode("sms");setParsed([]);}}>
              💬 문자 붙여넣기
            </button>
            <button className={`qa-type-btn ${mode==="csv"?"active-income":""}`} onClick={()=>{setMode("csv");setParsed([]);}}>
              📄 CSV/엑셀
            </button>
          </div>

          {mode==="sms" && (
            <>
              <div style={{fontSize:12,color:"var(--text3)",marginBottom:8,lineHeight:1.6}}>
                카드사·토스·카카오페이 결제 문자를 한꺼번에 복사해서 붙여넣으세요. 국민·신한·우리·하나·농협·기업 등 주요 은행과 카드사, 토스·카카오·네이버·페이코 알림을 통합 인식합니다.
              </div>
              <textarea
                className="qa-input"
                style={{height:120,resize:"vertical",lineHeight:1.5}}
                placeholder={"[신한카드] 5,900원 결제 (스타벅스)\n[KB국민카드] 32,000원 승인 (올리브영)\n카카오페이 12,000원 결제 (배달의민족)"}
                value={smsText}
                onChange={e=>setSmsText(e.target.value)}
              />
            </>
          )}

          {mode==="csv" && (
            <>
              <div style={{fontSize:12,color:"var(--text3)",marginBottom:8,lineHeight:1.6}}>
                은행/카드사 앱 → 거래내역 → 엑셀/CSV 내보내기 후 파일을 열거나 내용을 붙여넣으세요. 신한·KB·하나·우리은행 형식을 지원합니다.
              </div>
              <button className="btn btn-ghost" style={{marginBottom:8,width:"100%"}} onClick={()=>fileRef.current?.click()}>
                📂 CSV 파일 열기
              </button>
              <input ref={fileRef} type="file" accept=".csv,.txt" style={{display:"none"}} onChange={handleFileLoad}/>
              <textarea
                className="qa-input"
                style={{height:90,resize:"vertical",lineHeight:1.5,fontSize:11}}
                placeholder={"거래일자,거래내용,출금액,입금액,잔액\n2025-04-01,스타벅스,5900,,1234567"}
                value={csvText}
                onChange={e=>setCsvText(e.target.value)}
              />
            </>
          )}

          <button className={`qa-save-btn income`} style={{marginTop:10}} onClick={handleParse}>
            {parsed.length ? `다시 분석 (${parsed.length}건 감지됨)` : "거래 분석하기"}
          </button>

          {parsed.length > 0 && (
            <>
              <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",margin:"16px 0 8px"}}>
                <span style={{fontSize:13,fontWeight:700,color:"var(--text)"}}>감지된 거래 {parsed.length}건</span>
                <button className="btn btn-sm btn-ghost" onClick={toggleAll}>
                  {selected.size===parsed.length?"전체 해제":"전체 선택"}
                </button>
              </div>
              <div style={{maxHeight:240,overflowY:"auto",display:"flex",flexDirection:"column",gap:6}}>
                {parsed.map(r=>(
                  <div key={r.id} onClick={()=>setSelected(prev=>{const s=new Set(prev);s.has(r.id)?s.delete(r.id):s.add(r.id);return s;})}
                    style={{display:"flex",alignItems:"center",gap:10,padding:"9px 12px",borderRadius:12,background:selected.has(r.id)?"var(--accent-bg)":"var(--surface2)",border:`1.5px solid ${selected.has(r.id)?"var(--accent)":"transparent"}`,cursor:"pointer",transition:".12s ease"}}>
                    <input type="checkbox" readOnly checked={selected.has(r.id)} style={{accentColor:"var(--accent)",flexShrink:0}}/>
                    <div style={{flex:1,minWidth:0}}>
                      <div style={{fontSize:13,fontWeight:600,color:"var(--text)",overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{r.content}</div>
                      <div style={{fontSize:11,color:"var(--text3)"}}>{r.date} · {r.cat1}</div>
                    </div>
                    <div style={{fontSize:14,fontWeight:700,color:typeColor(r.type),flexShrink:0}}>{r.type==="수입"?"+":"-"}{r.amount.toLocaleString()}원</div>
                  </div>
                ))}
              </div>
              <button
                className={`qa-save-btn ${done?"transfer":"expense"}`}
                style={{marginTop:12}}
                onClick={handleImport}
                disabled={selected.size===0||done}
              >
                {done ? "✓ 가져오기 완료!" : `선택한 ${selected.size}건 가져오기`}
              </button>
            </>
          )}
        </div>
      </div>
    </>
  );
}

function TransactionsTab({ data, update, accountNamesIn, accountNamesOut }) {
  const showToast = useToast();

  const EMPTY={id:"",date:todayISO(),type:"지출",cat1:"",cat2:"",amount:"",inAccount:"",outAccount:"",content:"",memo:""};
  const [form,setForm]=useState(EMPTY);
  const [triedSave,setTriedSave]=useState(false);   // 저장을 한 번 눌러 본 뒤에만 빨간 표시 (처음부터 오류처럼 보이지 않게)
  const [showForm,setShowForm]=useState(true);
  const [showImport,setShowImport]=useState(false);

  // 필터 state
  const [search,setSearch]=useState("");
  const [filterMonth,setFilterMonth]=useState(thisMonthISO());
  const [filterType,setFilterType]=useState("");
  const [filterCat1,setFilterCat1]=useState("");
  const [filterAmountMin,setFilterAmountMin]=useState("");
  const [filterAmountMax,setFilterAmountMax]=useState("");
  const [filterSource,setFilterSource]=useState("");   // "" | "sms"(문자로 들어온 거래) | "review"(확인 필요)
  const [autoFillMonth,setAutoFillMonth]=useState(thisMonthISO());
  const [templateName,setTemplateName]=useState("");

  const txTemplates=Array.isArray(data.settings?.transactionTemplates)?data.settings.transactionTemplates:[];
  const fixedRules=Array.isArray(data.settings?.fixedTransactionRules)?data.settings.fixedTransactionRules:[];
  const cat1Opts=Object.keys(data.categories[form.type]||{});
  const cat2Opts=(data.categories[form.type]||{})[form.cat1]||[];

  // 필터용 대분류 목록
  const filterCat1Opts=useMemo(()=>{
    if(!filterType) return [...new Set(Object.values(data.categories).flatMap(g=>Object.keys(g)))].sort();
    return Object.keys(data.categories[filterType]||{});
  },[filterType,data.categories]);

  // 필터 적용
  const filtered=useMemo(()=>{
    const q=search.trim().toLowerCase();
    const minA = filterAmountMin !== "" ? n(filterAmountMin) * 10000 : null;
    const maxA = filterAmountMax !== "" ? n(filterAmountMax) * 10000 : null;
    return [...data.transactions]
      .filter(t=>{
        if(filterMonth&&monthOf(t.date)!==filterMonth) return false;
        if(filterType&&t.type!==filterType) return false;
        if(filterCat1&&t.cat1!==filterCat1) return false;
        if(minA !== null && n(t.amount) < minA) return false;
        if(maxA !== null && n(t.amount) > maxA) return false;
        if(filterSource==="sms"&&!t.smsImported) return false;
        if(filterSource==="review"&&!t.needsReview) return false;
        if(q){const hay=[t.content,t.memo,t.cat1,t.cat2,t.inAccount,t.outAccount,String(t.amount)].join(" ").toLowerCase();if(!hay.includes(q)) return false;}
        return true;
      })
      .sort((a,b)=>String(b.date).localeCompare(String(a.date)));
  },[data.transactions,filterMonth,filterType,filterCat1,filterAmountMin,filterAmountMax,search,filterSource]);

  // 소계
  const subtotal=useMemo(()=>{
    let income=0,expense=0;
    filtered.forEach(t=>{if(t.type==="수입")income+=n(t.amount);if(t.type==="지출")expense+=n(t.amount);});
    return{income,expense,net:income-expense};
  },[filtered]);

  // ── 페이지네이션
  const TX_PAGE_SIZE = 50;
  const [txPage, setTxPage] = useState(1);
  // 필터 변경 시 1페이지로 리셋
  const prevFilterKey = useRef("");
  const filterKey = `${filterMonth}|${filterType}|${filterCat1}|${search}`;
  if (prevFilterKey.current !== filterKey) { prevFilterKey.current = filterKey; if (txPage !== 1) setTxPage(1); }
  const txTotalPages = Math.max(1, Math.ceil(filtered.length / TX_PAGE_SIZE));
  const pagedFiltered = filtered.slice((txPage - 1) * TX_PAGE_SIZE, txPage * TX_PAGE_SIZE);
  // ── 여러 거래 한꺼번에 수정·삭제
  const [selected,setSelected]=useState(()=>new Set());
  const [bulk,setBulk]=useState({cat1:"",cat2:"",account:""});
  const [bulkDeleteArmed,setBulkDeleteArmed]=useState(false);
  useEffect(()=>{ // 필터를 바꿔 목록에서 사라진 거래는 선택 해제
    const visible=new Set(filtered.map(t=>t.id));
    setSelected(prev=>{const next=new Set([...prev].filter(id=>visible.has(id)));return next.size===prev.size?prev:next;});
  },[filtered]);
  const selectedRows=filtered.filter(t=>selected.has(t.id));
  const selectedTypes=[...new Set(selectedRows.map(t=>t.type))];
  const bulkType=selectedTypes.length===1?selectedTypes[0]:"";
  const bulkCat1Opts=bulkType&&bulkType!=="자산이동"?Object.keys(data.categories[bulkType]||{}):[];
  const bulkCat2Opts=bulkType?((data.categories[bulkType]||{})[bulk.cat1]||[]):[];
  const pageAllSelected=pagedFiltered.length>0&&pagedFiltered.every(t=>selected.has(t.id));
  const toggleOne=(id)=>setSelected(prev=>{const next=new Set(prev);next.has(id)?next.delete(id):next.add(id);return next;});
  const togglePage=()=>setSelected(prev=>{const next=new Set(prev);pagedFiltered.forEach(t=>pageAllSelected?next.delete(t.id):next.add(t.id));return next;});
  const clearBulk=()=>{setSelected(new Set());setBulk({cat1:"",cat2:"",account:""});setBulkDeleteArmed(false);};
  const applyBulk=(patch,label)=>{
    const ids=[...selected];
    const preview=bulkUpdate(data,ids,patch);
    update(d=>bulkUpdate(d,ids,patch).data);
    showToast(`${preview.changed}건 ${label}${preview.skipped?` · 자산이동 ${preview.skipped}건은 계좌를 바꾸지 않았어요`:""}`,"success");
    clearBulk();
  };
  const deleteBulk=()=>{
    if(!bulkDeleteArmed){setBulkDeleteArmed(true);return;}
    const ids=[...selected];
    update(d=>bulkDelete(d,ids).data);
    showToast(`${ids.length}건 삭제했어요`,"success");
    clearBulk();
  };

  const normalizedForm=useMemo(()=>({
    ...form,
    amount:n(form.amount),
    date:String(form.date||"").trim(),
    type:String(form.type||"").trim(),
    cat1:String(form.cat1||"").trim(),
    cat2:String(form.cat2||"").trim(),
    content:String(form.content||"").trim(),
    inAccount:String(form.inAccount||"").trim(),
    outAccount:String(form.outAccount||"").trim(),
  }),[form]);

  const validationMessages=useMemo(()=>{
    const list=[]; const f=normalizedForm;
    const add=(level,title,desc)=>list.push({level,title,desc});
    if(!f.date) add("danger","날짜 누락","거래일자를 입력하세요.");
    if(!f.type) add("danger","구분 누락","수입·지출·자산이동 중 하나를 선택하세요.");
    if(!f.cat1) add("danger","대분류 누락","대분류를 선택하세요.");
    if(!f.cat2) add("danger","소분류 누락","소분류를 선택하세요.");
    if(f.amount<=0) add("danger","금액 오류","금액은 0보다 커야 합니다.");
    if(!f.content) add("danger","내용 누락","검색·분석을 위해 거래 내용을 입력하세요.");
    if(f.type==="수입"&&!f.inAccount) add("danger","입금계좌 누락","수입 거래는 입금계좌가 필요합니다.");
    if(f.type==="지출"&&!f.outAccount) add("danger","출금계좌 누락","지출 거래는 출금계좌가 필요합니다.");
    if(f.type==="자산이동"&&(!f.inAccount||!f.outAccount)) add("danger","이체 계좌 누락","자산이동은 입금계좌와 출금계좌가 모두 필요합니다.");
    if(f.type==="자산이동"&&f.inAccount&&f.outAccount&&f.inAccount===f.outAccount) add("warn","동일 계좌 이동","입금계좌와 출금계좌가 같습니다.");
    if(f.amount>=1000000&&!form.memo) add("warn","고액 거래 메모 권장","100만원 이상 거래는 메모를 남기면 분석 정확도가 좋아집니다.");
    if(f.type==="지출"&&f.cat1==="기타지출") add("info","기타지출 확인","가능하면 구체적인 대분류로 바꾸는 것이 좋습니다.");
    return list;
  },[normalizedForm,form.memo]);
  const canSave=validationMessages.filter(x=>x.level==="danger").length===0;

  const duplicateCandidates=useMemo(()=>{
    const f=normalizedForm;
    if(!f.date||!f.content||f.amount<=0) return [];
    return data.transactions.filter(t=>{
      if(form.id&&t.id===form.id) return false;
      return t.date===f.date&&n(t.amount)===f.amount&&String(t.content||"").trim()===f.content&&t.type===f.type;
    }).slice(0,5);
  },[data.transactions,normalizedForm,form.id]);


  const fieldAlerts=useMemo(()=>{
    const f=normalizedForm;
    const errors={}, warns={};
    if(!f.date) errors.date="거래일자를 입력하세요.";
    if(!f.type) errors.type="수입·지출·자산이동 중 하나를 선택하세요.";
    if(!f.cat1) errors.cat1="대분류를 선택하세요.";
    if(!f.cat2) errors.cat2="소분류를 선택하세요.";
    if(f.amount<=0) errors.amount="금액은 0보다 커야 합니다.";
    if(!f.content) errors.content="검색·분석을 위해 거래 내용을 입력하세요.";
    if(f.type==="수입"&&!f.inAccount) errors.inAccount="수입 거래는 입금계좌가 필요합니다.";
    if(f.type==="지출"&&!f.outAccount) errors.outAccount="지출 거래는 출금계좌가 필요합니다.";
    if(f.type==="자산이동"&&(!f.inAccount||!f.outAccount)) {
      if(!f.inAccount) errors.inAccount="자산이동은 입금계좌가 필요합니다.";
      if(!f.outAccount) errors.outAccount="자산이동은 출금계좌가 필요합니다.";
    }
    if(f.type==="자산이동"&&f.inAccount&&f.outAccount&&f.inAccount===f.outAccount) warns.outAccount="입금계좌와 출금계좌가 같습니다.";
    if(duplicateCandidates.length>0) warns.content="같은 날짜·금액·내용의 거래가 이미 있습니다.";
    if(f.amount>=1000000&&!String(form.memo||"").trim()) warns.memo="100만원 이상 거래는 메모를 남기면 분석 정확도가 좋아집니다.";
    return {errors,warns};
  },[normalizedForm,form.memo,duplicateCandidates.length]);


  const fieldExamples={
    date:"예: 오늘 날짜 또는 거래일",
    type:"수입·지출·자산이동 중 선택",
    cat1:"예: 식비, 교통, 금융소득",
    cat2:"예: 외식, 커피/간식, ETF매수",
    amount:"예: 15000",
    inAccount:"수입 또는 이체 입금 계좌",
    outAccount:"지출 또는 이체 출금 계좌",
    content:"예: 점심식사, 월급, 카드결제",
    memo:"예: 고액 거래 사유, 예외사항"
  };

  const smartSuggestions=useMemo(()=>{
    const tx=(data.transactions||[]).filter(t=>!form.id||t.id!==form.id);
    const f=normalizedForm;
    const pickTop=(arr,key,limit=5)=>{
      const map=new Map();
      arr.forEach(t=>{
        const v=String(t[key]||"").trim();
        if(!v) return;
        map.set(v,(map.get(v)||0)+1);
      });
      return [...map.entries()].sort((a,b)=>b[1]-a[1]).slice(0,limit).map(([value,count])=>({value,count}));
    };
    const sameType=tx.filter(t=>!f.type||t.type===f.type);
    const sameCat1=sameType.filter(t=>!f.cat1||t.cat1===f.cat1);
    const sameCat2=sameCat1.filter(t=>!f.cat2||t.cat2===f.cat2);
    return {
      cat1: pickTop(sameType,"cat1"),
      cat2: pickTop(sameCat1.length?sameCat1:sameType,"cat2"),
      content: pickTop(sameCat2.length?sameCat2:sameCat1.length?sameCat1:sameType,"content",6),
      inAccount: pickTop(sameCat2.length?sameCat2:sameType,"inAccount"),
      outAccount: pickTop(sameCat2.length?sameCat2:sameType,"outAccount"),
      amount: pickTop(sameCat2.length?sameCat2:sameCat1.length?sameCat1:sameType,"amount",5).map(x=>({...x,value:n(x.value)})).filter(x=>x.value>0)
    };
  },[data.transactions,normalizedForm,form.id]);

  const SuggestionChips=({items,onPick,formatter=(v)=>v})=>{
    if(!items||!items.length) return null;
    return (
      <div className="suggestion-chips">
        {items.slice(0,5).map((it,i)=>(
          <button key={`${it.value}-${i}`} type="button" className="suggestion-chip" onClick={()=>onPick(it.value)}>
            {formatter(it.value)}
          </button>
        ))}
      </div>
    );
  };

  const aiSuggestion=useMemo(()=>{
    const tx=(data.transactions||[]).filter(t=>!form.id||t.id!==form.id);
    const f=normalizedForm;
    const score=(t)=>{
      let s=0;
      if(f.type&&t.type===f.type) s+=4;
      if(f.cat1&&t.cat1===f.cat1) s+=6;
      if(f.cat2&&t.cat2===f.cat2) s+=8;
      const content=String(f.content||"").trim();
      if(content&&String(t.content||"").includes(content)) s+=4;
      return s;
    };
    const candidates=tx.map(t=>({t,s:score(t)})).filter(x=>x.s>0).sort((a,b)=>b.s-a.s||String(b.t.date).localeCompare(String(a.t.date))).slice(0,12);
    if(!candidates.length) return null;
    const best=candidates[0].t;
    const sameCat=candidates.filter(x=>x.t.cat1===best.cat1&&x.t.cat2===best.cat2).map(x=>x.t);
    const avgAmount=sameCat.length?Math.round(sameCat.reduce((sum,t)=>sum+n(t.amount),0)/sameCat.length):n(best.amount);
    const mode=(arr)=>{const m=new Map();arr.filter(Boolean).forEach(v=>m.set(v,(m.get(v)||0)+1));return [...m.entries()].sort((a,b)=>b[1]-a[1])[0]?.[0]||"";};
    return {
      type: f.type||best.type||"지출",
      cat1: f.cat1||best.cat1||"",
      cat2: f.cat2||best.cat2||"",
      amount: f.amount>0?f.amount:avgAmount,
      inAccount: f.inAccount||mode(candidates.map(x=>x.t.inAccount))||best.inAccount||"",
      outAccount: f.outAccount||mode(candidates.map(x=>x.t.outAccount))||best.outAccount||"",
      content: f.content||best.content||"",
      memo: form.memo||best.memo||"",
      count:candidates.length,
      basis:best.content||best.cat2||best.cat1||"최근 거래"
    };
  },[data.transactions,normalizedForm,form.id,form.memo]);

  const applyAiSuggestion=()=>{
    if(!aiSuggestion) return;
    setForm({
      ...form,
      type:aiSuggestion.type||form.type,
      cat1:aiSuggestion.cat1||form.cat1,
      cat2:aiSuggestion.cat2||form.cat2,
      amount:aiSuggestion.amount||form.amount,
      inAccount:aiSuggestion.inAccount||form.inAccount,
      outAccount:aiSuggestion.outAccount||form.outAccount,
      content:aiSuggestion.content||form.content,
      memo:aiSuggestion.memo||form.memo
    });
  };

  const validationSummary=useMemo(()=>{
    const tx=data.transactions||[];
    const missing=tx.filter(t=>!t.date||!t.type||!t.cat1||!t.cat2||!t.content||n(t.amount)<=0).length;
    const accountMiss=tx.filter(t=>(t.type==="수입"&&!t.inAccount)||(t.type==="지출"&&!t.outAccount)||(t.type==="자산이동"&&(!t.inAccount||!t.outAccount))).length;
    const keyCount=new Map();
    tx.forEach(t=>{const k=[t.date,t.type,n(t.amount),String(t.content||"").trim()].join("|");keyCount.set(k,(keyCount.get(k)||0)+1);});
    const duplicates=[...keyCount.values()].filter(v=>v>1).reduce((acc,v)=>acc+v,0);
    return {missing,accountMiss,duplicates,total:missing+accountMiss+duplicates};
  },[data.transactions]);

  const activeFilterCount=[filterMonth!==thisMonthISO(),!!filterType,!!filterCat1,!!search.trim(),!!filterAmountMin,!!filterAmountMax,!!filterSource].filter(Boolean).length;
  const resetFilters=()=>{setSearch("");setFilterMonth(thisMonthISO());setFilterType("");setFilterCat1("");setFilterAmountMin("");setFilterAmountMax("");setFilterSource("");};

  const saveTemplate=()=>{
    if(!canSave) return showToast('필수값을 먼저 채워주세요.', 'warn');
    const name=templateName.trim()||form.content||`${form.type} 템플릿`;
    update(d=>({...d,settings:{...d.settings,transactionTemplates:[...(Array.isArray(d.settings.transactionTemplates)?d.settings.transactionTemplates:[]),{id:uid(),name,type:form.type,cat1:form.cat1,cat2:form.cat2,amount:n(form.amount),inAccount:form.inAccount,outAccount:form.outAccount,content:form.content,memo:form.memo}]}}));
    setTemplateName("");
  };
  const applyTemplate=(tpl)=>{if(!tpl)return;setForm({...EMPTY,date:todayISO(),type:tpl.type||"지출",cat1:tpl.cat1||"",cat2:tpl.cat2||"",amount:tpl.amount||"",inAccount:tpl.inAccount||"",outAccount:tpl.outAccount||"",content:tpl.content||tpl.name||"",memo:tpl.memo||""});setShowForm(true);};
  const deleteTemplate=(id)=>update(d=>({...d,settings:{...d.settings,transactionTemplates:(Array.isArray(d.settings.transactionTemplates)?d.settings.transactionTemplates:[]).filter(t=>t.id!==id)}}));
  const addFixedRuleFromForm=()=>{
    if(!canSave) return showToast('필수값을 먼저 채워주세요.', 'warn');
    const day=clamp(Number(String(form.date||todayISO()).slice(8,10))||1,1,28);
    const name=templateName.trim()||form.content||`${form.type} 고정거래`;
    update(d=>({...d,settings:{...d.settings,fixedTransactionRules:[...(Array.isArray(d.settings.fixedTransactionRules)?d.settings.fixedTransactionRules:[]),{id:uid(),name,day,type:form.type,cat1:form.cat1,cat2:form.cat2,amount:n(form.amount),inAccount:form.inAccount,outAccount:form.outAccount,content:form.content,memo:form.memo,active:true,lastAutoMonth:initialLastAutoMonth(day)}]}}));
    setTemplateName("");
  };
  const deleteFixedRule=(id)=>update(d=>({...d,settings:{...d.settings,fixedTransactionRules:(Array.isArray(d.settings.fixedTransactionRules)?d.settings.fixedTransactionRules:[]).filter(r=>r.id!==id)}}));
  const generateFixedTransactions=()=>{
    const month=autoFillMonth||thisMonthISO();
    const active=fixedRules.filter(r=>r.active!==false);
    if(!active.length) return showToast('등록된 고정거래가 없습니다.', 'warn');
    // 이미 있는 거래(자동 생성·문자·직접 입력)는 건너뜀. 건수는 화면의 현재 데이터로 미리 계산
    const plan=(txs)=>active.filter(r=>{
      const date=`${month}-${String(clamp(n(r.day)||1,1,28)).padStart(2,"0")}`;
      return !(ruleDoneInMonth(r,txs,month)||txs.some(t=>t.date===date&&t.type===r.type&&n(t.amount)===n(r.amount)&&String(t.content||"").trim()===String(r.content||r.name||"").trim()));
    });
    const added=plan(data.transactions||[]).length, skipped=active.length-added;
    update(d=>({...d,transactions:[...d.transactions,...plan(d.transactions).map(r=>({id:fixedTxId(r.id,month),date:`${month}-${String(clamp(n(r.day)||1,1,28)).padStart(2,"0")}`,type:r.type,cat1:r.cat1,cat2:r.cat2,amount:n(r.amount),inAccount:r.inAccount||"",outAccount:r.outAccount||"",content:r.content||r.name,memo:r.memo||"",fixedRuleId:r.id}))]}));
    showToast(`${month} 고정거래 생성 완료 · 추가 ${added}건 / 이미 있음 ${skipped}건`);
  };

  const save=()=>{
    if(!canSave) { setTriedSave(true); setTimeout(()=>document.querySelector(".form-grid .field-has-error")?.scrollIntoView({block:"center",behavior:"smooth"}),50); return showToast(validationMessages.filter(x=>x.level === 'danger').map(x=>x.title).join(' · '), 'warn'); }
    if(duplicateCandidates.length>0) {
      // 중복 감지 - 경고 토스트로 알림, 사용자가 다시 저장 버튼 누르면 통과
      if(!form.__duplicateConfirmed) {
        showToast("중복 거래가 감지되었습니다. 다시 저장하면 반영됩니다.", "warn");
        setForm(f=>({...f, __duplicateConfirmed:true}));
        return;
      }
    }
    const isNew = !form.id;
    // 화면에 보일 안내용으로 미리 계산 (실제 반영은 아래 update 안에서 같은 함수로)
    let sameMerchantUpdated=0;
    if(form.id){
      const b=data.transactions.find(t=>t.id===form.id);
      const lr=b?learnFromTransaction(data.settings?.smsLearning,b,{...form,amount:n(form.amount)}):null;
      if(lr&&lr!==data.settings?.smsLearning) sameMerchantUpdated=applyToPendingSameMerchant(data.transactions,{...form},lr,(data.accounts||[]).filter(a=>a.active).map(a=>a.name)).updated;
    }
    update(d=>{
      const row={...form,amount:n(form.amount),id:form.id||uid(),...(form.needsReview?{needsReview:false,accountGuessed:false}:{})};   // 사용자가 확인·저장하면 '확인 필요' 해제
      delete row.__duplicateConfirmed;
      let list=form.id?d.transactions.map(t=>t.id===form.id?row:t):[...d.transactions,row];
      // 문자로 들어온 거래를 고치면 분류·계좌를 기억 → 같은 가게의 '확인 필요' 거래와 다음 문자에 적용
      const before=form.id?d.transactions.find(t=>t.id===form.id):null;
      const learning=before?learnFromTransaction(d.settings?.smsLearning,before,row):d.settings?.smsLearning;
      let settings=d.settings;
      if(learning!==d.settings?.smsLearning){
        settings={...d.settings,smsLearning:learning};
        const r=applyToPendingSameMerchant(list,row,learning,(d.accounts||[]).filter(a=>a.active).map(a=>a.name));
        list=r.transactions;
      }
      if(isNew){
        const newCount=list.length;
        const MILESTONES={1:"🎉 첫 거래가 기록됐어요! 앞으로도 꾸준히 입력해봐요",10:"✨ 거래 10건 달성! 재무 습관이 만들어지고 있어요",50:"🔥 거래 50건! 이제 패턴이 보이기 시작할 거예요",100:"💪 거래 100건 달성! 재무관리 완전 정착했네요",300:"🏆 거래 300건! 시즌 파이낸스 헤비유저 인증"};
        const msg=MILESTONES[newCount];
        if(msg&&!localStorage.getItem(`season-tx-ms-${newCount}`)){
          setTimeout(()=>showToast(msg,"success",4000),200);
          localStorage.setItem(`season-tx-ms-${newCount}`,"1");
        }
      }
      return {...d,settings,transactions:list};
    });
    if(sameMerchantUpdated>0) setTimeout(()=>showToast(`같은 가게 거래 ${sameMerchantUpdated}건에도 같은 분류를 적용했어요`,"success"),100);
    setForm(EMPTY); setTriedSave(false);
  };
  const remove=(id)=>update(d=>({...d,transactions:d.transactions.filter(t=>t.id!==id)}));
  const edit=(t)=>{setForm({...t});setShowForm(true);};

  // 검색 하이라이트
  const Hl=({text=""})=>{
    if(!search.trim()||!text) return <>{text}</>;
    const q=search.trim(),idx=text.toLowerCase().indexOf(q.toLowerCase());
    if(idx===-1) return <>{text}</>;
    return <>{text.slice(0,idx)}<mark style={{background:"rgba(108,125,255,.28)",color:"var(--accent2)",borderRadius:3,padding:"0 1px"}}>{text.slice(idx,idx+q.length)}</mark>{text.slice(idx+q.length)}</>;
  };

  const inpS={width:"100%",padding:"10px 13px",border:"1px solid var(--border2)",borderRadius:10,background:"var(--surface2)",color:"var(--text)",fontSize:13,outline:"none",fontFamily:"inherit"};

  return (
    <div className="stack">
      {showImport&&<ImportPanel data={data} update={update} accountNamesIn={accountNamesIn} accountNamesOut={accountNamesOut} onClose={()=>setShowImport(false)}/>}
      {validationSummary.total>0&&(
        <div className="kpi-grid">
          <KpiCard label="입력 검증 이슈" value={validationSummary.total} unit="건" tone="red"/>
          <KpiCard label="필수값 누락" value={validationSummary.missing} unit="건"/>
          <KpiCard label="계좌 누락" value={validationSummary.accountMiss} unit="건"/>
          <KpiCard label="중복 의심" value={validationSummary.duplicates} unit="건"/>
        </div>
      )}
      <div className="card">
        <div className="card-title">
          <h3>{form.id?"거래 수정":"입력센터"} <span style={{fontSize:12,fontWeight:400,color:"var(--text3)",marginLeft:6}}>자동 검증 · 템플릿 · 고정거래</span></h3>
          <div style={{display:"flex",gap:8}}>
            <button className="btn btn-sm btn-ghost" onClick={()=>setShowImport(true)}>📥 문자/CSV 가져오기</button>
            <label style={{display:"inline-flex",alignItems:"center",gap:4,padding:"3px 10px",borderRadius:8,border:"1px solid var(--border)",background:"var(--surface2)",color:"var(--text2)",fontSize:12,fontWeight:600,cursor:"pointer"}} title="영수증 사진으로 자동 입력">
              📷 영수증 OCR
              <input type="file" accept="image/*" capture="environment" style={{display:"none"}} onChange={async(e)=>{
                const file=e.target.files?.[0]; e.target.value=""; if(!file)return;
                // 영수증 OCR은 비용이 드는 기능이라 로그인 사용자만 사용 (서버에서 하루 한도 적용)
                const {data:{session:ocrSession}={}}=supabase?await supabase.auth.getSession():{data:{}};
                const ocrToken=ocrSession?.access_token;
                if(!ocrToken){showToast("영수증 OCR은 로그인 후 사용할 수 있습니다.","warn");return;}
                try{
                  showToast("영수증 분석 중...","info");
                  // 업로드 전 이미지 축소 (긴 변 1600px, JPEG) — 전송 용량·속도 개선
                  const dataUrl=await new Promise((resolve,reject)=>{
                    const img=new Image(); const url=URL.createObjectURL(file);
                    img.onload=()=>{
                      const scale=Math.min(1,1600/Math.max(img.width,img.height));
                      const c=document.createElement("canvas");
                      c.width=Math.round(img.width*scale); c.height=Math.round(img.height*scale);
                      c.getContext("2d").drawImage(img,0,0,c.width,c.height);
                      URL.revokeObjectURL(url); resolve(c.toDataURL("image/jpeg",0.85));
                    };
                    img.onerror=()=>{URL.revokeObjectURL(url);reject(new Error("이미지를 읽을 수 없습니다"));};
                    img.src=url;
                  });
                  const res=await fetch("/api/ocr",{method:"POST",headers:{"Content-Type":"application/json","Authorization":`Bearer ${ocrToken}`},
                    body:JSON.stringify({image:dataUrl.split(",")[1],mediaType:"image/jpeg",today:todayISO()})});
                  const j=await res.json().catch(()=>({}));
                  if(!res.ok||!j.ok) throw new Error(j.error||`서버 오류 ${res.status}`);
                  const p=j.item;
                  if(p.amount>0){
                    setForm(f=>({...f,type:"지출",date:p.date,amount:String(p.amount),content:p.content||f.content,cat1:p.cat1,cat2:"",memo:p.memo||""}));
                    setShowForm(true);
                    showToast(`인식 완료: ${p.content} ${fmt(p.amount)}원 — 소분류·계좌 확인 후 저장하세요${j.quota?` (오늘 ${j.quota.used}/${j.quota.limit}회 사용)`:""}`,"success");
                  } else {
                    showToast("금액을 인식하지 못했습니다. 직접 입력해주세요.","warn");
                  }
                }catch(err){
                  showToast("영수증 분석 실패: "+err.message,"error");
                }
              }}/>
            </label>
            <button onClick={()=>setShowForm(v=>!v)} style={{background:"none",border:"none",cursor:"pointer",color:"var(--text3)",fontSize:12,padding:"2px 6px"}}>{showForm?"▲ 접기":"▼ 펼치기"}</button>
          </div>
        </div>
        {showForm&&(
          <>
            <div className="form-grid">
              <Field label="날짜" error={(triedSave?fieldAlerts.errors:{}).date}>
                <input type="date" value={form.date} onChange={e=>setForm({...form,date:e.target.value})}/>
                <FieldHint hint={fieldExamples.date}/>
              </Field>
              <Field label="구분" error={(triedSave?fieldAlerts.errors:{}).type}>
                <select value={form.type} onChange={e=>setForm({...form,type:e.target.value,cat1:"",cat2:""})}><option>수입</option><option>지출</option><option>자산이동</option></select>
                <FieldHint hint={fieldExamples.type}/>
              </Field>
              <Field label="대분류" error={(triedSave?fieldAlerts.errors:{}).cat1}>
                <select value={form.cat1} onChange={e=>setForm({...form,cat1:e.target.value,cat2:""})}><option value="">선택</option>{cat1Opts.map(x=><option key={x}>{x}</option>)}</select>
                <SuggestionChips items={smartSuggestions.cat1} onPick={(v)=>setForm({...form,cat1:v,cat2:""})}/>
                <FieldHint hint={fieldExamples.cat1}/>
              </Field>
              <Field label="소분류" error={(triedSave?fieldAlerts.errors:{}).cat2}>
                <select value={form.cat2} onChange={e=>setForm({...form,cat2:e.target.value})}><option value="">선택</option>{cat2Opts.map(x=><option key={x}>{x}</option>)}</select>
                <SuggestionChips items={smartSuggestions.cat2} onPick={(v)=>setForm({...form,cat2:v})}/>
                <FieldHint hint={fieldExamples.cat2}/>
              </Field>
              <Field label="금액" error={(triedSave?fieldAlerts.errors:{}).amount}>
                <input value={form.amount} onChange={e=>setForm({...form,amount:e.target.value})} placeholder="0"/>
                <SuggestionChips items={smartSuggestions.amount} onPick={(v)=>setForm({...form,amount:v})} formatter={(v)=>`${fmt(v)}원`}/>
                <FieldHint hint={fieldExamples.amount}/>
              </Field>
              <Field label="입금계좌" error={(triedSave?fieldAlerts.errors:{}).inAccount}>
                <select value={form.inAccount} onChange={e=>setForm({...form,inAccount:e.target.value})}><option value="">선택</option>{accountNamesIn.map(x=><option key={x}>{x}</option>)}</select>
                <SuggestionChips items={smartSuggestions.inAccount} onPick={(v)=>setForm({...form,inAccount:v})}/>
                <FieldHint hint={fieldExamples.inAccount}/>
              </Field>
              <Field label="출금계좌" error={(triedSave?fieldAlerts.errors:{}).outAccount} warn={fieldAlerts.warns.outAccount}>
                <select value={form.outAccount} onChange={e=>setForm({...form,outAccount:e.target.value})}><option value="">선택</option>{accountNamesOut.map(x=><option key={x}>{x}</option>)}</select>
                <SuggestionChips items={smartSuggestions.outAccount} onPick={(v)=>setForm({...form,outAccount:v})}/>
                <FieldHint hint={fieldExamples.outAccount}/>
              </Field>
              {form.type==="지출"&&(data.accounts||[]).some(a=>a.name===form.outAccount&&a.type==="카드")&&<Field label="할부">
                <select aria-label="할부 개월" value={form.installmentMonths??(installmentMonths(form)>1?installmentMonths(form):1)} onChange={e=>setForm({...form,installmentMonths:Number(e.target.value)})}>
                  <option value={1}>일시불</option>
                  {[2,3,4,5,6,7,8,9,10,11,12,18,24,36].map(m=><option key={m} value={m}>{m}개월</option>)}
                </select>
              </Field>}
              <Field label="내용" error={(triedSave?fieldAlerts.errors:{}).content} warn={fieldAlerts.warns.content}>
                <input value={form.content} onChange={e=>setForm({...form,content:e.target.value})} placeholder="내용 입력"/>
                <SuggestionChips items={smartSuggestions.content} onPick={(v)=>setForm({...form,content:v})}/>
                <FieldHint hint={fieldExamples.content}/>
              </Field>
            </div>
            <div style={{marginTop:10}}><Field label="메모" warn={fieldAlerts.warns.memo}>
                <textarea value={form.memo} onChange={e=>setForm({...form,memo:e.target.value})} placeholder="고액 거래, 예외 거래, 카드 결제 예정 등 참고사항"/>
                <FieldHint hint={fieldExamples.memo}/>
              </Field></div>
            <div className="input-status-row">
              <div className="input-status-left">
                <span className="input-status-caption">입력 상태</span>
                <InfoTooltip
                  label={canSave ? "저장 가능" : "확인 필요"}
                  tone={canSave ? "ok" : "danger"}
                  message={canSave ? "필수 검증을 통과했습니다." : "필수 입력값을 채워야 저장됩니다. 느낌표가 표시된 항목을 확인하세요."}
                />
                <InfoTooltip
                  label={duplicateCandidates.length ? `중복 ${duplicateCandidates.length}` : "중복 없음"}
                  tone={duplicateCandidates.length ? "warn" : "info"}
                  message={duplicateCandidates.length ? "같은 날짜·금액·내용의 거래가 이미 있습니다. 저장 전 확인하세요." : "같은 날짜·금액·내용 기준으로 중복 의심 거래가 없습니다."}
                />
              </div>
              <div className="input-status-right">
                <InfoTooltip
                  label="도움말"
                  tone="info"
                  message="각 입력칸 옆 느낌표 또는 상태 배지를 올리면 필요한 안내가 표시됩니다."
                />
              </div>
            </div>

            {aiSuggestion&&(
              <div className="ai-suggest-card">
                <div>
                  <div className="ai-suggest-title">🤖 AI 입력 추천</div>
                  <div className="ai-suggest-desc">과거 유사 거래 {aiSuggestion.count}건을 기준으로 금액·계좌·분류를 추천합니다.</div>
                  <div className="ai-chip-row">
                    {aiSuggestion.cat1&&<span className="ai-chip">대분류 {aiSuggestion.cat1}</span>}
                    {aiSuggestion.cat2&&<span className="ai-chip">소분류 {aiSuggestion.cat2}</span>}
                    {aiSuggestion.amount>0&&<span className="ai-chip">금액 {fmt(aiSuggestion.amount)}원</span>}
                    {(aiSuggestion.outAccount||aiSuggestion.inAccount)&&<span className="ai-chip">계좌 {aiSuggestion.outAccount||aiSuggestion.inAccount}</span>}
                  </div>
                </div>
                <button className="btn btn-sm btn-primary" onClick={applyAiSuggestion}>추천 적용</button>
              </div>
            )}

            <div className="form-actions">
              <button className="btn btn-primary" onClick={save}>{form.id?"수정 저장":"거래 저장"}</button>
              <button className="btn btn-ghost" onClick={()=>setForm(EMPTY)}>초기화</button>
              <button className="btn btn-success" onClick={saveTemplate}>현재 입력값 템플릿 저장</button>
              <button className="btn btn-ghost" onClick={addFixedRuleFromForm}>고정거래 등록</button>
            </div>
            <div style={{marginTop:10,maxWidth:320}}><Field label="템플릿/고정거래 이름"><input value={templateName} onChange={e=>setTemplateName(e.target.value)} placeholder="예: 월급, 통신비, 보험료"/></Field></div>
          </>
        )}
      </div>

      <div className="g2">
        <div className="card">
          <div className="card-title"><h3>빠른 입력 템플릿</h3></div>
          {txTemplates.length?(
            <div className="table-wrap">
              <table><thead><tr><th>이름</th><th>구분</th><th className="td-right">금액</th><th>작업</th></tr></thead><tbody>
                {txTemplates.map(t=><tr key={t.id}><td className="td-name">{t.name}</td><td>{t.type}</td><td className="td-right td-mono">{fmt(t.amount)}</td><td><div className="row"><button className="btn btn-sm btn-ghost" onClick={()=>applyTemplate(t)}>적용</button><button className="btn btn-sm btn-danger" onClick={()=>deleteTemplate(t.id)}>삭제</button></div></td></tr>)}
              </tbody></table>
            </div>
          ):<div className="empty">자주 쓰는 입력값을 템플릿으로 저장하면 원클릭 입력이 가능합니다.</div>}
        </div>
        <div className="card">
          <div className="card-title"><h3>고정거래 자동 생성</h3></div>
          <div className="form-grid-3" style={{gridTemplateColumns:"1fr auto auto",alignItems:"end"}}>
            <Field label="생성 월"><input type="month" value={autoFillMonth} onChange={e=>setAutoFillMonth(e.target.value)}/></Field>
            <button className="btn btn-primary" onClick={generateFixedTransactions}>해당 월 생성</button>
            <span className="badge badge-muted">등록 {fixedRules.length}건</span>
          </div>
          <label style={{display:"flex",alignItems:"center",gap:8,marginTop:12,fontSize:13,cursor:"pointer"}}>
            <input type="checkbox" checked={data.settings?.autoGenerateFixed!==false} onChange={e=>update(d=>({...d,settings:{...d.settings,autoGenerateFixed:e.target.checked}}))}/>
            <span><b>매월 자동 생성</b> <span style={{color:"var(--text3)"}}>— 지정일이 지나면 앱을 열 때 자동으로 추가 (놓친 달은 최근 3개월까지)</span></span>
          </label>
          <div style={{marginTop:14}}>
            {fixedRules.length?fixedRules.map(r=><div key={r.id} className="stat-row"><span>{String(r.day).padStart(2,"0")}일 · {r.name}{r.skipAuto?<span style={{fontSize:11,color:"var(--text3)",marginLeft:6}}>문자로 기록 · 자동 생성 안 함</span>:r.lastAutoMonth&&<span style={{fontSize:11,color:"var(--text3)",marginLeft:6}}>마지막 생성 {r.lastAutoMonth}</span>}</span><span className="row"><span className="stat-value">{fmt(r.amount)}원</span><button className="btn btn-sm btn-danger" onClick={()=>deleteFixedRule(r.id)}>삭제</button></span></div>):<div className="empty">월급, 보험료, 통신비처럼 반복되는 거래를 고정거래로 등록하세요.</div>}
          </div>
        </div>
      </div>

      <div className="card">
        <div className="card-title">
          <h3>거래 목록 <span style={{fontSize:12,fontWeight:400,color:"var(--text3)",marginLeft:6}}>전체 {data.transactions.length}건 중 {filtered.length}건</span></h3>
          <div style={{display:"flex",alignItems:"center",gap:6}}>
            {activeFilterCount>0&&(
              <div style={{display:"flex",alignItems:"center",gap:6}}>
                <span style={{display:"inline-flex",alignItems:"center",padding:"3px 9px",borderRadius:99,background:"var(--accent-bg)",color:"var(--accent)",fontSize:11,fontWeight:600}}>필터 {activeFilterCount}개 적용</span>
                <button onClick={resetFilters} style={{display:"inline-flex",alignItems:"center",gap:4,padding:"4px 10px",borderRadius:99,border:"none",cursor:"pointer",background:"var(--surface3)",color:"var(--text2)",fontSize:11,fontWeight:600}}>✕ 초기화</button>
              </div>
            )}
            <button onClick={()=>{
              const header="날짜,구분,대분류,소분류,금액,입금계좌,출금계좌,내용,메모";
              const rows=filtered.map(t=>[t.date,t.type,t.cat1,t.cat2,n(t.amount),t.inAccount||"",t.outAccount||"",String(t.content||"").replace(/,/g,"，"),String(t.memo||"").replace(/,/g,"，")].join(","));
              const csv="\uFEFF"+[header,...rows].join("\n");
              const blob=new Blob([csv],{type:"text/csv;charset=utf-8"});
              const url=URL.createObjectURL(blob);
              const a=document.createElement("a");
              a.href=url;a.download=`season_transactions_${filterMonth||"all"}_${filtered.length}건.csv`;
              document.body.appendChild(a);a.click();
              setTimeout(()=>{URL.revokeObjectURL(url);document.body.removeChild(a);},500);
            }} style={{display:"inline-flex",alignItems:"center",gap:4,padding:"4px 12px",borderRadius:8,border:"1px solid var(--border)",background:"var(--surface2)",color:"var(--text2)",fontSize:11,fontWeight:600,cursor:"pointer",whiteSpace:"nowrap"}}>
              ⬇ CSV 내보내기
            </button>
          </div>
        </div>

        {(()=>{
          const month=filterMonth||thisMonthISO();
          const smsTx=data.transactions.filter(t=>t.smsImported&&String(t.date||"").startsWith(month));
          const review=data.transactions.filter(t=>t.needsReview);
          if(!smsTx.length&&!review.length) return null;
          const chip=(on)=>({display:"inline-flex",alignItems:"center",gap:4,padding:"5px 12px",borderRadius:99,fontSize:12,fontWeight:600,cursor:"pointer",border:`1px solid ${on?"var(--accent)":"var(--border)"}`,background:on?"var(--accent-bg)":"var(--surface2)",color:on?"var(--accent)":"var(--text2)"});
          return (
            <div style={{display:"flex",alignItems:"center",gap:8,flexWrap:"wrap",marginBottom:10,padding:"10px 12px",borderRadius:12,background:"var(--surface2)",border:"1px solid var(--border)"}}>
              <span style={{fontSize:13}}>📩 <b>문자로 들어온 거래</b> {month.slice(5)}월 {smsTx.length}건 · {fmt(smsTx.filter(t=>t.type==="지출").reduce((a,t)=>a+n(t.amount),0))}원</span>
              <span style={{flex:1}}/>
              <button style={chip(filterSource==="sms")} onClick={()=>setFilterSource(v=>v==="sms"?"":"sms")}>문자 거래만 보기</button>
              {review.length>0&&<button style={{...chip(filterSource==="review"),...(filterSource==="review"?{}:{borderColor:"var(--amber)",color:"var(--amber)"})}} onClick={()=>setFilterSource(v=>v==="review"?"":"review")}>⚠ 확인 필요 {review.length}건</button>}
            </div>
          );
        })()}

        {/* 검색 + 월 */}
        <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:10,marginBottom:10}}>
          <div style={{position:"relative"}}>
            <span style={{position:"absolute",left:12,top:"50%",transform:"translateY(-50%)",fontSize:13,color:"var(--text3)",pointerEvents:"none"}}>🔍</span>
            <input style={{...inpS,paddingLeft:34}} placeholder="내용·메모·카테고리·금액 검색..." value={search} onChange={e=>setSearch(e.target.value)} autoComplete="off"/>
            {search&&<button onClick={()=>setSearch("")} style={{position:"absolute",right:10,top:"50%",transform:"translateY(-50%)",background:"none",border:"none",cursor:"pointer",color:"var(--text3)",fontSize:14,lineHeight:1}}>✕</button>}
          </div>
          <input type="month" aria-label="조회 월" style={inpS} value={filterMonth} onChange={e=>setFilterMonth(e.target.value)}/>
        </div>

        {/* 구분 + 대분류 + 금액 범위 */}
        <div style={{display:"grid",gridTemplateColumns:"1fr 1fr 1fr 1fr auto",gap:8,marginBottom:14,alignItems:"center"}}>
          <select aria-label="거래 종류로 거르기" style={inpS} value={filterType} onChange={e=>{setFilterType(e.target.value);setFilterCat1("");}}>
            <option value="">전체 구분</option><option>수입</option><option>지출</option><option>자산이동</option>
          </select>
          <select aria-label="대분류로 거르기" style={inpS} value={filterCat1} onChange={e=>setFilterCat1(e.target.value)}>
            <option value="">전체 대분류</option>{filterCat1Opts.map(x=><option key={x}>{x}</option>)}
          </select>
          <div style={{position:"relative"}}>
            <input type="number" style={{...inpS,paddingRight:28}} placeholder="최소 금액(만)" value={filterAmountMin} onChange={e=>setFilterAmountMin(e.target.value)} min={0}/>
            <span style={{position:"absolute",right:8,top:"50%",transform:"translateY(-50%)",fontSize:10,color:"var(--text3)",pointerEvents:"none"}}>만원~</span>
          </div>
          <div style={{position:"relative"}}>
            <input type="number" style={{...inpS,paddingRight:28}} placeholder="최대 금액(만)" value={filterAmountMax} onChange={e=>setFilterAmountMax(e.target.value)} min={0}/>
            <span style={{position:"absolute",right:8,top:"50%",transform:"translateY(-50%)",fontSize:10,color:"var(--text3)",pointerEvents:"none"}}>만원</span>
          </div>
          {activeFilterCount>0
            ?<button onClick={resetFilters} style={{padding:"9px 14px",borderRadius:10,border:"1px solid var(--border)",background:"var(--surface2)",color:"var(--text2)",fontSize:12,cursor:"pointer",whiteSpace:"nowrap",fontFamily:"inherit"}}>초기화</button>
            :<span style={{fontSize:11,color:"var(--text3)",whiteSpace:"nowrap"}}>필터 없음</span>
          }
        </div>

        {/* 소계 바 */}
        {filtered.length>0&&(
          <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",padding:"10px 14px",background:"var(--surface2)",borderRadius:10,marginBottom:14,flexWrap:"wrap",gap:8}}>
            <div style={{display:"flex",gap:20,flexWrap:"wrap"}}>
              {[["수입","var(--green)","+"+fmt(subtotal.income)],["지출","var(--red)","−"+fmt(subtotal.expense)],["순수입",subtotal.net>=0?"var(--green)":"var(--red)",(subtotal.net>=0?"+":"−")+fmt(Math.abs(subtotal.net))]].map(([label,color,val])=>(
                <span key={label} style={{display:"flex",alignItems:"center",gap:6,fontSize:12}}>
                  <span style={{width:7,height:7,borderRadius:"50%",background:color,display:"inline-block"}}/>
                  <span style={{color:"var(--text3)"}}>{label}</span>
                  <span style={{color,fontVariantNumeric:"tabular-nums",fontWeight:700}}>{val}</span>
                </span>
              ))}
            </div>
            <span style={{fontSize:11,color:"var(--text3)"}}>{filtered.length}건 합계</span>
          </div>
        )}

        {selected.size>0&&(
          <div className="card bulk-bar" role="toolbar" aria-label="선택한 거래 일괄 작업" style={{position:"sticky",top:8,zIndex:5,padding:"10px 12px",marginBottom:10,display:"flex",flexWrap:"wrap",gap:8,alignItems:"center",border:"1px solid var(--accent)"}}>
            <strong style={{fontSize:13}}>{selected.size}건 선택</strong>
            {bulkCat1Opts.length>0?(
              <>
                <select style={{width:"auto",minWidth:96}} aria-label="바꿀 대분류" value={bulk.cat1} onChange={e=>setBulk({...bulk,cat1:e.target.value,cat2:""})}><option value="">대분류</option>{bulkCat1Opts.map(c=><option key={c} value={c}>{c}</option>)}</select>
                <select style={{width:"auto",minWidth:96}} aria-label="바꿀 소분류" value={bulk.cat2} onChange={e=>setBulk({...bulk,cat2:e.target.value})}><option value="">소분류</option>{bulkCat2Opts.map(c=><option key={c} value={c}>{c}</option>)}</select>
                <button className="btn btn-sm btn-primary" disabled={!bulk.cat1} onClick={()=>applyBulk({cat1:bulk.cat1,cat2:bulk.cat2},"분류를 바꿨어요")}>분류 바꾸기</button>
              </>
            ):<span style={{fontSize:11,color:"var(--text3)"}}>{selectedTypes.length>1?"분류는 같은 구분(지출/수입)끼리만 바꿀 수 있어요":""}</span>}
            <select style={{width:"auto",minWidth:96}} aria-label="바꿀 계좌" value={bulk.account} onChange={e=>setBulk({...bulk,account:e.target.value})}><option value="">계좌</option>{data.accounts.filter(a=>a.active).map(a=><option key={a.id||a.name} value={a.name}>{a.name}</option>)}</select>
            <button className="btn btn-sm btn-primary" disabled={!bulk.account} onClick={()=>applyBulk({account:bulk.account},"계좌를 바꿨어요")}>계좌 바꾸기</button>
            {selectedRows.some(t=>t.needsReview)&&<button className="btn btn-sm btn-ghost" onClick={()=>applyBulk({markReviewed:true},"확인 완료")}>확인 완료</button>}
            <button className="btn btn-sm btn-danger" onClick={deleteBulk}>{bulkDeleteArmed?`한 번 더 누르면 ${selected.size}건 삭제`:"삭제"}</button>
            <button className="btn btn-sm btn-ghost" onClick={clearBulk}>선택 해제</button>
          </div>
        )}
        <div className="table-wrap">
          <table>
            <thead><tr><th style={{width:28}}><input type="checkbox" style={{width:16,height:16,minWidth:16,padding:0,margin:0,border:"none",background:"none",boxShadow:"none",accentColor:"var(--accent)",cursor:"pointer"}} aria-label="이 페이지 모두 선택" checked={pageAllSelected} onChange={togglePage}/></th><th>날짜</th><th>구분</th><th>대분류</th><th>소분류</th><th className="td-right">금액</th><th>입금계좌</th><th>출금계좌</th><th>내용</th><th>작업</th></tr></thead>
            <tbody>
              {pagedFiltered.map(t=>(
                <tr key={t.id} style={selected.has(t.id)?{background:"var(--accent-bg)"}:undefined}>
                  <td><input type="checkbox" style={{width:16,height:16,minWidth:16,padding:0,margin:0,border:"none",background:"none",boxShadow:"none",accentColor:"var(--accent)",cursor:"pointer"}} aria-label={`${t.date} ${t.content||""} 선택`} checked={selected.has(t.id)} onChange={()=>toggleOne(t.id)}/></td>
                  <td>{t.date}</td>
                  <td><span className={`badge ${t.type==="수입"?"badge-green":t.type==="지출"?"badge-red":"badge-muted"}`}>{t.type}</span></td>
                  <td className="td-name">{t.cat1}</td><td>{t.cat2}</td>
                  <td className="td-right td-mono" style={{color:t.type==="수입"?"var(--green)":t.type==="지출"?"var(--red)":"inherit"}}>{fmt(t.amount)}</td>
                  <td>{t.inAccount}</td><td>{t.outAccount}</td>
                  <td style={{maxWidth:160,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>
                    {t.smsImported&&<span title="문자로 자동 입력된 거래" style={{marginRight:4}}>📩</span>}
                    <Hl text={t.content}/>
                    {t.addedBy&&<span title="가족이 함께 보는 가계부에서 입력한 거래" style={{marginLeft:6,fontSize:10,fontWeight:700,padding:"1px 6px",borderRadius:99,background:"var(--accent-bg)",color:"var(--accent)"}}>👪 {t.addedByLabel||"가족"}</span>}
                    {t.needsReview&&<span title="카테고리나 계좌를 확인하고 '수정'에서 저장하면 사라집니다" style={{marginLeft:6,fontSize:10,fontWeight:700,padding:"1px 6px",borderRadius:99,background:"rgba(240,180,41,.15)",color:"var(--amber)"}}>확인 필요</span>}
                    {t.memo&&<div style={{fontSize:11,color:"var(--text3)",marginTop:2}}><Hl text={t.memo}/></div>}
                  </td>
                  <td>
                    <div className="row">
                      <button className="btn btn-sm btn-ghost" onClick={()=>edit(t)}>수정</button>
                      <button className="btn btn-sm btn-danger" onClick={()=>remove(t.id)}>삭제</button>
                    </div>
                  </td>
                </tr>
              ))}
              {!filtered.length&&<tr><td colSpan={10}><div className="empty" style={{padding:"32px 16px"}}>
                {data.transactions.length===0 ? (
                  <div style={{textAlign:"center"}}>
                    <div style={{fontSize:32,marginBottom:10}}>📝</div>
                    <div style={{fontSize:14,fontWeight:700,color:"var(--text)",marginBottom:6}}>아직 거래내역이 없어요</div>
                    <div style={{fontSize:12,color:"var(--text3)",lineHeight:1.6,marginBottom:14}}>위 입력창에서 첫 거래를 기록하거나,<br/>오른쪽 아래 <strong style={{color:"var(--accent)"}}>+</strong> 버튼을 눌러보세요</div>
                    <div style={{fontSize:11,color:"var(--text3)"}}>💡 팁: SMS 가져오기로 카드·계좌 문자를 한 번에 불러올 수 있어요</div>
                  </div>
                ) : "검색 결과가 없습니다. 필터를 조정해보세요."}</div></td></tr>}
            </tbody>
          </table>
        </div>
        {filtered.length>0&&(
          <div style={{marginTop:10,display:"flex",alignItems:"center",justifyContent:"space-between",flexWrap:"wrap",gap:8}}>
            <span style={{fontSize:11,color:"var(--text3)"}}>{filterMonth||"전체 기간"} · 총 {filtered.length}건 ({txPage}/{txTotalPages} 페이지)</span>
            {txTotalPages>1&&(
              <div style={{display:"flex",alignItems:"center",gap:4}}>
                <button onClick={()=>setTxPage(1)} disabled={txPage===1} style={{padding:"3px 8px",borderRadius:6,border:"1px solid var(--border)",background:"var(--surface2)",color:"var(--text2)",fontSize:11,cursor:txPage===1?"not-allowed":"pointer",opacity:txPage===1?0.4:1}}>«</button>
                <button onClick={()=>setTxPage(p=>Math.max(1,p-1))} disabled={txPage===1} style={{padding:"3px 8px",borderRadius:6,border:"1px solid var(--border)",background:"var(--surface2)",color:"var(--text2)",fontSize:11,cursor:txPage===1?"not-allowed":"pointer",opacity:txPage===1?0.4:1}}>‹</button>
                {Array.from({length:txTotalPages},(_,i)=>i+1).filter(p=>p===1||p===txTotalPages||Math.abs(p-txPage)<=1).reduce((acc,p,idx,arr)=>{if(idx>0&&p-arr[idx-1]>1)acc.push("…");acc.push(p);return acc;},[]).map((p,i)=>
                  p==="…"
                    ?<span key={`ellipsis-${i}`} style={{fontSize:11,color:"var(--text3)",padding:"0 2px"}}>…</span>
                    :<button key={p} onClick={()=>setTxPage(p)} style={{padding:"3px 8px",borderRadius:6,border:`1px solid ${p===txPage?"var(--accent)":"var(--border)"}`,background:p===txPage?"var(--accent-bg)":"var(--surface2)",color:p===txPage?"var(--accent)":"var(--text2)",fontSize:11,fontWeight:p===txPage?700:400,cursor:"pointer"}}>{p}</button>
                )}
                <button onClick={()=>setTxPage(p=>Math.min(txTotalPages,p+1))} disabled={txPage===txTotalPages} style={{padding:"3px 8px",borderRadius:6,border:"1px solid var(--border)",background:"var(--surface2)",color:"var(--text2)",fontSize:11,cursor:txPage===txTotalPages?"not-allowed":"pointer",opacity:txPage===txTotalPages?0.4:1}}>›</button>
                <button onClick={()=>setTxPage(txTotalPages)} disabled={txPage===txTotalPages} style={{padding:"3px 8px",borderRadius:6,border:"1px solid var(--border)",background:"var(--surface2)",color:"var(--text2)",fontSize:11,cursor:txPage===txTotalPages?"not-allowed":"pointer",opacity:txPage===txTotalPages?0.4:1}}>»</button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export { FieldHint, parseCsvText, ImportPanel, TransactionsTab };
