// 홈 — 꼭 필요한 것만 위에: 이번 달 요약 · 빠른 입력 · 확인할 일 · 최근 거래
// 재무 점수·분석은 '자세히 보기'를 눌렀을 때만 불러옴 (첫 화면이 짧고 가벼워짐)
import React, { Suspense, useMemo, useState } from "react";
import { buildMonthSummary } from "./monthSummary.js";
import { fmt, monthOf, n } from "./finance.js";
import SetupChecklist from "./SetupChecklist.jsx";
import { isSnoozed } from "./setupChecklist.js";

const DETAIL_KEY = "season-home-detail-open";
const pad2 = (x) => String(x).padStart(2, "0");
const ymd = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;

function sameDayLastMonth(now) {
  const d = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  return { month: ymd(d).slice(0, 7), day: Math.min(now.getDate(), last) };
}

export default function HomeTab({ data, session, setupStatus, onSetupAction, onSnoozeSetup, onQuickAdd, onNavigate, renderTop, renderDetail }) {
  const now = new Date();
  const s = useMemo(() => buildMonthSummary(data, now), [data.transactions, data.budgets, data.settings]);
  const lm = sameDayLastMonth(now);
  const lastMonthSoFar = useMemo(() => (data.transactions || [])
    .filter((t) => t.type === "지출" && monthOf(t.date) === lm.month && Number(String(t.date).slice(8, 10)) <= lm.day)
    .reduce((sum, t) => sum + n(t.amount), 0), [data.transactions, lm.month, lm.day]);
  const recent = useMemo(() => [...(data.transactions || [])]
    .sort((a, b) => String(b.date).localeCompare(String(a.date)) || String(b.id).localeCompare(String(a.id)))
    .slice(0, 5), [data.transactions]);
  const hasTx = (data.transactions || []).length > 0;
  const [detailOpen, setDetailOpen] = useState(() => { try { return localStorage.getItem(DETAIL_KEY) === "1"; } catch { return false; } });
  const toggleDetail = () => setDetailOpen((v) => { const nv = !v; try { localStorage.setItem(DETAIL_KEY, nv ? "1" : "0"); } catch { /* 무시 */ } return nv; });

  const budgetLeft = s.budgetTotal - s.budgetSpent;
  const budgetPct = s.budgetTotal > 0 ? Math.min(100, Math.round((s.budgetSpent / s.budgetTotal) * 100)) : 0;
  const diff = s.spentMonth - lastMonthSoFar;
  const showSetup = !isSnoozed(data.settings) || !hasTx;

  return (
    <div className="home">
      {showSetup && (
        <SetupChecklist data={data} session={session} status={setupStatus} onAction={onSetupAction} onSnooze={onSnoozeSetup} />
      )}

      <section className="card home-summary" aria-labelledby="home-month-title">
        <div className="home-summary-top">
          <div>
            <h2 id="home-month-title" className="home-label">{now.getMonth() + 1}월 지출</h2>
            <div className="home-big">{fmt(s.spentMonth)}<span>원</span></div>
            {hasTx && lastMonthSoFar > 0 && (
              <div className={`home-diff ${diff > 0 ? "up" : "down"}`}>
                지난달 이맘때보다 {fmt(Math.abs(diff))}원 {diff > 0 ? "더 썼어요" : "덜 썼어요"}
              </div>
            )}
            {!hasTx && <div className="home-diff">아직 기록이 없어요. 아래 버튼으로 첫 거래를 적어 보세요.</div>}
          </div>
          <dl className="home-mini">
            <div><dt>오늘</dt><dd>{fmt(s.spentToday)}원</dd></div>
            <div><dt>수입</dt><dd>{fmt(s.incomeMonth)}원</dd></div>
          </dl>
        </div>
        {s.budgetTotal > 0 && (
          <div className="home-budget">
            <div className="home-budget-row">
              <span>예산 {fmt(s.budgetTotal)}원 중 {budgetPct}%</span>
              <b className={budgetLeft < 0 ? "neg" : ""}>{budgetLeft >= 0 ? `${fmt(budgetLeft)}원 남음` : `${fmt(-budgetLeft)}원 초과`}</b>
            </div>
            <div className={`home-bar ${budgetLeft < 0 ? "over" : budgetPct >= 80 ? "warn" : ""}`} role="progressbar" aria-label="이번 달 예산 사용률" aria-valuemin={0} aria-valuemax={100} aria-valuenow={budgetPct}>
              <span style={{ width: `${budgetPct}%` }} />
            </div>
          </div>
        )}
        <div className="home-actions">
          <button type="button" className="btn btn-primary" onClick={() => onQuickAdd("지출")}>＋ 지출 기록</button>
          <button type="button" className="btn btn-ghost" onClick={() => onQuickAdd("수입")}>＋ 수입</button>
          <button type="button" className="btn btn-ghost" onClick={() => onNavigate("transactions")}>거래내역</button>
        </div>
      </section>

      {renderTop?.()}

      {hasTx && (
        <section className="card home-recent" aria-labelledby="home-recent-title">
          <div className="card-title">
            <h3 id="home-recent-title">최근 거래</h3>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => onNavigate("transactions")}>전체 보기</button>
          </div>
          <ul className="home-recent-list">
            {recent.map((t) => (
              <li key={t.id}>
                <div className="home-recent-main">
                  <span className="home-recent-name">{t.content || t.cat2 || t.cat1 || t.type}</span>
                  <span className="home-recent-meta">{String(t.date).slice(5).replace("-", "/")} · {t.cat1 || t.type}{t.outAccount ? ` · ${t.outAccount}` : t.inAccount ? ` · ${t.inAccount}` : ""}{t.needsReview ? " · 확인 필요" : ""}</span>
                </div>
                <span className={`home-recent-amt ${t.type === "수입" ? "in" : t.type === "지출" ? "out" : ""}`}>
                  {t.type === "수입" ? "+" : t.type === "지출" ? "−" : ""}{fmt(t.amount)}원
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="home-detail">
        <button type="button" className="home-detail-toggle" aria-expanded={detailOpen} aria-controls="home-detail-body" onClick={toggleDetail}>
          <span>📊 재무 점수·자세한 분석</span>
          <span className="home-detail-hint">{detailOpen ? "접기 ▲" : hasTx ? "펼치기 ▼" : "거래가 쌓이면 정확해져요 ▼"}</span>
        </button>
        {detailOpen && (
          <div id="home-detail-body">
            {!hasTx && <div className="alert alert-info" style={{ marginBottom: 12 }}>아직 입력된 거래가 없어 점수와 분석은 기본값으로 계산한 참고용이에요.</div>}
            <Suspense fallback={<div style={{ padding: 32, textAlign: "center", color: "var(--text3)" }}>분석을 불러오는 중...</div>}>
              {renderDetail?.()}
            </Suspense>
          </div>
        )}
      </section>
    </div>
  );
}
