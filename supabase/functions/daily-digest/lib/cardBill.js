// 자동 생성 — 직접 고치지 말고 src/cardBill.js를 고친 뒤 node scripts/sync-functions.mjs 실행
// ─── 카드값 미리보기 ─────────────────────────────────────────────────────────
// 카드 계좌(type '카드')마다 결제일·이용기간으로 이번 결제일에 빠져나갈 금액을 계산
//  - 이용기간: 시작일 S부터 한 달 (S=1이면 전월 1일~전월 말일, S=18이면 전전월 18일~전월 17일)
//    시작일을 따로 안 정하면 결제일로 추정 (결제일 14일 → 1일, 1일 → 18일, 25일 → 12일 … 국내 카드사 기본값)
//  - 할부: 'N개월 할부'(문자 메모) 또는 installmentMonths가 있으면 원금을 N번 나눠 청구 (이자·수수료 제외)
//  - 체크카드처럼 결제일이 없는 카드는 payDay 0 → 계산하지 않음
// 외부 의존성 없음 — 앱(대시보드)과 서버(매일 알림: 출금 이틀 전)가 같은 파일을 씀

const n = (v) => { const x = Number(String(v ?? "").replace(/,/g, "")); return Number.isFinite(x) ? x : 0; };
const pad2 = (x) => String(x).padStart(2, "0");
const ymd = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const monthAdd = (ym, k) => { const [y, m] = String(ym).split("-").map(Number); const t = y * 12 + (m - 1) + k; return `${Math.floor(t / 12)}-${pad2((t % 12) + 1)}`; };
const dim = (ym) => { const [y, m] = ym.split("-").map(Number); return new Date(y, m, 0).getDate(); };
const dayIn = (ym, d) => `${ym}-${pad2(Math.min(d, dim(ym)))}`;
const prevDay = (iso) => { const [y, m, d] = iso.split("-").map(Number); return ymd(new Date(y, m - 1, d - 1)); };
const daysBetween = (a, b) => Math.round((Date.UTC(...b.split("-").map((x, i) => Number(x) - (i === 1 ? 1 : 0))) - Date.UTC(...a.split("-").map((x, i) => Number(x) - (i === 1 ? 1 : 0)))) / 86400000);

export function defaultCycleStart(payDay) {
  const p = Math.round(n(payDay));
  if (p < 1) return 1;
  return p >= 14 ? p - 13 : p + 17;
}
export const isCreditCard = (a) => a && a.type === "카드" && a.active !== false && n(a.payDay) >= 1;
const cycleOf = (card) => Math.min(31, Math.max(1, Math.round(n(card.cycleStart)) || defaultCycleStart(card.payDay)));

// payMonth(YYYY-MM)에 결제되는 청구서의 이용기간·결제일
export function billPeriod(payMonth, payDay, cycleStart) {
  const S = Math.min(31, Math.max(1, Math.round(n(cycleStart)) || defaultCycleStart(payDay)));
  const startMonth = monthAdd(payMonth, S === 1 ? -1 : -2);
  const start = dayIn(startMonth, S);
  const end = prevDay(dayIn(monthAdd(startMonth, 1), S));
  return { start, end, payDate: dayIn(payMonth, Math.min(31, Math.max(1, Math.round(n(payDay))))) };
}

// 거래일이 어느 달 결제로 청구되는지
export function billMonthOf(date, payDay, cycleStart) {
  const ym = String(date).slice(0, 7);
  for (const k of [1, 2, 0, 3]) {
    const pm = monthAdd(ym, k);
    const p = billPeriod(pm, payDay, cycleStart);
    if (date >= p.start && date <= p.end) return pm;
  }
  return monthAdd(ym, 1);
}

// 직접 정한 값(installmentMonths, 1=일시불)이 우선, 없으면 문자 메모의 'N개월 할부'
export function installmentMonths(t) {
  if (t.installmentMonths !== undefined && t.installmentMonths !== null && t.installmentMonths !== "" && n(t.installmentMonths) >= 1) return Math.min(60, Math.round(n(t.installmentMonths)));
  const m = String(t.memo || "").match(/(\d{1,2})\s*개월\s*할부/);
  return m && Number(m[1]) > 1 ? Number(m[1]) : 1;
}

// 한 카드의 payMonth 청구 금액
export function billFor(card, txs, payMonth) {
  const payDay = n(card.payDay), S = cycleOf(card);
  const period = billPeriod(payMonth, payDay, S);
  let amount = 0, installment = 0, count = 0;
  const items = [];
  for (const t of txs) {
    if (!t || t.type !== "지출" || t.outAccount !== card.name || !/^\d{4}-\d{2}-\d{2}$/.test(String(t.date || ""))) continue;
    const N = installmentMonths(t);
    if (N <= 1) {
      if (t.date < period.start || t.date > period.end) continue;
      amount += n(t.amount); count++;
      items.push({ id: t.id, date: t.date, content: t.content || t.cat1 || "", amount: n(t.amount) });
      continue;
    }
    // 할부: 첫 청구월부터 N번, 원 단위 나머지는 첫 회차에
    const first = billMonthOf(t.date, payDay, S);
    const k = (Number(payMonth.slice(0, 4)) * 12 + Number(payMonth.slice(5))) - (Number(first.slice(0, 4)) * 12 + Number(first.slice(5)));
    if (k < 0 || k >= N) continue;
    const total = Math.round(n(t.amount));
    const each = Math.floor(total / N);
    const part = k === 0 ? total - each * (N - 1) : each;
    amount += part; installment += part; count++;
    items.push({ id: t.id, date: t.date, content: t.content || t.cat1 || "", amount: part, installment: { no: k + 1, of: N, total } });
  }
  items.sort((a, b) => b.amount - a.amount);
  return { payMonth, ...period, amount, installment, count, items };
}

// 진행 중인 할부: 카드 결제 중 N개월 할부이고 아직 남은 회차가 있는 것
// 결제일을 안 정한 카드는 14일 결제(전월 1일~말일)로 어림잡고 estimated 표시
export function listInstallments(data, now = new Date()) {
  const today = ymd(now);
  const cards = new Map((Array.isArray(data?.accounts) ? data.accounts : []).filter((a) => a && a.type === "카드" && a.name).map((a) => [a.name, a]));
  const out = [];
  for (const t of Array.isArray(data?.transactions) ? data.transactions : []) {
    if (!t || t.type !== "지출" || !cards.has(t.outAccount) || !/^\d{4}-\d{2}-\d{2}$/.test(String(t.date || ""))) continue;
    const N = installmentMonths(t);
    if (N <= 1) continue;
    const card = cards.get(t.outAccount);
    const estimated = !(n(card.payDay) >= 1);
    const payDay = estimated ? 14 : n(card.payDay);
    const S = estimated ? 1 : cycleOf(card);
    const first = billMonthOf(t.date, payDay, S);
    const total = Math.round(n(t.amount));
    const each = Math.floor(total / N);
    const firstPart = total - each * (N - 1);
    let paidCount = 0;
    for (let k = 0; k < N; k++) if (billPeriod(monthAdd(first, k), payDay, S).payDate < today) paidCount++;
    if (paidCount >= N) continue;
    const paid = paidCount === 0 ? 0 : firstPart + each * (paidCount - 1);
    out.push({
      id: t.id, card: t.outAccount, date: t.date, content: t.content || t.cat1 || "", total, months: N, each, firstPart,
      paidCount, remainingCount: N - paidCount, remaining: total - paid,
      nextPayDate: billPeriod(monthAdd(first, paidCount), payDay, S).payDate,
      lastPayDate: billPeriod(monthAdd(first, N - 1), payDay, S).payDate,
      estimated,
    });
  }
  out.sort((a, b) => b.remaining - a.remaining);
  return { items: out, remaining: out.reduce((s, x) => s + x.remaining, 0), monthly: out.reduce((s, x) => s + (x.paidCount === 0 ? x.firstPart : x.each), 0) };
}

// now: 기기(앱) 또는 한국(서버) 날짜
export function previewCardBills(data, now = new Date()) {
  const today = ymd(now);
  const txs = Array.isArray(data?.transactions) ? data.transactions : [];
  const cards = (Array.isArray(data?.accounts) ? data.accounts : []).filter((a) => a && a.type === "카드" && a.active !== false && a.name);
  const bills = [], needSetup = [];
  for (const card of cards) {
    if (card.payDay === undefined || card.payDay === null || card.payDay === "") { needSetup.push(card.name); continue; }
    if (!isCreditCard(card)) continue;                    // 체크카드(payDay 0)
    const payDay = n(card.payDay);
    let payMonth = today.slice(0, 7);
    if (billPeriod(payMonth, payDay, cycleOf(card)).payDate < today) payMonth = monthAdd(payMonth, 1);
    const cur = billFor(card, txs, payMonth);
    const closed = today > cur.end;
    const next = closed ? billFor(card, txs, monthAdd(payMonth, 1)) : null;
    bills.push({ card: card.name, payDay, cycleStart: cycleOf(card), payAccount: card.payAccount || "", ...cur, closed, daysLeft: daysBetween(today, cur.payDate), next });
  }
  bills.sort((a, b) => a.payDate.localeCompare(b.payDate) || b.amount - a.amount);
  return { bills, needSetup, total: bills.reduce((s, b) => s + b.amount, 0) };
}
