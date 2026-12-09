// ─── 여러 거래 한꺼번에 수정·삭제 ─────────────────────────────────────────────
// 거래내역에서 체크한 거래의 분류·계좌를 한 번에 바꾸거나, '확인 완료' 처리, 삭제
// 문자로 들어온 거래를 바꾸면 분류 자동 학습(merchantRules.js)에도 반영
import { learnFromTransaction } from "./merchantRules.js";

// patch: { cat1?, cat2?, account?, markReviewed? }
//  - 분류: 선택한 거래가 모두 같은 구분(지출/수입)일 때만 (구분마다 분류 목록이 다름)
//  - 계좌: 지출은 출금계좌, 수입은 입금계좌를 바꿈. 자산이동은 어느 쪽인지 애매해 건너뜀
export function bulkUpdate(d, ids, patch = {}) {
  const sel = new Set(ids);
  let learning = d.settings?.smsLearning;
  let changed = 0, skipped = 0;
  const transactions = (d.transactions || []).map((t) => {
    if (!sel.has(t.id)) return t;
    let row = { ...t };
    if (patch.cat1) { row.cat1 = patch.cat1; row.cat2 = patch.cat2 || ""; }
    if (patch.account) {
      if (t.type === "지출") row.outAccount = patch.account;
      else if (t.type === "수입") row.inAccount = patch.account;
      else { skipped++; if (!patch.cat1 && !patch.markReviewed) return t; }
    }
    const reviewed = patch.markReviewed || ((patch.cat1 || patch.account) && t.needsReview);
    if (reviewed && t.needsReview) { row.needsReview = false; row.accountGuessed = false; row.memo = String(row.memo || "").replace(/\s*·\s*계좌 확인 필요\([^)]*\)/, ""); }
    const same = JSON.stringify(row) === JSON.stringify(t);
    if (same) return t;
    if (t.smsImported) learning = learnFromTransaction(learning, t, row);
    changed++;
    return row;
  });
  const settings = learning !== d.settings?.smsLearning ? { ...d.settings, smsLearning: learning } : d.settings;
  return { data: { ...d, settings, transactions }, changed, skipped };
}

export function bulkDelete(d, ids) {
  const sel = new Set(ids);
  const transactions = (d.transactions || []).filter((t) => !sel.has(t.id));
  return { data: { ...d, transactions }, removed: (d.transactions || []).length - transactions.length };
}
