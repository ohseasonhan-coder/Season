// 자동 생성 — 직접 고치지 말고 src/merchantRules.js를 고친 뒤 node scripts/sync-functions.mjs 실행
// ─── 문자 거래 분류 자동 학습 ────────────────────────────────────────────────
// 문자·음성으로 들어온 거래의 분류·계좌를 사용자가 고치거나 '맞아요'로 확인하면 기억해 두고,
// 다음에 같은 가게·같은 카드사 문자가 오면 그대로 적용 → '확인 필요'가 점점 줄어듦
// 저장 위치: data.settings.smsLearning (계정에 동기화 → 아이폰 단축어로 받는 서버도 같은 규칙 사용)
//   merchants: { <가게키>: { name, type, cat1, cat2, count, updatedAt } }
//   accounts:  { <카드사·은행>:<card|bank>: { out?: 계좌명, in?: 계좌명, updatedAt } }  (같은 신한이라도 카드 문자와 통장 문자는 따로)
// 외부 의존성 없음 — 앱과 서버(supabase/functions/sms-ingest)가 같은 파일을 씀

export const MAX_MERCHANT_RULES = 500;
const CANCEL_SUFFIX = /\s*\(취소\)\s*$/;

export function merchantKey(content) {
  return String(content || "").replace(CANCEL_SUFFIX, "").toLowerCase().replace(/[\s()\[\]·.,_\-*/]+/g, "").slice(0, 40);
}
export function accountKey(tx) {
  const inst = String(tx?.smsSource || "");
  if (!inst || inst === "문자") return "";
  return tx.smsChannel ? `${inst}:${tx.smsChannel}` : inst;
}
export function emptyLearning() { return { merchants: {}, accounts: {} }; }
function normalized(learning) {
  const l = learning && typeof learning === "object" ? learning : {};
  return { merchants: { ...(l.merchants || {}) }, accounts: { ...(l.accounts || {}) } };
}
// 계좌를 정확히 못 맞춰 '추정'한 거래인지 (새 문자는 accountGuessed 필드, 예전 문자는 메모로 판단)
export function isAccountGuessed(tx) {
  if (typeof tx?.accountGuessed === "boolean") return tx.accountGuessed;
  return /계좌 확인 필요/.test(String(tx?.memo || ""));
}
function needsReviewAfter(tx) {
  return isAccountGuessed(tx) || tx.cat1 === "기타지출" || !tx.cat1;
}

// 문자 거래를 확인·수정했을 때 배운 내용 반영. before: 고치기 전, after: 저장할 거래
// 반환: 새 learning (바뀐 게 없으면 원래 객체)
export function learnFromTransaction(learning, before, after, now = new Date().toISOString()) {
  if (!(before?.smsImported || before?.voiceEntry) || !after) return learning;
  const next = normalized(learning);
  let changed = false;
  const isCancel = CANCEL_SUFFIX.test(String(after.content || before.content || ""));
  const key = merchantKey(after.content || before.content);
  if (key && !isCancel && after.cat1 && after.cat1 !== "기타지출" && after.cat1 !== "기타수입") {
    const prev = next.merchants[key];
    next.merchants[key] = { name: String(after.content).replace(CANCEL_SUFFIX, "").slice(0, 40), type: after.type, cat1: after.cat1, cat2: after.cat2 || "", count: (prev?.count || 0) + 1, updatedAt: now };
    changed = true;
  }
  const inst = accountKey(before);
  const side = after.type === "수입" ? "in" : after.type === "지출" ? "out" : null;
  const acct = side === "in" ? after.inAccount : side === "out" ? after.outAccount : "";
  if (inst && side && acct) {
    next.accounts[inst] = { ...(next.accounts[inst] || {}), [side]: acct, updatedAt: now };
    changed = true;
  }
  if (!changed) return learning;
  // 오래된 규칙부터 정리
  const entries = Object.entries(next.merchants);
  if (entries.length > MAX_MERCHANT_RULES) {
    entries.sort((a, b) => String(b[1].updatedAt).localeCompare(String(a[1].updatedAt)));
    next.merchants = Object.fromEntries(entries.slice(0, MAX_MERCHANT_RULES));
  }
  return next;
}

// 새로 인식한 문자 거래에 배운 규칙 적용. accountNames: 현재 쓰는 계좌 이름(없어진 계좌는 적용 안 함)
export function applyLearning(tx, learning, accountNames = []) {
  if (!(tx?.smsImported || tx?.voiceEntry) || !learning) return tx;
  const l = normalized(learning);
  let out = { ...tx };
  const isCancel = CANCEL_SUFFIX.test(String(tx.content || ""));
  const rule = l.merchants[merchantKey(tx.content)];
  if (rule && !isCancel && rule.type === tx.type) { out.cat1 = rule.cat1; out.cat2 = rule.cat2; out.learnedCategory = true; }
  const acc = l.accounts[accountKey(tx)];
  const names = new Set(accountNames);
  if (acc) {
    if (tx.type === "지출" && acc.out && (!names.size || names.has(acc.out))) { out.outAccount = acc.out; out.accountGuessed = false; out.learnedAccount = true; }
    if (tx.type === "수입" && acc.in && (!names.size || names.has(acc.in))) { out.inAccount = acc.in; out.accountGuessed = false; out.learnedAccount = true; }
    if (out.learnedAccount) out.memo = String(out.memo || "").replace(/\s*·\s*계좌 확인 필요\([^)]*\)/, "");
  }
  out.needsReview = needsReviewAfter(out);
  return out;
}

// 하나를 고쳤을 때, 아직 '확인 필요'인 같은 가게 거래에도 같은 분류 적용
// 반환: { transactions, updated(바뀐 건수) }
export function applyToPendingSameMerchant(transactions, edited, learning, accountNames = []) {
  const key = merchantKey(edited?.content);
  if (!key) return { transactions, updated: 0 };
  let updated = 0;
  const list = transactions.map((t) => {
    if (t.id === edited.id || !t.needsReview || !(t.smsImported || t.voiceEntry) || merchantKey(t.content) !== key) return t;
    const next = applyLearning(t, learning, accountNames);
    if (next.cat1 !== t.cat1 || next.cat2 !== t.cat2 || next.needsReview !== t.needsReview || next.outAccount !== t.outAccount || next.inAccount !== t.inAccount) { updated++; return next; }
    return t;
  });
  return { transactions: updated ? list : transactions, updated };
}

// '확인할 거래'에서 저장: 확인 표시 해제 + 학습 + 같은 가게 대기 거래에 적용
export function confirmReviewed(d, before, edited) {
  const row = { ...before, ...edited, needsReview: false, accountGuessed: false };
  if (row.memo) row.memo = String(row.memo).replace(/\s*·\s*계좌 확인 필요\([^)]*\)/, "");
  let list = d.transactions.map((t) => (t.id === before.id ? row : t));
  const learning = learnFromTransaction(d.settings?.smsLearning, before, row);
  let settings = d.settings;
  let updated = 0;
  if (learning !== d.settings?.smsLearning) {
    settings = { ...d.settings, smsLearning: learning };
    const r = applyToPendingSameMerchant(list, row, learning, (d.accounts || []).filter((a) => a.active).map((a) => a.name));
    list = r.transactions; updated = r.updated;
  }
  return { data: { ...d, settings, transactions: list }, updated };
}
