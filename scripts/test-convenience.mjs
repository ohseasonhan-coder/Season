// 편의 기능 테스트: 자주 쓰는 거래(src/frequentTx.js), 여러 거래 한꺼번에 수정(src/bulkEdit.js)
// 실행: node scripts/test-convenience.mjs
import { frequentTransactions } from "../src/frequentTx.js";
import { bulkUpdate, bulkDelete } from "../src/bulkEdit.js";
import { merchantKey } from "../src/merchantRules.js";

let failed = 0;
const t = (name, fn) => { try { fn(); console.log("  ✓ " + name); } catch (e) { failed++; console.log("  ✗ " + name + " — " + e.message); } };
const eq = (a, b, m) => { const A = JSON.stringify(a), B = JSON.stringify(b); if (A !== B) throw new Error(`${m}: ${A} ≠ ${B}`); };
const NOW = new Date(2026, 11, 9, 12, 0, 0);
const tx = (id, date, content, amount, extra = {}) => ({ id, date, type: "지출", cat1: "식비", cat2: "외식", outAccount: "현대카드", content, amount, ...extra });

t("자주 쓰는 거래: 2번 이상 반복, 많이 쓴 순, 금액은 가장 최근", () => {
  const f = frequentTransactions([
    tx("1", "2026-12-01", "회사 점심", 9000), tx("2", "2026-12-03", "회사 점심", 9500), tx("3", "2026-12-05", "회사 점심", 8800),
    tx("4", "2026-12-02", "주유", 60000, { cat1: "교통", cat2: "주유" }), tx("5", "2026-12-06", "주유", 55000, { cat1: "교통", cat2: "주유" }),
    tx("6", "2026-12-04", "한 번만", 1000),
  ], { now: NOW });
  eq(f.map((x) => [x.name, x.count, x.amount]), [["회사 점심", 3, 8800], ["주유", 2, 55000]], "목록");
});
t("90일 지난 거래·미래 거래·고정거래·템플릿과 같은 거래는 제외", () => {
  const f = frequentTransactions([
    tx("1", "2026-08-01", "옛날", 1000), tx("2", "2026-08-02", "옛날", 1000),
    tx("3", "2026-12-20", "미래", 1000), tx("4", "2026-12-21", "미래", 1000),
    tx("5", "2026-12-01", "넷플릭스", 17000, { fixedRuleId: "r1" }), tx("6", "2026-11-01", "넷플릭스", 17000, { fixedRuleId: "r1" }),
    tx("7", "2026-12-01", "템플릿커피", 4500), tx("8", "2026-12-02", "템플릿커피", 4500),
  ], { now: NOW, exclude: [{ type: "지출", name: "템플릿커피" }] });
  eq(f.length, 0, "모두 제외");
});
t("같은 내용이라도 계좌가 다르면 따로", () => {
  const f = frequentTransactions([tx("1", "2026-12-01", "점심", 9000), tx("2", "2026-12-02", "점심", 9000), tx("3", "2026-12-03", "점심", 9000, { outAccount: "삼성카드" }), tx("4", "2026-12-04", "점심", 9000, { outAccount: "삼성카드" })], { now: NOW });
  eq(f.map((x) => x.outAccount).sort(), ["삼성카드", "현대카드"], "2개");
});

const base = () => ({
  settings: {}, transactions: [
    tx("a", "2026-12-01", "해밀상회", 1000, { cat1: "기타지출", cat2: "기타", smsImported: true, needsReview: true, smsSource: "롯데", smsChannel: "card", accountGuessed: true, memo: "문자 자동입력 · 롯데 · 계좌 확인 필요(롯데)" }),
    tx("b", "2026-12-02", "해밀상회", 2000, { cat1: "기타지출", cat2: "기타", smsImported: true, needsReview: true, smsSource: "롯데", smsChannel: "card" }),
    { id: "c", date: "2026-12-03", type: "수입", cat1: "근로소득", cat2: "월급", inAccount: "급여통장", content: "월급", amount: 3000000 },
    { id: "d", date: "2026-12-04", type: "자산이동", cat1: "계좌이체", cat2: "내계좌간이체", inAccount: "ISA", outAccount: "급여통장", content: "ISA", amount: 100000 },
  ],
});
t("분류 한꺼번에 바꾸기: 확인 필요 해제 + 문자 거래는 학습", () => {
  const { data, changed } = bulkUpdate(base(), ["a", "b"], { cat1: "식비", cat2: "식재료" });
  const by = Object.fromEntries(data.transactions.map((x) => [x.id, x]));
  eq([changed, by.a.cat1, by.b.cat2, by.a.needsReview, by.b.needsReview], [2, "식비", "식재료", false, false], "결과");
  eq(/계좌 확인 필요/.test(by.a.memo), false, "메모 정리");
  eq(data.settings.smsLearning.merchants[merchantKey("해밀상회")].cat1, "식비", "학습");
});
t("계좌 한꺼번에 바꾸기: 지출은 출금, 수입은 입금, 자산이동은 건너뜀", () => {
  const { data, changed, skipped } = bulkUpdate(base(), ["a", "c", "d"], { account: "삼성카드" });
  const by = Object.fromEntries(data.transactions.map((x) => [x.id, x]));
  eq([by.a.outAccount, by.c.inAccount, by.d.inAccount, by.d.outAccount, changed, skipped], ["삼성카드", "삼성카드", "ISA", "급여통장", 2, 1], "결과");
  eq(data.settings.smsLearning.accounts["롯데:card"].out, "삼성카드", "카드 계좌 학습");
});
t("확인 완료만 처리, 선택 안 한 거래는 그대로", () => {
  const before = base();
  const { data, changed } = bulkUpdate(before, ["b"], { markReviewed: true });
  eq([changed, data.transactions[1].needsReview, data.transactions[0].needsReview], [1, false, true], "b만");
  eq(data.transactions[2] === before.transactions[2], true, "다른 거래는 같은 객체 유지");
});
t("한꺼번에 삭제", () => {
  const { data, removed } = bulkDelete(base(), ["a", "c", "없는id"]);
  eq([removed, data.transactions.map((x) => x.id)], [2, ["b", "d"]], "삭제");
});
console.log(failed ? `\n❌ ${failed}건 실패` : "\n✅ 편의 기능 테스트 통과");
process.exit(failed ? 1 : 0);
