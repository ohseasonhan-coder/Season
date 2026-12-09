// 승인취소 자동 상계(src/cancelMatch.js) 테스트
// 실행: node scripts/test-cancel-match.mjs
import { parseSmsMessages, setSmsClock } from "../src/smsParser.js";
import { isCancelTx, findOriginal, findCancelPairs, removeCancelPairs, settleIncoming } from "../src/cancelMatch.js";

setSmsClock(() => new Date(2026, 11, 9, 12, 0, 0));
let failed = 0;
const t = (name, fn) => { try { fn(); console.log("  ✓ " + name); } catch (e) { failed++; console.log("  ✗ " + name + " — " + e.message); } };
const eq = (a, b, m) => { const A = JSON.stringify(a), B = JSON.stringify(b); if (A !== B) throw new Error(`${m}: ${A} ≠ ${B}`); };
const OUT = ["현대카드", "신한카드"];
const pay = (id, date, content, amount, extra = {}) => ({ id, date, type: "지출", cat1: "식비", cat2: "외식", amount, outAccount: "현대카드", content, smsSource: "현대", ...extra });

t("파서가 만든 승인취소 거래를 취소로 인식", () => {
  const [c] = parseSmsMessages("[Web발신]\n현대카드 승인취소\n홍*동님\n23,000원\n12/09 18:00\n해밀상회", [], OUT);
  eq([c.type, c.content, isCancelTx(c)], ["수입", "해밀상회 (취소)", true], "취소");
  const [p] = parseSmsMessages("[Web발신]\n현대카드 승인\n홍*동님\n23,000원 일시불\n12/08 18:00\n해밀상회", [], OUT);
  eq(isCancelTx(p), false, "일반 결제는 아님");
});
t("원래 결제 찾기: 같은 가게·같은 금액·60일 안, 가장 최근 것", () => {
  const cancel = { id: "c", date: "2026-12-09", type: "수입", content: "해밀상회 (취소)", amount: 23000, smsSource: "현대" };
  const txs = [pay("old", "2026-09-01", "해밀상회", 23000), pay("p1", "2026-12-01", "해밀상회", 23000), pay("p2", "2026-12-05", "해밀상회", 23000),
    pay("diff", "2026-12-06", "해밀상회", 24000), pay("other", "2026-12-07", "다른가게", 23000), pay("future", "2026-12-10", "해밀상회", 23000)];
  eq(findOriginal(cancel, txs).id, "p2", "12/05 결제");
  eq(findOriginal(cancel, txs, new Set(["p2"])).id, "p1", "이미 짝지은 건 건너뜀");
  eq(findOriginal({ ...cancel, amount: 10000 }, txs), null, "부분 취소(금액 다름)는 못 찾음");
});
t("새 문자: 취소는 원래 결제와 함께 지우고, 다른 거래는 그대로 추가", () => {
  const existing = [pay("p1", "2026-12-05", "해밀상회", 23000), pay("keep", "2026-12-06", "점심", 9000)];
  const incoming = [{ id: "c", date: "2026-12-09", type: "수입", content: "해밀상회 (취소)", amount: 23000, smsSource: "현대", memo: "승인취소" }, pay("new", "2026-12-09", "커피", 4500)];
  const r = settleIncoming(existing, incoming);
  eq([r.removeIds, r.add.map((x) => x.id), r.offsets.length], [["p1"], ["new"], 1], "상계");
});
t("원래 결제를 못 찾은 취소는 환급으로 남기고 확인 필요", () => {
  const r = settleIncoming([], [{ id: "c", date: "2026-12-09", type: "수입", content: "해밀상회 (취소)", amount: 23000 }]);
  eq([r.add.length, r.add[0].needsReview, r.removeIds.length], [1, true, 0], "남김");
});
t("한 번에 붙여넣은 결제+취소도 서로 상계 (둘 다 추가 안 함)", () => {
  const r = settleIncoming([], [pay("p", "2026-12-08", "해밀상회", 23000), { id: "c", date: "2026-12-09", type: "수입", content: "해밀상회 (취소)", amount: 23000 }]);
  eq([r.add.length, r.removeIds.length, r.offsets.length], [0, 0, 1], "둘 다 사라짐");
});
t("같은 결제 2번 + 취소 1번이면 결제 1건만 남음", () => {
  const txs = [pay("p1", "2026-12-01", "해밀상회", 23000), pay("p2", "2026-12-02", "해밀상회", 23000), { id: "c", date: "2026-12-03", type: "수입", content: "해밀상회 (취소)", amount: 23000, memo: "승인취소" }];
  const pairs = findCancelPairs(txs);
  eq(pairs.map((p) => [p.original.id, p.cancel.id]), [["p2", "c"]], "짝");
  eq(removeCancelPairs({ transactions: txs }, pairs).transactions.map((x) => x.id), ["p1"], "남은 거래");
});
t("일반 환불 수입(취소 표시 없음)은 건드리지 않음", () => {
  eq(findCancelPairs([pay("p", "2026-12-01", "해밀상회", 23000), { id: "r", date: "2026-12-02", type: "수입", content: "해밀상회", amount: 23000, cat1: "금융소득" }]).length, 0, "짝 없음");
});
console.log(failed ? `\n❌ ${failed}건 실패` : "\n✅ 승인취소 상계 테스트 통과");
process.exit(failed ? 1 : 0);
