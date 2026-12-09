// 자동 생성 — 직접 고치지 말고 src/cancelMatch.js를 고친 뒤 node scripts/sync-functions.mjs 실행
// ─── 승인취소 자동 상계 ──────────────────────────────────────────────────────
// 카드 승인취소 문자가 오면 원래 결제를 찾아 둘 다 지움 → 같은 금액이 지출과 환급 수입에 이중으로 잡히지 않음
//  - 원래 결제: 같은 가게(이름 정규화) · 같은 금액 · 취소일 이전 60일 이내 지출, 가장 최근 것
//  - 못 찾으면(앱 쓰기 전 결제, 부분 취소로 금액이 다름) 환급 수입으로 남기고 '확인 필요' 표시
// 외부 의존성 없음 — 앱과 서버(supabase/functions/sms-ingest)가 같은 파일을 씀
import { merchantKey } from "./merchantRules.js";

export const CANCEL_WINDOW_DAYS = 60;
const n = (v) => { const x = Number(String(v ?? "").replace(/,/g, "")); return Number.isFinite(x) ? x : 0; };
const shift = (iso, days) => { const [y, m, d] = String(iso).split("-").map(Number); const t = new Date(Date.UTC(y, m - 1, d + days)); return t.toISOString().slice(0, 10); };

export function isCancelTx(t) {
  if (!t || t.type !== "수입") return false;
  return /\(취소\)\s*$/.test(String(t.content || "")) || /승인취소/.test(String(t.memo || ""));
}

// cancel과 짝이 되는 원래 결제 (없으면 null). used: 이미 짝지어진 거래 id
export function findOriginal(cancel, transactions, used = new Set()) {
  if (!isCancelTx(cancel) || !/^\d{4}-\d{2}-\d{2}$/.test(String(cancel.date || ""))) return null;
  const key = merchantKey(cancel.content);
  if (!key) return null;
  const from = shift(cancel.date, -CANCEL_WINDOW_DAYS);
  const cands = transactions.filter((t) => t.id !== cancel.id && !used.has(t.id) && t.type === "지출" && n(t.amount) === n(cancel.amount)
    && String(t.date) >= from && String(t.date) <= String(cancel.date) && merchantKey(t.content) === key);
  if (!cands.length) return null;
  cands.sort((a, b) => (b.smsSource === cancel.smsSource) - (a.smsSource === cancel.smsSource) || String(b.date).localeCompare(String(a.date)));
  return cands[0];
}

// 거래 목록 안의 결제·취소 짝 찾기 (이미 쌓인 데이터 정리용)
export function findCancelPairs(transactions = []) {
  const used = new Set();
  const pairs = [];
  const cancels = transactions.filter(isCancelTx).sort((a, b) => String(a.date).localeCompare(String(b.date)));
  for (const c of cancels) {
    const o = findOriginal(c, transactions, used);
    if (o) { used.add(o.id); used.add(c.id); pairs.push({ cancel: c, original: o }); }
  }
  return pairs;
}

// 짝지어진 결제·취소를 둘 다 지움
export function removeCancelPairs(d, pairs) {
  const drop = new Set(pairs.flatMap((p) => [p.cancel.id, p.original.id]));
  return { ...d, transactions: (d.transactions || []).filter((t) => !drop.has(t.id)) };
}

// 새로 들어온 거래(incoming)를 기존 거래(existing)에 더할 때: 취소는 원래 결제와 상계
// 반환: { add: 더할 거래, removeIds: 지울 기존 거래 id, offsets: [{cancel, original}] }
export function settleIncoming(existing = [], incoming = []) {
  const used = new Set();
  const add = [], removeIds = [], offsets = [];
  const pool = [...existing, ...incoming.filter((t) => !isCancelTx(t))];
  for (const t of incoming) {
    if (!isCancelTx(t)) { add.push(t); continue; }
    const o = findOriginal(t, pool, used);
    if (!o) { add.push({ ...t, needsReview: true }); continue; }
    used.add(o.id);
    offsets.push({ cancel: t, original: o });
    if (existing.some((e) => e.id === o.id)) removeIds.push(o.id);
  }
  const dropNew = new Set(offsets.map((x) => x.original.id));
  return { add: add.filter((t) => !dropNew.has(t.id)), removeIds, offsets };
}
