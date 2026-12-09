// 확인할 거래 모아보기 — 문자로 들어와 분류·계좌가 불확실한 거래를 한 건씩 넘기며 확인
// 확인·수정한 내용은 기억해서(merchantRules.js) 같은 가게의 다른 '확인 필요' 거래와 다음 문자에 적용
import React, { useMemo, useState } from "react";
import { fmt } from "./finance.js";
import { confirmReviewed, isAccountGuessed } from "./merchantRules.js";

export function pendingReview(data) {
  return (data.transactions || []).filter((t) => t.needsReview).sort((a, b) => String(b.date).localeCompare(String(a.date)));
}

function ReviewSheet({ data, update, onClose }) {
  const queue = useMemo(() => pendingReview(data), [data]);
  const [skipped, setSkipped] = useState([]);
  const [deleteArmed, setDeleteArmed] = useState(false);
  const [note, setNote] = useState("");
  const list = queue.filter((t) => !skipped.includes(t.id));
  const cur = list[0];
  const [form, setForm] = useState(null);
  const f = form && cur && form.id === cur.id ? form : cur ? { ...cur } : null;
  const set = (k, v) => setForm({ ...f, [k]: v, ...(k === "cat1" ? { cat2: "" } : {}) });
  const accounts = (data.accounts || []).filter((a) => a.active).map((a) => a.name);
  const cat1Opts = f ? Object.keys(data.categories?.[f.type] || {}) : [];
  const cat2Opts = f ? (data.categories?.[f.type] || {})[f.cat1] || [] : [];

  const next = (msg = "") => { setForm(null); setDeleteArmed(false); setNote(msg); };
  const confirm = () => {
    const preview = confirmReviewed(data, cur, f);
    update((d) => confirmReviewed(d, d.transactions.find((t) => t.id === cur.id) || cur, f).data);
    next(preview.updated > 0 ? `같은 가게 거래 ${preview.updated}건에도 적용했어요` : "저장했어요. 다음부터 같은 문자는 이렇게 분류돼요");
  };
  const remove = () => {
    if (!deleteArmed) { setDeleteArmed(true); return; }
    update((d) => ({ ...d, transactions: d.transactions.filter((t) => t.id !== cur.id) }));
    next("삭제했어요");
  };
  const reasons = cur ? [
    isAccountGuessed(cur) ? `${cur.type === "수입" ? "입금" : "출금"} 계좌를 추정했어요` : null,
    !cur.cat1 || cur.cat1 === "기타지출" ? "분류를 정하지 못했어요" : null,
  ].filter(Boolean) : [];

  return (
    <>
      <div className="qa-overlay" onClick={onClose} />
      <div className="qa-sheet" onClick={(e) => e.stopPropagation()} style={{ maxHeight: "88vh" }}>
        <div className="qa-handle" />
        <div className="qa-header">
          <span className="qa-title">확인할 거래{cur ? ` · 남은 ${list.length}건` : ""}</span>
          <button className="qa-close" onClick={onClose} aria-label="닫기">✕</button>
        </div>
        <div className="qa-body">
          {note && <div style={{ fontSize: 12, color: "var(--green)", marginBottom: 10 }}>✓ {note}</div>}
          {!cur ? (
            <div style={{ textAlign: "center", padding: "32px 0" }}>
              <div style={{ fontSize: 32 }}>🎉</div>
              <div style={{ fontWeight: 700, marginTop: 8 }}>{skipped.length ? `건너뛴 ${skipped.length}건만 남았어요` : "모두 확인했어요"}</div>
              <div style={{ display: "flex", gap: 8, justifyContent: "center", marginTop: 16 }}>
                {skipped.length > 0 && <button className="btn btn-ghost" onClick={() => { setSkipped([]); setNote(""); }}>건너뛴 거래 다시 보기</button>}
                <button className="btn btn-primary" onClick={onClose}>닫기</button>
              </div>
            </div>
          ) : (
            <>
              <div className="card" style={{ padding: 12, marginBottom: 12 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
                  <strong style={{ fontSize: 18 }}>{cur.type === "수입" ? "+" : "-"}{fmt(cur.amount)}원</strong>
                  <span style={{ fontSize: 12, color: "var(--text3)" }}>{cur.date}</span>
                </div>
                {reasons.length > 0 && <div style={{ fontSize: 12, color: "var(--amber)", marginTop: 4 }}>{reasons.join(" · ")}</div>}
                {cur.smsRaw && <div style={{ fontSize: 12, color: "var(--text2)", marginTop: 8, whiteSpace: "pre-wrap", background: "var(--surface2)", border: "1px solid var(--border)", borderRadius: 8, padding: 8 }}>📩 {cur.smsRaw}</div>}
              </div>
              <div className="qa-form-grid">
                <div className="qa-field"><label className="qa-label">내용 (가게)</label><input className="qa-input" value={f.content || ""} onChange={(e) => set("content", e.target.value)} /></div>
                <div className="qa-field"><label className="qa-label">대분류</label>
                  <select className="qa-select" value={f.cat1 || ""} onChange={(e) => set("cat1", e.target.value)}>
                    <option value="">선택</option>{cat1Opts.map((c) => <option key={c} value={c}>{c}</option>)}
                  </select></div>
                <div className="qa-field"><label className="qa-label">소분류</label>
                  <select className="qa-select" value={f.cat2 || ""} onChange={(e) => set("cat2", e.target.value)}>
                    <option value="">선택</option>{cat2Opts.map((c) => <option key={c} value={c}>{c}</option>)}
                  </select></div>
                <div className="qa-field"><label className="qa-label">{f.type === "수입" ? "입금 계좌" : "출금 계좌"}</label>
                  <select className="qa-select" value={(f.type === "수입" ? f.inAccount : f.outAccount) || ""} onChange={(e) => set(f.type === "수입" ? "inAccount" : "outAccount", e.target.value)}>
                    <option value="">선택</option>{accounts.map((a) => <option key={a} value={a}>{a}</option>)}
                  </select></div>
              </div>
              <div style={{ display: "flex", gap: 8, marginTop: 14 }}>
                <button className="btn btn-primary" style={{ flex: 1 }} disabled={!f.cat1 || !(f.type === "수입" ? f.inAccount : f.outAccount)} onClick={confirm}>맞아요 · 저장</button>
                <button className="btn btn-ghost" onClick={() => { setSkipped([...skipped, cur.id]); next(""); }}>건너뛰기</button>
                <button className="btn btn-sm btn-danger" onClick={remove}>{deleteArmed ? "한 번 더 누르면 삭제" : "삭제"}</button>
              </div>
              <div style={{ fontSize: 11, color: "var(--text3)", marginTop: 8 }}>저장하면 같은 가게·같은 카드 문자는 다음부터 자동으로 이렇게 들어와요.</div>
            </>
          )}
        </div>
      </div>
    </>
  );
}

// 대시보드 맨 위 카드
export default function ReviewInbox({ data, update }) {
  const [open, setOpen] = useState(false);
  const count = useMemo(() => (data.transactions || []).filter((t) => t.needsReview).length, [data.transactions]);
  if (!count && !open) return null;
  return (
    <>
      {count > 0 && (
        <button type="button" className="card" onClick={() => setOpen(true)}
          style={{ width: "100%", display: "flex", alignItems: "center", justifyContent: "space-between", padding: "12px 16px", marginBottom: 12, cursor: "pointer", border: "1px solid var(--amber)", textAlign: "left" }}>
          <span><strong>📩 확인할 거래 {count}건</strong><span style={{ fontSize: 12, color: "var(--text3)", marginLeft: 8 }}>분류·계좌를 확인하면 다음부터 자동으로 맞춰져요</span></span>
          <span style={{ fontWeight: 700 }}>확인하기 ›</span>
        </button>
      )}
      {open && <ReviewSheet data={data} update={update} onClose={() => setOpen(false)} />}
    </>
  );
}
