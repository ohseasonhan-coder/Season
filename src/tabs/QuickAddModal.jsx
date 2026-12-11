// 빠른 입력 창 (거래 한 건 입력 · 저축 나눠 넣기) — DashboardTab.jsx에서 분리
// 홈의 ＋ 버튼·시작 체크리스트에서 열림. 대시보드 전체를 불러오지 않아도 바로 열 수 있음
import React, { useState, useEffect, useMemo } from "react";
import { getIsaUsedThisYear } from "../finance.js";
import { fmt, monthOf, n, todayISO, uid, useToast } from "../seasonCore.jsx";
import { frequentTransactions } from "../frequentTx.js";
import { parseVoiceEntry } from "../voiceEntry.js";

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


export { getAccountByKeyword, validateTransactionRows, buildSplitTransactions, QuickAddModal };
export default QuickAddModal;
