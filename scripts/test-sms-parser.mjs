// 결제 문자 파서(src/smsParser.js) 테스트 — 앱과 서버(sms-ingest)가 같은 파서를 씀
// 실행: node scripts/test-sms-parser.mjs

import { parseSmsText, setSmsClock } from "../src/smsParser.js";

setSmsClock(() => new Date(2026, 11, 9, 20, 0, 0));
const ACC = ["급여통장", "신한카드", "국민카드"];

let failed = 0;
const t = (name, fn) => { try { fn(); console.log("  ✓ " + name); } catch (e) { failed++; console.log("  ✗ " + name + " — " + e.message); } };
const ok = (c, m) => { if (!c) throw new Error(m); };
const one = (text) => { const r = parseSmsText(text, ACC, ACC); ok(r.length >= 1, "인식 실패: " + JSON.stringify(r)); return r[0]; };

const samples = [
  ["신한카드 승인", "[Web발신]\n신한카드(1234)승인 홍*동 45,000원(일시불)12/09 19:21 스타벅스강남점 누적1,234,567원", 45000, "지출"],
  ["KB국민카드 승인", "[KB국민카드]홍*동님 12/08 12:30 일시불 12,900원 배달의민족 승인", 12900, "지출"],
  ["삼성카드 승인", "삼성카드 승인 홍*동 8,500원 일시불 12/09 08:10 GS25역삼점", 8500, "지출"],
  ["입금", "[신한은행] 12/09 09:00 입금 3,200,000원 급여 잔액5,000,000원", 3200000, "수입"],
];
for (const [name, text, amount, type] of samples) {
  t(`${name}: 금액·구분 인식`, () => {
    const r = one(text);
    ok(r.amount === amount, `금액 ${r.amount} ≠ ${amount}`);
    ok(r.type === type, `구분 ${r.type} ≠ ${type}`);
    ok(/^\d{4}-\d{2}-\d{2}$/.test(r.date), "날짜 형식 " + r.date);
  });
}

t("문자에 날짜가 있으면 그 날짜 사용", () => ok(one(samples[0][1]).date === "2026-12-09", "날짜"));
t("결제 문자가 아니면 거래를 만들지 않음", () => {
  const r = parseSmsText("[Web발신] 인증번호 [123456]를 입력해주세요", ACC, ACC);
  ok(r.length === 0, "인증번호 문자를 거래로 인식: " + JSON.stringify(r));
});
t("서버 환경(localStorage 없음)에서도 동작", () => ok(typeof globalThis.localStorage === "undefined" && parseSmsText(samples[1][1], ACC, ACC).length >= 1, "실패"));

if (failed) { console.log(`\n❌ ${failed}건 실패`); process.exit(1); }
console.log("\n✅ 결제 문자 파서 테스트 통과");
