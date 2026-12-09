// 문자 거래 분류 자동 학습(src/merchantRules.js) 테스트
// 실행: node scripts/test-merchant-rules.mjs

import { parseSmsMessages, setSmsClock } from "../src/smsParser.js";
import { merchantKey, learnFromTransaction, applyLearning, applyToPendingSameMerchant, confirmReviewed, isAccountGuessed } from "../src/merchantRules.js";

setSmsClock(() => new Date(2026, 11, 9, 12, 0, 0));
let failed = 0;
const t = (name, fn) => { try { fn(); console.log("  ✓ " + name); } catch (e) { failed++; console.log("  ✗ " + name + " — " + e.message); } };
const eq = (a, b, m) => { const A = JSON.stringify(a), B = JSON.stringify(b); if (A !== B) throw new Error(`${m}: ${A} ≠ ${B}`); };

const IN = ["국민은행 급여통장", "신한은행"];
const OUT = ["국민은행 급여통장", "신한은행", "현대카드", "삼성카드"];
const SMS_UNKNOWN = "[Web발신]\n현대카드 승인\n홍*동님\n38,000원 일시불\n12/08 19:20\n해밀상회";
const SMS_UNKNOWN2 = "[Web발신]\n현대카드 승인\n홍*동님\n52,000원 일시불\n12/09 18:02\n해밀상회";
const SMS_LOTTE_CARD = "[Web발신]\n롯데카드(1234)승인 홍*동 12,000원(일시불)12/09 08:10 스타벅스강남점 누적1,234,000원";

t("가게 키: 공백·괄호·(취소) 무시", () => {
  eq(merchantKey(" 스타벅스 강남점 (취소)"), merchantKey("스타벅스강남점"), "같은 키");
});

t("처음 보는 가게는 '확인 필요'", () => {
  const [r] = parseSmsMessages(SMS_UNKNOWN, IN, OUT);
  eq([r.content, r.cat1, r.needsReview, r.smsChannel], ["해밀상회", "기타지출", true, "card"], "인식 결과");
});

t("카드사 계좌가 없으면 계좌 추정 + 확인 필요, 고친 계좌는 기억", () => {
  const [r] = parseSmsMessages(SMS_LOTTE_CARD, IN, OUT);
  eq([r.outAccount, isAccountGuessed(r), r.needsReview], ["현대카드", true, true], "롯데카드 계좌 없음 → 다른 카드로 추정");
  const learning = learnFromTransaction(undefined, r, { ...r, outAccount: "삼성카드" });
  eq(learning.accounts["롯데:card"].out, "삼성카드", "롯데카드 문자 → 사용자가 고른 계좌");
  const [r2] = parseSmsMessages(SMS_LOTTE_CARD.replace("12,000", "9,000"), IN, OUT, { learning });
  eq([r2.outAccount, r2.accountGuessed, r2.needsReview], ["삼성카드", false, false], "다음 문자는 바로 맞춤");
  eq(/계좌 확인 필요/.test(r2.memo), false, "메모의 '계좌 확인 필요' 제거");
});

t("분류를 고치면 다음 문자부터 같은 가게는 그 분류로, 확인 필요 아님", () => {
  const [r] = parseSmsMessages(SMS_UNKNOWN, IN, OUT);
  const learning = learnFromTransaction(undefined, r, { ...r, cat1: "식비", cat2: "식재료" });
  const [r2] = parseSmsMessages(SMS_UNKNOWN2, IN, OUT, { learning });
  eq([r2.cat1, r2.cat2, r2.learnedCategory, r2.needsReview], ["식비", "식재료", true, false], "자동 분류");
});

t("같은 신한이라도 통장 문자는 카드 규칙을 쓰지 않음", () => {
  const learning = { merchants: {}, accounts: { "신한:card": { out: "현대카드" } } };
  const [r] = parseSmsMessages("[신한은행] 12/09 09:00 출금 50,000원 관리비 잔액 1,000,000원", IN, OUT, { learning });
  eq([r.smsChannel, r.outAccount], ["bank", "신한은행"], "통장 출금은 신한은행 그대로");
});

t("배운 계좌가 삭제된 계좌면 적용하지 않음", () => {
  const [r] = parseSmsMessages(SMS_LOTTE_CARD, IN, OUT);
  const learning = { merchants: {}, accounts: { "롯데:card": { out: "없어진카드" } } };
  const r2 = applyLearning(r, learning, OUT);
  eq([r2.outAccount, r2.needsReview], ["현대카드", true], "그대로 추정 + 확인 필요");
});

t("승인취소 문자는 학습하지도, 규칙을 적용하지도 않음 (환급 분류 유지)", () => {
  const cancel = { smsImported: true, type: "수입", content: "해밀상회 (취소)", cat1: "금융소득", cat2: "환급", smsSource: "현대", smsChannel: "card", inAccount: "신한은행" };
  const l = learnFromTransaction(undefined, cancel, cancel);
  eq(Object.keys(l.merchants).length, 0, "가게 규칙 안 생김");
  const applied = applyLearning(cancel, { merchants: { [merchantKey("해밀상회")]: { type: "수입", cat1: "근로소득", cat2: "월급" } }, accounts: {} }, OUT);
  eq(applied.cat1, "금융소득", "취소는 환급 유지");
});

t("문자로 들어온 거래가 아니면 학습하지 않음", () => {
  const manual = { type: "지출", content: "점심", cat1: "식비", cat2: "외식", outAccount: "현대카드" };
  eq(learnFromTransaction(undefined, manual, manual), undefined, "변화 없음");
});

t("'확인할 거래'에서 저장: 확인 해제 + 같은 가게 대기 거래도 함께 정리", () => {
  const [a] = parseSmsMessages(SMS_UNKNOWN, IN, OUT);
  const [b] = parseSmsMessages(SMS_UNKNOWN2, IN, OUT);
  const [c] = parseSmsMessages(SMS_LOTTE_CARD, IN, OUT);
  const A = { ...a, id: "a" }, B = { ...b, id: "b" }, C = { ...c, id: "c" };
  const d = { settings: {}, accounts: OUT.map((name) => ({ name, active: true })), transactions: [A, B, C] };
  const { data: next, updated } = confirmReviewed(d, A, { cat1: "식비", cat2: "식재료" });
  const by = Object.fromEntries(next.transactions.map((x) => [x.id, x]));
  eq([by.a.needsReview, by.a.cat1], [false, "식비"], "확인한 거래");
  eq([by.b.cat1, by.b.needsReview, updated], ["식비", false, 1], "같은 가게 대기 거래도 식비 + 확인 완료");
  eq([by.c.needsReview, by.c.cat1], [true, "식비"], "다른 가게(스타벅스)는 분류는 원래대로, 계좌 추정이라 여전히 확인 필요");
  eq(!!next.settings.smsLearning.merchants[merchantKey("해밀상회")], true, "규칙 저장");
});

t("계좌가 추정된 대기 거래는 분류만 바뀌고 확인 필요는 유지", () => {
  const pending = { id: "p", smsImported: true, needsReview: true, type: "지출", content: "해밀상회", cat1: "기타지출", cat2: "기타", smsSource: "롯데", smsChannel: "card", outAccount: "현대카드", accountGuessed: true };
  const learning = { merchants: { [merchantKey("해밀상회")]: { type: "지출", cat1: "식비", cat2: "식재료" } }, accounts: {} };
  const { transactions, updated } = applyToPendingSameMerchant([pending], { id: "x", content: "해밀상회" }, learning, OUT);
  eq([transactions[0].cat1, transactions[0].needsReview, updated], ["식비", true, 1], "롯데카드 계좌는 아직 모름");
});

t("규칙은 최대 500개, 오래된 것부터 정리", () => {
  let l;
  for (let i = 0; i < 505; i++) {
    const tx = { smsImported: true, type: "지출", content: `가게${i}`, cat1: "식비", cat2: "외식" };
    l = learnFromTransaction(l, tx, tx, new Date(2026, 0, 1, 0, 0, i).toISOString());
  }
  eq(Object.keys(l.merchants).length, 500, "500개");
  eq(!!l.merchants[merchantKey("가게0")], false, "가장 오래된 규칙 삭제");
  eq(!!l.merchants[merchantKey("가게504")], true, "최근 규칙 유지");
});

console.log(failed ? `\n❌ ${failed}건 실패` : "\n✅ 분류 자동 학습 테스트 통과");
process.exit(failed ? 1 : 0);
