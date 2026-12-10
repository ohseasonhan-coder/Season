// 대시보드 '카드값 미리보기' 카드 — 계산은 cardBill.js
// 결제일을 안 정한 카드는 여기서 바로 정할 수 있음 (체크카드는 '결제일 없음')
import React, { useMemo, useState } from "react";
import { previewCardBills, defaultCycleStart, listInstallments } from "./cardBill.js";
import { wonSpoken } from "./monthSummary.js";
import { fmt } from "./finance.js";

const md = (iso) => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`;
const DAYS = Array.from({ length: 27 }, (_, i) => i + 1);

function setCard(update, name, patch) {
  update((d) => ({ ...d, accounts: (d.accounts || []).map((a) => (a.name === name && a.type === "카드" ? { ...a, ...patch } : a)) }));
}

function DaySelect({ value, onChange, label, allowNone }) {
  return (
    <select aria-label={label} value={value} onChange={(e) => onChange(Number(e.target.value))} style={{ width: "auto", padding: "4px 8px", fontSize: 12 }}>
      {allowNone && <option value={0}>결제일 없음(체크카드)</option>}
      {!allowNone && value === "" && <option value="">선택</option>}
      {DAYS.map((d) => <option key={d} value={d}>{d}일</option>)}
    </select>
  );
}

export default function CardBillCard({ data, update }) {
  const r0 = useMemo(() => previewCardBills(data, new Date()), [data.transactions, data.accounts]);
  // 아직 한 번도 쓰지 않은 카드는 결제일을 묻지 않음 (시작 체크리스트에서 안내)
  const r = useMemo(() => {
    const used = new Set((data.transactions || []).filter((t) => t.type === "지출").map((t) => t.outAccount));
    return { ...r0, needSetup: r0.needSetup.filter((name) => used.has(name)) };
  }, [r0, data.transactions]);
  const [open, setOpen] = useState(null);
  const [edit, setEdit] = useState(null);
  const inst = useMemo(() => listInstallments(data, new Date()), [data.transactions, data.accounts]);
  const [instOpen, setInstOpen] = useState(false);
  if (!r.bills.length && !r.needSetup.length && !inst.items.length) return null;
  const banks = (data.accounts || []).filter((a) => a.active !== false && a.type !== "카드" && a.name).map((a) => a.name);
  const cardOf = (name) => (data.accounts || []).find((a) => a.name === name && a.type === "카드") || {};

  return (
    <div className="card cardbill-card" style={{ padding: "14px 16px", marginBottom: 12 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 8, flexWrap: "wrap" }}>
        <span style={{ fontSize: 13, color: "var(--text2)" }}>💳 다가오는 카드값</span>
        {r.bills.length > 0 && <strong style={{ fontSize: 18 }}>{wonSpoken(r.total)}</strong>}
      </div>

      <div style={{ display: "grid", gap: 8, marginTop: 10 }}>
        {r.bills.map((b) => {
          const isOpen = open === b.card, isEdit = edit === b.card;
          const c = cardOf(b.card);
          return (
            <div key={b.card} className="cardbill-row" style={{ background: "var(--surface2)", borderRadius: 10, padding: "10px 12px" }}>
              <button onClick={() => setOpen(isOpen ? null : b.card)} aria-expanded={isOpen}
                style={{ all: "unset", cursor: "pointer", display: "flex", justifyContent: "space-between", gap: 8, width: "100%", alignItems: "baseline" }}>
                <span style={{ fontSize: 14, fontWeight: 700 }}>{b.card}</span>
                <span style={{ fontSize: 15, fontWeight: 800, whiteSpace: "nowrap" }}>{fmt(b.amount)}원</span>
              </button>
              <div style={{ fontSize: 12, color: "var(--text3)", marginTop: 3, display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                <span style={{ fontWeight: 700, color: b.daysLeft <= 2 ? "var(--amber)" : "var(--text2)" }}>{md(b.payDate)} 출금{b.daysLeft === 0 ? " · 오늘" : ` · D-${b.daysLeft}`}</span>
                <span>· 이용 {md(b.start)}~{md(b.end)} {b.closed ? "(확정)" : "(이용 중 — 늘어날 수 있어요)"}</span>
                {b.installment > 0 && <span>· 할부 {fmt(b.installment)}원 포함</span>}
                {b.payAccount && <span>· {b.payAccount}에서</span>}
              </div>
              {b.next && <div style={{ fontSize: 12, color: "var(--text3)", marginTop: 2 }}>다음 청구 {md(b.next.payDate)} · 지금까지 {fmt(b.next.amount)}원 (이용 중)</div>}
              {isOpen && (
                <div style={{ marginTop: 8, borderTop: "1px solid var(--border)", paddingTop: 8 }}>
                  {b.items.length ? b.items.slice(0, 8).map((it) => (
                    <div key={it.id + (it.installment ? it.installment.no : "")} style={{ display: "flex", justifyContent: "space-between", gap: 8, fontSize: 12, padding: "2px 0" }}>
                      <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{md(it.date)} {it.content}{it.installment && <span style={{ color: "var(--text3)" }}> · 할부 {it.installment.no}/{it.installment.of}회</span>}</span>
                      <span style={{ whiteSpace: "nowrap" }}>{fmt(it.amount)}원</span>
                    </div>
                  )) : <div style={{ fontSize: 12, color: "var(--text3)" }}>이 기간에 기록된 결제가 없어요</div>}
                  {b.items.length > 8 && <div style={{ fontSize: 11, color: "var(--text3)", marginTop: 2 }}>외 {b.items.length - 8}건</div>}
                  <button className="btn btn-sm btn-ghost" style={{ marginTop: 6 }} onClick={() => setEdit(isEdit ? null : b.card)}>결제일·이용기간 바꾸기</button>
                  {isEdit && (
                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginTop: 6, fontSize: 12 }}>
                      <span>결제일</span><DaySelect label="결제일" allowNone value={b.payDay} onChange={(v) => setCard(update, b.card, { payDay: v, cycleStart: v ? defaultCycleStart(v) : undefined })} />
                      <span>이용기간 시작일</span>
                      <select aria-label="이용기간 시작일" value={b.cycleStart} onChange={(e) => setCard(update, b.card, { cycleStart: Number(e.target.value) })} style={{ width: "auto", padding: "4px 8px", fontSize: 12 }}>
                        {Array.from({ length: 31 }, (_, i) => i + 1).map((d) => <option key={d} value={d}>{d}일</option>)}
                      </select>
                      <span>출금 통장</span>
                      <select aria-label="출금 통장" value={c.payAccount || ""} onChange={(e) => setCard(update, b.card, { payAccount: e.target.value })} style={{ width: "auto", padding: "4px 8px", fontSize: 12 }}>
                        <option value="">선택 안 함</option>
                        {banks.map((x) => <option key={x}>{x}</option>)}
                      </select>
                      <div style={{ width: "100%", color: "var(--text3)", fontSize: 11 }}>이용기간은 카드사 앱의 '결제일별 이용기간'과 맞춰 주세요. 결제일 {b.payDay}일이면 보통 {defaultCycleStart(b.payDay)}일부터예요.</div>
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}

        {r.needSetup.map((name) => (
          <div key={name} className="cardbill-setup" style={{ border: "1px dashed var(--border)", borderRadius: 10, padding: "10px 12px", display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", fontSize: 13 }}>
            <strong>{name}</strong><span style={{ color: "var(--text3)" }}>결제일을 알려주면 카드값을 미리 계산해요</span>
            <select aria-label={`${name} 결제일`} defaultValue="" onChange={(e) => { const v = Number(e.target.value); setCard(update, name, { payDay: v, ...(v ? { cycleStart: defaultCycleStart(v) } : {}) }); }} style={{ width: "auto", padding: "4px 8px", fontSize: 12 }}>
              <option value="" disabled>결제일 선택</option>
              <option value={0}>결제일 없음(체크카드)</option>
              {DAYS.map((d) => <option key={d} value={d}>{d}일</option>)}
            </select>
          </div>
        ))}
      </div>
      {inst.items.length > 0 && (
        <div className="installment-box" style={{ marginTop: 10, borderTop: "1px solid var(--border)", paddingTop: 10 }}>
          <button onClick={() => setInstOpen(!instOpen)} aria-expanded={instOpen}
            style={{ all: "unset", cursor: "pointer", display: "flex", justifyContent: "space-between", gap: 8, width: "100%", flexWrap: "wrap", alignItems: "baseline" }}>
            <span style={{ fontSize: 13, fontWeight: 700 }}>📆 진행 중인 할부 {inst.items.length}건</span>
            <span style={{ fontSize: 12, color: "var(--text2)" }}>남은 {wonSpoken(inst.remaining)} · 다음 회차 합계 {wonSpoken(inst.monthly)} {instOpen ? "▲" : "▼"}</span>
          </button>
          {instOpen && (
            <div style={{ display: "grid", gap: 6, marginTop: 8 }}>
              {inst.items.map((x) => (
                <div key={x.id} className="installment-row" style={{ background: "var(--surface2)", borderRadius: 10, padding: "8px 12px" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", gap: 8, fontSize: 13 }}>
                    <strong style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{x.content}</strong>
                    <span style={{ whiteSpace: "nowrap" }}>남은 <strong>{fmt(x.remaining)}원</strong></span>
                  </div>
                  <div style={{ height: 5, borderRadius: 99, background: "var(--surface3)", marginTop: 6, overflow: "hidden" }} aria-hidden="true">
                    <div style={{ height: "100%", width: `${(x.paidCount / x.months) * 100}%`, background: "var(--accent)" }} />
                  </div>
                  <div style={{ fontSize: 11, color: "var(--text3)", marginTop: 4 }}>
                    {x.card} · {fmt(x.total)}원 {x.months}개월 · {x.paidCount}/{x.months}회 냄 · 다음 {md(x.nextPayDate)} {fmt(x.paidCount === 0 ? x.firstPart : x.each)}원 · {md(x.lastPayDate)}에 끝나요{x.estimated ? " (결제일 미설정, 14일로 어림)" : ""}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
      {r.bills.length > 0 && <div style={{ fontSize: 11, color: "var(--text3)", marginTop: 8, lineHeight: 1.6 }}>앱에 기록된 결제로 계산한 금액이에요. 할부 이자·연회비·해외 수수료는 빠져 있어서 실제 청구서와 조금 다를 수 있어요.</div>}
    </div>
  );
}
