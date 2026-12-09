// 자동 생성 — 직접 고치지 말고 src/monthSummary.js를 고친 뒤 node scripts/sync-functions.mjs 실행
// ─── "이번 달 얼마 썼어?" 요약 ──────────────────────────────────────────────
// 아이폰 단축어·Siri가 읽어주는 짧은 문장. 서버(supabase/functions/sms-ingest, action: "summary")에서 사용
// 외부 의존성 없음 (finance.js·forecast.js만 사용)
import { calcBudgetAnalysis, monthOf, n } from "./finance.js";
import { projectMonthEnd } from "./forecast.js";

const pad2 = (x) => String(x).padStart(2, "0");
const ymd = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;

// 말하기 좋은 금액: 1,234,500 → "123만 4천원", 32,000 → "3만 2천원", 8,500 → "8,500원"
export function wonSpoken(v) {
  const x = Math.round(Math.abs(Number(v) || 0));
  const sign = Number(v) < 0 ? "-" : "";
  if (x < 10000) return `${sign}${x.toLocaleString("ko-KR")}원`;
  const man = Math.floor(x / 10000);
  const chun = Math.round((x % 10000) / 1000);
  if (chun === 10) return `${sign}${(man + 1).toLocaleString("ko-KR")}만원`;
  return `${sign}${man.toLocaleString("ko-KR")}만${chun ? ` ${chun}천` : ""}원`;
}

// now: 한국 날짜가 getFullYear/getMonth/getDate로 나오는 Date
export function buildMonthSummary(data, now) {
  const month = ymd(now).slice(0, 7);
  const today = ymd(now);
  const txs = Array.isArray(data?.transactions) ? data.transactions : [];
  let spentMonth = 0, spentToday = 0, incomeMonth = 0;
  for (const t of txs) {
    if (monthOf(t.date) !== month) continue;
    if (t.type === "지출") { spentMonth += n(t.amount); if (t.date === today) spentToday += n(t.amount); }
    if (t.type === "수입") incomeMonth += n(t.amount);
  }
  const budgets = calcBudgetAnalysis({ transactions: txs, budgets: data?.budgets || [] }, month).filter((b) => n(b.budget) > 0);
  const budgetTotal = budgets.reduce((s, b) => s + n(b.budget), 0);
  const budgetSpent = budgets.reduce((s, b) => s + n(b.spent), 0);
  const overCats = budgets.filter((b) => b.status === "초과").map((b) => b.cat1);
  const warnCats = budgets.filter((b) => b.status === "주의").map((b) => b.cat1);
  const reviewCount = txs.filter((t) => t.needsReview && monthOf(t.date) === month).length;

  const parts = [`${now.getMonth() + 1}월 지출 ${wonSpoken(spentMonth)}, 오늘 ${wonSpoken(spentToday)}.`];
  if (budgetTotal > 0) {
    const pct = Math.round((budgetSpent / budgetTotal) * 100);
    const left = budgetTotal - budgetSpent;
    parts.push(left >= 0 ? `예산 ${wonSpoken(budgetTotal)} 중 ${pct}% 썼고 ${wonSpoken(left)} 남았어요.` : `예산 ${wonSpoken(budgetTotal)}을 ${wonSpoken(-left)} 넘었어요.`);
  }
  // 월말 예상 (3일 이후, 남은 날이 있을 때)
  const f = projectMonthEnd(data, now);
  if (now.getDate() >= 3 && f.daysLeft > 0 && (f.spentSoFar > 0 || f.upcomingFixed > 0)) {
    parts.push(f.overBudget === null ? `이 속도면 월말 지출은 약 ${wonSpoken(f.projected)}이에요.`
      : f.overBudget > 0 ? `이 속도면 월말 약 ${wonSpoken(f.projected)}으로 예산보다 ${wonSpoken(f.overBudget)} 넘을 것 같아요.`
      : `이 속도면 월말 약 ${wonSpoken(f.projected)}으로 예산 안에서 끝나요.`);
  }
  if (overCats.length) parts.push(`${overCats.join(", ")} 예산을 넘었어요.`);
  else if (warnCats.length) parts.push(`${warnCats.join(", ")} 예산이 80%를 넘었어요.`);
  if (reviewCount) parts.push(`이번 달 확인할 거래가 ${reviewCount}건 있어요.`);

  return { month, projected: f.projected, upcomingFixed: f.upcomingFixed, spentMonth, spentToday, incomeMonth, budgetTotal, budgetSpent, overCats, warnCats, reviewCount, message: parts.join(" ") };
}
