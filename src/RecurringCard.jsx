// 대시보드 '매달 나가는 결제' 카드 — 찾기는 recurring.js
// 고정지출로 등록하면 월말 예상·남은 고정지출에 반영, '아니에요'는 다시 묻지 않음
import React, { useMemo, useState } from "react";
import { findRecurring, recurringToRule } from "./recurring.js";
import { initialLastAutoMonth } from "./fixedAuto.js";
import { wonSpoken } from "./monthSummary.js";
import { fmt } from "./finance.js";
import { useToast } from "./seasonCore.jsx";

const uid = () => Math.random().toString(36).slice(2) + Date.now().toString(36);

export default function RecurringCard({ data, update }) {
  const showToast = useToast();
  const [open, setOpen] = useState(false);
  const list = useMemo(() => findRecurring(data, new Date()), [data.transactions, data.settings]);
  if (!list.length) return null;
  const monthly = list.reduce((s, c) => s + c.amount, 0);

  const register = (c) => {
    const rule = recurringToRule(c, { id: uid(), lastAutoMonth: initialLastAutoMonth(c.day) });
    update((d) => ({ ...d, settings: { ...d.settings, fixedTransactionRules: [...(Array.isArray(d.settings?.fixedTransactionRules) ? d.settings.fixedTransactionRules : []), rule] } }));
    showToast(`${c.content}을(를) 고정지출로 등록했어요${rule.skipAuto ? " · 문자로 들어오니 따로 만들지 않아요" : " · 매달 " + c.day + "일에 자동으로 기록돼요"}`);
  };
  const dismiss = (c) => {
    update((d) => ({ ...d, settings: { ...d.settings, dismissedRecurring: [...new Set([...(Array.isArray(d.settings?.dismissedRecurring) ? d.settings.dismissedRecurring : []), c.key])].slice(-300) } }));
    showToast(`${c.content}은(는) 다시 묻지 않을게요`);
  };

  return (
    <div className="card recurring-card" style={{ padding: "14px 16px", marginBottom: 12 }}>
      <button onClick={() => setOpen(!open)} aria-expanded={open}
        style={{ all: "unset", cursor: "pointer", display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, width: "100%", flexWrap: "wrap" }}>
        <span style={{ fontSize: 14, fontWeight: 700 }}>🔁 매달 나가는 결제 {list.length}개를 찾았어요</span>
        <span style={{ fontSize: 13, color: "var(--text2)" }}>월 {wonSpoken(monthly)} · 1년 {wonSpoken(monthly * 12)} {open ? "▲" : "▼"}</span>
      </button>
      {!open && <div style={{ fontSize: 12, color: "var(--text3)", marginTop: 4 }}>{list.slice(0, 3).map((c) => c.content).join(", ")}{list.length > 3 ? ` 외 ${list.length - 3}개` : ""} — 고정지출로 등록하면 월말 예상에 반영돼요</div>}
      {open && (
        <div style={{ marginTop: 10, display: "grid", gap: 8 }}>
          {list.map((c) => (
            <div key={c.key} className="recurring-row" style={{ background: "var(--surface2)", borderRadius: 10, padding: "10px 12px" }}>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 8, alignItems: "baseline" }}>
                <strong style={{ fontSize: 14, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{c.content}</strong>
                <strong style={{ fontSize: 14, whiteSpace: "nowrap" }}>{fmt(c.amount)}원</strong>
              </div>
              <div style={{ fontSize: 12, color: "var(--text3)", marginTop: 3, display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                <span>매달 {c.day}일쯤 · {c.count}개월째{c.outAccount ? ` · ${c.outAccount}` : ""}{c.cat1 && c.cat1 !== "기타지출" ? ` · ${c.cat2 && c.cat2 !== "기타" ? c.cat2 : c.cat1}` : ""}</span>
                {c.priceChange !== 0 && (
                  <span style={{ fontSize: 11, padding: "1px 7px", borderRadius: 99, fontWeight: 700, background: c.priceChange > 0 ? "var(--amber-bg)" : "var(--accent-bg)", color: c.priceChange > 0 ? "var(--amber)" : "var(--accent)" }}>
                    지난번보다 {c.priceChange > 0 ? "+" : "−"}{fmt(Math.abs(c.priceChange))}원
                  </span>
                )}
              </div>
              <div style={{ display: "flex", gap: 6, marginTop: 8 }}>
                <button className="btn btn-sm btn-primary" onClick={() => register(c)}>고정지출로 등록</button>
                <button className="btn btn-sm btn-ghost" onClick={() => dismiss(c)}>정기결제 아니에요</button>
              </div>
            </div>
          ))}
          <div style={{ fontSize: 11, color: "var(--text3)", lineHeight: 1.6 }}>최근 6개월 거래에서 같은 곳에 비슷한 날·비슷한 금액으로 3번 이상(알려진 구독은 2번) 나간 결제예요. 이미 등록한 고정지출은 빼고 보여줘요.</div>
        </div>
      )}
    </div>
  );
}
