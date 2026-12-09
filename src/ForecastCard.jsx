// 대시보드 '월말 예상 지출' 카드 — 계산은 forecast.js
import React, { useMemo } from "react";
import { projectMonthEnd } from "./forecast.js";
import { wonSpoken } from "./monthSummary.js";

export default function ForecastCard({ data }) {
  const f = useMemo(() => projectMonthEnd(data, new Date(), { bigAmount: Number(data.settings?.notify?.bigAmount) || 300000 }),
    [data.transactions, data.budgets, data.settings]);
  if (f.daysLeft <= 0 || (f.spentSoFar <= 0 && f.upcomingFixed <= 0)) return null;
  const hasBudget = f.budgetTotal > 0;
  const over = hasBudget && f.overBudget > 0;
  const pct = (v) => `${Math.min(100, Math.max(0, (v / Math.max(f.budgetTotal, f.projected, 1)) * 100))}%`;
  return (
    <div className="card" style={{ padding: "14px 16px", marginBottom: 12 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 8, flexWrap: "wrap" }}>
        <span style={{ fontSize: 13, color: "var(--text2)" }}>📈 이번 달 예상 지출</span>
        <strong style={{ fontSize: 20 }} aria-label="월말 예상 지출">약 {wonSpoken(f.projected)}</strong>
      </div>
      {hasBudget && (
        <>
          <div style={{ position: "relative", height: 8, borderRadius: 99, background: "var(--surface3)", marginTop: 10, overflow: "hidden" }} aria-hidden="true">
            <div style={{ position: "absolute", inset: 0, width: pct(f.projected), background: over ? "var(--red-bg, rgba(240,80,80,.25))" : "var(--accent-bg)" }} />
            <div style={{ position: "absolute", inset: 0, width: pct(f.spentSoFar), background: over ? "var(--red)" : "var(--accent)" }} />
            <div style={{ position: "absolute", top: 0, bottom: 0, left: pct(f.budgetTotal), width: 2, background: "var(--text)" }} />
          </div>
          <div style={{ fontSize: 13, marginTop: 8, fontWeight: 700, color: over ? "var(--red)" : "var(--green)" }}>
            {over ? `예산 ${wonSpoken(f.budgetTotal)}보다 ${wonSpoken(f.overBudget)} 넘을 것 같아요` : `예산 ${wonSpoken(f.budgetTotal)} 안에서 끝날 것 같아요 (여유 ${wonSpoken(-f.overBudget)})`}
          </div>
        </>
      )}
      <div style={{ fontSize: 12, color: "var(--text3)", marginTop: 6, lineHeight: 1.6 }}>
        지금까지 {wonSpoken(f.spentSoFar)}
        {f.upcomingFixed > 0 && <> · 남은 고정지출 {wonSpoken(f.upcomingFixed)} ({f.upcoming.slice(0, 2).map((u) => u.content).join(", ")}{f.upcoming.length > 2 ? ` 외 ${f.upcoming.length - 2}건` : ""})</>}
        {" "}· 남은 {f.daysLeft}일 하루 평균 {wonSpoken(f.dailyPace)}
        {f.usedHistory && <> · 월초라 지난 3개월 평균을 함께 반영했어요</>}
      </div>
      {f.riskyCats.length > 0 && (
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 8 }}>
          {f.riskyCats.slice(0, 3).map((c) => (
            <span key={c.cat1} style={{ fontSize: 11, padding: "2px 8px", borderRadius: 99, background: "var(--amber-bg)", color: "var(--amber)", fontWeight: 700 }}>
              {c.cat1} 예상 {wonSpoken(c.projected)} / 예산 {wonSpoken(c.budget)}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
