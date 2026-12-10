// 👪 함께 보는 가계부 (가족 화면) — 대표가 정해 준 권한만큼만 보이고, 권한이 있으면 거래를 입력·수정
// 데이터: get_shared_book(대표) RPC(권한에 맞는 항목만) + app_transactions(서버 규칙이 권한 없는 행은 막음)
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { supabase, useToast } from "./seasonCore.jsx";
import { calcBudgetAnalysis, calcFinancialAnalysis, calcEventAnalysis, fmt, n, monthOf } from "./finance.js";
import { projectMonthEnd } from "./forecast.js";
import { previewCardBills } from "./cardBill.js";
import { wonSpoken } from "./monthSummary.js";
import { parseVoiceEntry } from "./voiceEntry.js";
import { cleanPerms, canSeeTx, canAddTx, canEditTx, describePerms, sharedBookToData, memberTransaction } from "./household.js";
import { friendlyError } from "./useHousehold.js";

const pad2 = (x) => String(x).padStart(2, "0");
const ymd = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const md = (iso) => `${Number(String(iso).slice(5, 7))}/${Number(String(iso).slice(8, 10))}`;
const monthAdd = (ym, k) => { const [y, m] = ym.split("-").map(Number); const t = y * 12 + m - 1 + k; return `${Math.floor(t / 12)}-${pad2((t % 12) + 1)}`; };
const newId = () => `fm-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
const FALLBACK_CATS = { 지출: { 식비: ["외식", "식재료", "배달", "커피/간식"], 생활: ["생필품", "의류", "의료"], 교통: ["대중교통", "주유", "택시"], 가족: ["육아", "선물", "경조사"], 기타지출: ["기타"] }, 수입: { 기타수입: ["용돈", "기타"] } };

async function fetchOwnerTransactions(ownerId) {
  const all = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from("app_transactions").select("id,data").eq("user_id", ownerId).order("id").range(from, from + 999);
    if (error) throw error;
    for (const r of data || []) all.push({ ...(r.data || {}), id: r.id });
    if (!data || data.length < 1000) break;
  }
  return all;
}

function Card({ title, right, children, className = "" }) {
  return (
    <div className={`card ${className}`} style={{ padding: "14px 16px", marginBottom: 12 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 8, marginBottom: 8, flexWrap: "wrap" }}>
        <div style={{ fontSize: 14, fontWeight: 700 }}>{title}</div>{right}
      </div>
      {children}
    </div>
  );
}
const Bar = ({ pct, color = "var(--accent)" }) => (
  <div style={{ height: 6, borderRadius: 99, background: "var(--surface3)", overflow: "hidden" }} aria-hidden="true">
    <div style={{ height: "100%", width: `${Math.min(100, Math.max(0, pct))}%`, background: color }} />
  </div>
);

function TxForm({ book, initial, onSave, onCancel, busy }) {
  const showToast = useToast();
  const cats = book.categories && Object.keys(book.categories).length ? book.categories : FALLBACK_CATS;
  const accounts = (book.accounts || []).filter((a) => a.active !== false && a.name);
  const [f, setF] = useState(() => initial || { date: ymd(new Date()), type: "지출", amount: "", content: "", cat1: "", cat2: "", outAccount: "", inAccount: "", memo: "" });
  const [line, setLine] = useState("");
  const cat1s = Object.keys(cats[f.type] || {});
  const cat2s = (cats[f.type] || {})[f.cat1] || [];
  const acctList = f.type === "수입" ? accounts.filter((a) => a.type !== "카드") : accounts;
  const fill = () => {
    const r = parseVoiceEntry(line, { accounts, now: new Date() });
    if (r.error) return showToast(r.error, "warn");
    setF((x) => ({ ...x, ...r.tx, amount: String(r.tx.amount), memo: x.memo }));
  };
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const ok = n(f.amount) > 0 && f.date;
  return (
    <div className="shared-tx-form" style={{ display: "grid", gap: 8, background: "var(--surface2)", borderRadius: 10, padding: 12, marginBottom: 10 }}>
      {!initial && (
        <div style={{ display: "flex", gap: 6 }}>
          <input aria-label="한 줄로 입력" placeholder="한 줄로 입력: 점심 9천원 현대카드" value={line} onChange={(e) => setLine(e.target.value)} onKeyDown={(e) => e.key === "Enter" && fill()} style={{ flex: 1, padding: "6px 10px" }} />
          <button className="btn btn-sm btn-ghost" onClick={fill}>채우기</button>
        </div>
      )}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(130px, 1fr))", gap: 8 }}>
        <label style={{ fontSize: 12 }}>날짜<input type="date" value={f.date} onChange={set("date")} /></label>
        <label style={{ fontSize: 12 }}>구분<select value={f.type} onChange={(e) => setF({ ...f, type: e.target.value, cat1: "", cat2: "" })}><option>지출</option><option>수입</option></select></label>
        <label style={{ fontSize: 12 }}>금액<input aria-label="금액" inputMode="numeric" value={f.amount} onChange={set("amount")} placeholder="0" /></label>
        <label style={{ fontSize: 12 }}>내용<input aria-label="내용" value={f.content} onChange={set("content")} placeholder="예: 마트" /></label>
        <label style={{ fontSize: 12 }}>분류<select value={f.cat1} onChange={(e) => setF({ ...f, cat1: e.target.value, cat2: "" })}><option value="">선택</option>{cat1s.map((c) => <option key={c}>{c}</option>)}</select></label>
        <label style={{ fontSize: 12 }}>세부<select value={f.cat2} onChange={set("cat2")}><option value="">선택</option>{cat2s.map((c) => <option key={c}>{c}</option>)}</select></label>
        <label style={{ fontSize: 12 }}>{f.type === "수입" ? "입금 계좌" : "결제 수단"}
          <select value={f.type === "수입" ? f.inAccount : f.outAccount} onChange={(e) => setF({ ...f, [f.type === "수입" ? "inAccount" : "outAccount"]: e.target.value })}>
            <option value="">선택 안 함</option>{acctList.map((a) => <option key={a.name}>{a.name}</option>)}
          </select>
        </label>
        <label style={{ fontSize: 12 }}>메모<input value={f.memo} onChange={set("memo")} /></label>
      </div>
      <div style={{ display: "flex", gap: 6 }}>
        <button className="btn btn-sm btn-primary" disabled={!ok || busy} onClick={() => onSave({ ...f, amount: n(f.amount), cat1: f.cat1 || (f.type === "수입" ? "기타수입" : "기타지출"), cat2: f.cat2 || "기타", inAccount: f.type === "수입" ? f.inAccount : "", outAccount: f.type === "지출" ? f.outAccount : "" })}>{initial ? "수정 저장" : "대표 가계부에 추가"}</button>
        <button className="btn btn-sm btn-ghost" onClick={onCancel}>취소</button>
      </div>
    </div>
  );
}

export default function SharedBook({ session, membership, onBack }) {
  const showToast = useToast();
  const ownerId = membership.owner_id;
  const myId = session?.user?.id;
  const [book, setBook] = useState(null);
  const [txs, setTxs] = useState([]);
  const [err, setErr] = useState("");
  const [loading, setLoading] = useState(true);
  const [month, setMonth] = useState(ymd(new Date()).slice(0, 7));
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState(null);
  const [armedDelete, setArmedDelete] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true); setErr("");
    try {
      const { data: b, error } = await supabase.rpc("get_shared_book", { p_owner: ownerId });
      if (error) throw error;
      setBook(b);
      setTxs(canSeeTx(b?.perms) ? await fetchOwnerTransactions(ownerId) : []);
    } catch (e) { setErr(friendlyError(e)); }
    setLoading(false);
  }, [ownerId]);
  useEffect(() => { load(); }, [load]);

  const perms = cleanPerms(book?.perms || membership.perms);
  const data = useMemo(() => sharedBookToData(book || {}, txs), [book, txs]);
  const now = new Date();
  const thisMonth = ymd(now).slice(0, 7);
  const ownerName = book?.owner_label || membership.owner_label || "대표";

  if (loading && !book) return <div className="card" style={{ padding: 20 }}>👪 {ownerName}님의 가계부를 불러오는 중…</div>;
  if (err) return (
    <div className="card" style={{ padding: 20 }}>
      <div style={{ marginBottom: 10 }}>가계부를 불러오지 못했어요: {err}</div>
      <div style={{ display: "flex", gap: 6 }}><button className="btn btn-sm btn-primary" onClick={load}>다시 시도</button><button className="btn btn-sm btn-ghost" onClick={onBack}>내 가계부로</button></div>
    </div>
  );

  // 이번 달 요약 (합계만이면 서버가 계산한 요약 사용)
  const summary = book?.summary;
  const monthRows = canSeeTx(perms) ? txs.filter((t) => monthOf(t.date) === thisMonth) : [];
  const spent = canSeeTx(perms) ? monthRows.filter((t) => t.type === "지출").reduce((s, t) => s + n(t.amount), 0) : n(summary?.months?.find((m) => m.month === thisMonth)?.expense);
  const income = canSeeTx(perms) ? monthRows.filter((t) => t.type === "수입").reduce((s, t) => s + n(t.amount), 0) : n(summary?.months?.find((m) => m.month === thisMonth)?.income);
  const budgetRows = perms.budget ? (canSeeTx(perms)
    ? calcBudgetAnalysis(data, thisMonth).filter((b) => n(b.budget) > 0)
    : (data.budgets || []).filter((b) => n(b.budget) > 0).map((b) => {
      const s = n(summary?.byCat?.find((c) => c.month === thisMonth && c.cat1 === b.cat1)?.amount);
      return { ...b, spent: s, rate: (s / n(b.budget)) * 100 };
    })) : [];
  const forecast = perms.budget && canSeeTx(perms) ? projectMonthEnd(data, now) : null;

  const list = canSeeTx(perms) ? txs.filter((t) => monthOf(t.date) === month).sort((a, b) => String(b.date).localeCompare(String(a.date))) : [];
  const bills = perms.cards ? previewCardBills(data, now) : null;
  const fin = perms.invest ? calcFinancialAnalysis(data) : null;
  const goals = perms.goals ? calcEventAnalysis(data) : [];
  const assetSum = perms.assets ? (data.assets || []).reduce((s, a) => s + (a.kind === "부채" ? -1 : 1) * n(a.current), 0) : 0;

  const add = async (form) => {
    setBusy(true);
    const tx = memberTransaction(form, { perms, myId, myLabel: book?.member_label, id: newId() });
    const { error } = await supabase.from("app_transactions").insert({ user_id: ownerId, id: tx.id, date: tx.date, data: tx, updated_at: new Date().toISOString() });
    setBusy(false);
    if (error) return showToast(friendlyError(error), "warn");
    setTxs((x) => [...x, tx]); setAdding(false);
    showToast(perms.tx === "add" ? `추가했어요 · ${ownerName}님이 확인하면 반영돼요` : "추가했어요");
  };
  const saveEdit = async (form) => {
    setBusy(true);
    const tx = { ...editing, ...form, editedBy: myId, editedAt: new Date().toISOString() };
    const { error, data: rows } = await supabase.from("app_transactions").update({ data: tx, date: tx.date, updated_at: new Date().toISOString() }).eq("user_id", ownerId).eq("id", tx.id).select("id");
    setBusy(false);
    if (error || !rows?.length) return showToast(error ? friendlyError(error) : "이 거래를 고칠 권한이 없어요", "warn");
    setTxs((x) => x.map((t) => (t.id === tx.id ? tx : t))); setEditing(null);
    showToast("고쳤어요");
  };
  const remove = async (t) => {
    if (armedDelete !== t.id) { setArmedDelete(t.id); return; }
    const { error, data: rows } = await supabase.from("app_transactions").delete().eq("user_id", ownerId).eq("id", t.id).select("id");
    if (error || !rows?.length) return showToast(error ? friendlyError(error) : "이 거래를 지울 권한이 없어요", "warn");
    setTxs((x) => x.filter((y) => y.id !== t.id)); setArmedDelete(null);
    showToast("지웠어요");
  };

  return (
    <div className="shared-book">
      <div className="card shared-book-head" style={{ padding: "14px 16px", marginBottom: 12, borderLeft: "4px solid var(--accent)" }}>
        <div style={{ display: "flex", justifyContent: "space-between", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <div>
            <div style={{ fontSize: 16, fontWeight: 800 }}>👪 {ownerName}님의 가계부</div>
            <div style={{ fontSize: 12, color: "var(--text3)", marginTop: 2 }}>내 권한: {describePerms(perms)} · 권한은 {ownerName}님이 정해요</div>
          </div>
          <div style={{ display: "flex", gap: 6 }}>
            <button className="btn btn-sm btn-ghost" onClick={load} disabled={loading}>{loading ? "불러오는 중" : "새로고침"}</button>
            <button className="btn btn-sm btn-ghost" onClick={onBack}>내 가계부로</button>
          </div>
        </div>
      </div>

      <Card title={`${Number(thisMonth.slice(5))}월 요약`} className="shared-summary">
        <div style={{ display: "flex", gap: 16, flexWrap: "wrap" }}>
          <div><div style={{ fontSize: 12, color: "var(--text3)" }}>지출</div><div style={{ fontSize: 20, fontWeight: 800 }}>{fmt(spent)}원</div></div>
          <div><div style={{ fontSize: 12, color: "var(--text3)" }}>수입</div><div style={{ fontSize: 20, fontWeight: 800 }}>{fmt(income)}원</div></div>
          {forecast && forecast.daysLeft > 0 && <div><div style={{ fontSize: 12, color: "var(--text3)" }}>월말 예상 지출</div><div style={{ fontSize: 20, fontWeight: 800, color: forecast.overBudget > 0 ? "var(--amber)" : undefined }}>{wonSpoken(forecast.projected)}</div></div>}
        </div>
        {budgetRows.length > 0 && (
          <div style={{ display: "grid", gap: 8, marginTop: 12 }}>
            {budgetRows.map((b) => (
              <div key={b.cat1}>
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, marginBottom: 3 }}><span>{b.cat1}</span><span>{fmt(b.spent)} / {fmt(b.budget)}원</span></div>
                <Bar pct={b.rate} color={b.rate >= 100 ? "var(--red)" : b.rate >= 80 ? "var(--amber)" : "var(--accent)"} />
              </div>
            ))}
          </div>
        )}
        {perms.tx === "summary" && summary?.months?.length > 0 && (
          <div style={{ marginTop: 12, display: "grid", gap: 4 }}>
            <div style={{ fontSize: 12, color: "var(--text3)" }}>최근 몇 달 지출</div>
            {summary.months.map((m) => <div key={m.month} style={{ display: "flex", justifyContent: "space-between", fontSize: 13 }}><span>{Number(m.month.slice(5))}월</span><span>{fmt(m.expense)}원</span></div>)}
          </div>
        )}
        {perms.tx === "summary" && <div style={{ fontSize: 11, color: "var(--text3)", marginTop: 8 }}>합계만 볼 수 있는 권한이라 거래 한 건씩은 보이지 않아요.</div>}
      </Card>

      {canSeeTx(perms) && (
        <Card title="거래" className="shared-transactions" right={
          <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
            <button className="btn btn-sm btn-ghost" aria-label="이전 달" onClick={() => setMonth(monthAdd(month, -1))}>‹</button>
            <span style={{ fontSize: 13 }}>{month.slice(0, 4)}.{month.slice(5)}</span>
            <button className="btn btn-sm btn-ghost" aria-label="다음 달" onClick={() => setMonth(monthAdd(month, 1))} disabled={month >= thisMonth}>›</button>
            {canAddTx(perms) && <button className="btn btn-sm btn-primary" onClick={() => { setAdding(true); setEditing(null); }}>+ 거래 추가</button>}
          </div>}>
          {adding && <TxForm book={book} busy={busy} onSave={add} onCancel={() => setAdding(false)} />}
          {!list.length && <div style={{ fontSize: 13, color: "var(--text3)" }}>이 달에 기록된 거래가 없어요.</div>}
          <div style={{ display: "grid" }}>
            {list.map((t) => (
              <div key={t.id} className="shared-tx-row" style={{ borderTop: "1px solid var(--border)", padding: "8px 0" }}>
                {editing?.id === t.id ? <TxForm book={book} busy={busy} initial={{ ...t, amount: String(t.amount) }} onSave={saveEdit} onCancel={() => setEditing(null)} /> : (
                  <div style={{ display: "flex", justifyContent: "space-between", gap: 8, alignItems: "center" }}>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: 13, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{md(t.date)} · {t.content || t.cat1}</div>
                      <div style={{ fontSize: 11, color: "var(--text3)" }}>
                        {t.cat2 && t.cat2 !== "기타" ? t.cat2 : t.cat1}{(t.outAccount || t.inAccount) ? ` · ${t.outAccount || t.inAccount}` : ""}
                        {t.addedBy && <span className="badge" style={{ marginLeft: 6, fontSize: 10 }}>{t.addedBy === myId ? "내가 입력" : `${t.addedByLabel || "가족"} 입력`}</span>}
                        {t.needsReview && t.addedBy === myId && <span style={{ marginLeft: 6 }}>· 확인 대기</span>}
                      </div>
                    </div>
                    <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                      <span style={{ fontWeight: 700, whiteSpace: "nowrap", color: t.type === "수입" ? "var(--green)" : undefined }}>{t.type === "수입" ? "+" : ""}{fmt(t.amount)}원</span>
                      {canEditTx(perms, t, myId) && <>
                        <button className="btn btn-sm btn-ghost" onClick={() => { setEditing(t); setAdding(false); }}>수정</button>
                        <button className="btn btn-sm btn-ghost" style={armedDelete === t.id ? { color: "var(--red)", borderColor: "var(--red)" } : undefined} onClick={() => remove(t)}>{armedDelete === t.id ? "정말 삭제" : "삭제"}</button>
                      </>}
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        </Card>
      )}

      {bills && bills.bills.length > 0 && (
        <Card title="💳 다가오는 카드값" right={<strong>{wonSpoken(bills.total)}</strong>} className="shared-cards">
          {bills.bills.map((b) => (
            <div key={b.card} style={{ display: "flex", justifyContent: "space-between", fontSize: 13, padding: "4px 0" }}>
              <span>{b.card} · {md(b.payDate)} 출금{b.closed ? "" : " (이용 중)"}</span><strong>{fmt(b.amount)}원</strong>
            </div>
          ))}
        </Card>
      )}

      {perms.assets && (
        <Card title="🏦 자산·부채" right={<strong>순자산 {wonSpoken(assetSum)}</strong>} className="shared-assets">
          {(data.assets || []).map((a, i) => (
            <div key={a.id || i} style={{ display: "flex", justifyContent: "space-between", fontSize: 13, padding: "3px 0" }}>
              <span>{a.name} <span style={{ color: "var(--text3)", fontSize: 11 }}>{a.kind}</span></span><span>{fmt(a.current)}원</span>
            </div>
          ))}
          {!(data.assets || []).length && <div style={{ fontSize: 13, color: "var(--text3)" }}>등록된 자산이 없어요.</div>}
        </Card>
      )}

      {fin && (
        <Card title="📈 투자" right={<strong>{wonSpoken(fin.total)}</strong>} className="shared-invest">
          {fin.rows.map((r, i) => (
            <div key={r.id || i} style={{ display: "flex", justifyContent: "space-between", fontSize: 13, padding: "3px 0" }}>
              <span>{r.name || r.ticker}</span><span>{fmt(r.value)}원 · {(r.weight * 100).toFixed(1)}%</span>
            </div>
          ))}
          {!fin.rows.length && <div style={{ fontSize: 13, color: "var(--text3)" }}>등록된 종목이 없어요.</div>}
        </Card>
      )}

      {perms.goals && (
        <Card title="🎯 목표 자금" className="shared-goals">
          {goals.map((g, i) => (
            <div key={g.id || i} style={{ marginBottom: 8 }}>
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13, marginBottom: 3 }}><span>{g.name}</span><span>{Math.round(g.progress)}%</span></div>
              <Bar pct={g.progress} />
            </div>
          ))}
          {!goals.length && <div style={{ fontSize: 13, color: "var(--text3)" }}>등록된 목표가 없어요.</div>}
        </Card>
      )}
    </div>
  );
}
