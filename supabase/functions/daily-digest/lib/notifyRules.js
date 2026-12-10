// 자동 생성 — 직접 고치지 말고 src/notifyRules.js를 고친 뒤 node scripts/sync-functions.mjs 실행
// ─── 휴대폰 알림 판단 ───────────────────────────────────────────────────────
// 서버(supabase/functions/daily-digest)가 매 정시에 깨어나, 알림 시간(settings.notify.hour, 기본 21시·한국 시간)이 된 사용자만 처리
// 외부 의존성 없음(forecast.js·cardBill.js·finance.js만 사용) — 앱 코드와 서버가 같은 파일을 씀
//
// 알림 종류 (설정: data.settings.notify)
//   budget    예산 초과(100%)·주의(80%) — 같은 달·같은 항목은 단계별 1번만
//   monthly   월말 결산 — 매월 1일, 지난달 요약
//   big       큰 지출 — 설정 금액 이상 지출 (최근 3일 이내 거래만)
//   forecast  월말 예상 지출이 예산을 넘을 것 같을 때 — 매월 10일~말일 3일 전 사이 한 번
//   cardBill  카드값 출금 예정 — 결제일 이틀 전부터 (카드·결제일마다 한 번)
//   fixed     고정거래 자동 추가 안내 — 서버가 방금 만든 것만 (앱에서 만든 건 이미 화면에서 봤으므로 제외)
// sent: 이미 보낸 알림 키 집합 → 같은 알림을 매일 반복하지 않음
// opts.newFixed: 이번 실행에서 서버가 자동 생성한 고정거래 목록

import { projectMonthEnd } from "./forecast.js";
import { previewCardBills } from "./cardBill.js";

export const DEFAULT_NOTIFY = { enabled: true, budget: true, monthly: true, big: true, bigAmount: 300000, fixed: true, forecast: true, cardBill: true, hour: 21 };
export const NOTIFY_HOURS = [7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23];
const RECENT_DAYS = 3;
const MAX_LINES = 4;

const num = (v) => { const x = Number(String(v ?? "").replace(/,/g, "")); return Number.isFinite(x) ? x : 0; };
const won = (v) => Math.round(num(v)).toLocaleString("ko-KR") + "원";
const pad2 = (x) => String(x).padStart(2, "0");
const ymd = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const md = (date) => { const [, m, d] = String(date).split("-"); return `${Number(m)}/${Number(d)}`; };

export function notifyPrefs(settings) {
  return { ...DEFAULT_NOTIFY, ...((settings && settings.notify) || {}) };
}
// 알림 받을 시각(0~23, 한국 시간). 이상한 값이면 기본 21시
export function notifyHour(settings) {
  const raw = settings?.notify?.hour;
  if (raw === undefined || raw === null || raw === "") return DEFAULT_NOTIFY.hour;
  const h = Number(raw);
  return Number.isInteger(h) && h >= 0 && h <= 23 ? h : DEFAULT_NOTIFY.hour;
}

// now: 한국 날짜가 getFullYear/getMonth/getDate로 나오는 Date (서버는 UTC+9로 옮겨서 넘김)
export function buildAlerts(data, now, sent = new Set(), opts = {}) {
  const prefs = notifyPrefs(data?.settings);
  if (!prefs.enabled) return [];
  const txs = Array.isArray(data?.transactions) ? data.transactions : [];
  const month = ymd(now).slice(0, 7);
  const today = ymd(now);
  const since = ymd(new Date(now.getFullYear(), now.getMonth(), now.getDate() - (RECENT_DAYS - 1)));
  const recent = (t) => typeof t.date === "string" && t.date >= since && t.date <= today;
  const alerts = [];
  const push = (key, line, priority) => { if (!sent.has(key)) alerts.push({ key, line, priority }); };

  // 1) 월말 결산 (매월 1일)
  if (prefs.monthly && now.getDate() === 1) {
    const prev = ymd(new Date(now.getFullYear(), now.getMonth() - 1, 1)).slice(0, 7);
    let income = 0, expense = 0, count = 0;
    for (const t of txs) {
      if (String(t.date || "").slice(0, 7) !== prev) continue;
      count++;
      if (t.type === "수입") income += num(t.amount);
      if (t.type === "지출") expense += num(t.amount);
    }
    if (count > 0) {
      const rate = income > 0 ? Math.round(((income - expense) / income) * 100) : null;
      push(`monthly:${prev}`, `${Number(prev.slice(5))}월 결산 · 수입 ${won(income)} · 지출 ${won(expense)}${rate === null ? "" : ` · 저축률 ${rate}%`}`, 1);
    }
  }

  // 2) 예산 초과·주의
  if (prefs.budget) {
    const spentBy = {};
    for (const t of txs) if (t.type === "지출" && String(t.date || "").slice(0, 7) === month) spentBy[t.cat1] = (spentBy[t.cat1] || 0) + num(t.amount);
    for (const b of Array.isArray(data?.budgets) ? data.budgets : []) {
      const budget = num(b.budget);
      if (!b.cat1 || budget <= 0) continue;
      const spent = spentBy[b.cat1] || 0;
      const pct = Math.round((spent / budget) * 100);
      const overKey = `budget:${month}:${b.cat1}:over`;
      if (pct >= 100) push(overKey, `${b.cat1} 예산 초과 · ${won(spent)} / ${won(budget)} (${pct}%)`, 0);
      else if (pct >= 80 && !sent.has(overKey)) push(`budget:${month}:${b.cat1}:warn`, `${b.cat1} 예산 ${pct}% 사용 · 남은 금액 ${won(budget - spent)}`, 2);
    }
  }

  // 2-1) 월말 예상 초과 (이미 넘은 경우는 예산 초과 알림이 따로 감)
  if (prefs.forecast && now.getDate() >= 10) {
    const f = projectMonthEnd(data, now, { bigAmount: num(prefs.bigAmount) || 300000 });
    if (f.daysLeft >= 3 && f.budgetTotal > 0 && f.spentSoFar < f.budgetTotal && f.overBudget >= f.budgetTotal * 0.03) {
      push(`forecast:${month}`, `월말 예상 지출 ${won(f.projected)} · 예산보다 ${won(f.overBudget)} 넘을 것 같아요`, 2.5);
    }
  }

  // 2-2) 카드값 출금 예정 (이용기간이 끝나 금액이 확정된 청구서만)
  if (prefs.cardBill !== false) {
    for (const b of previewCardBills(data, now).bills) {
      if (b.daysLeft < 0 || b.daysLeft > 2 || !b.closed || b.amount <= 0) continue;
      push(`cardbill:${b.card}:${b.payDate}`, `${b.card} ${md(b.payDate)} 출금 예정 · ${won(b.amount)}${b.payAccount ? ` (${b.payAccount})` : ""}`, 2.7);
    }
  }

  // 3) 큰 지출
  if (prefs.big && num(prefs.bigAmount) > 0) {
    for (const t of txs) {
      if (t.type !== "지출" || num(t.amount) < num(prefs.bigAmount) || !recent(t) || !t.id) continue;
      push(`big:${t.id}`, `큰 지출 · ${String(t.content || t.cat1 || "지출").slice(0, 20)} ${won(t.amount)} (${md(t.date)})`, 3);
    }
  }

  // 4) 고정거래 자동 추가
  if (prefs.fixed) {
    for (const t of Array.isArray(opts.newFixed) ? opts.newFixed : []) {
      if (!t || !t.id) continue;
      push(`fixed:${t.id}`, `자동 추가 · ${String(t.content || "고정거래").slice(0, 20)} ${t.type === "수입" ? "+" : "-"}${won(t.amount)}`, 4);
    }
  }

  return alerts.sort((a, b) => a.priority - b.priority);
}

// 하루 1개 알림으로 묶기 (아이폰 잠금화면에서 4줄 정도 보임)
export function composeNotification(alerts) {
  if (!alerts.length) return null;
  const lines = alerts.slice(0, MAX_LINES).map((a) => a.line);
  if (alerts.length > MAX_LINES) lines.push(`외 ${alerts.length - MAX_LINES}건 — 앱에서 확인하세요`);
  return {
    title: alerts.length === 1 ? "Season 알림" : `Season 오늘의 알림 ${alerts.length}건`,
    body: lines.join("\n"),
    url: "/",
    tag: "season-daily",
  };
}
