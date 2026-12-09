// 결제 문자 파서(src/smsParser.js) 테스트 — 앱과 서버(sms-ingest)가 같은 파서를 씀
// 실행: node scripts/test-sms-parser.mjs

import { parseSmsText, parsePaymentSms, parseSmsMessages, setSmsClock } from "../src/smsParser.js";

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

// ── 정밀 파서: 카드사·은행별 실제 형식 ───────────────────────────────────────
const IN = ["급여통장", "카카오뱅크"], OUT = ["급여통장", "신한카드", "국민카드", "카카오뱅크"];
const CASES = [
  ["신한 승인", "[Web발신]\n신한카드(1234)승인 홍*동 45,000원(일시불)12/09 19:21 스타벅스강남점 누적1,234,567원", { amount: 45000, type: "지출", content: "스타벅스강남점", cat: "식비/커피/간식", out: "신한카드" }],
  ["KB 여러 줄(누적 금액을 거래로 오인하지 않음)", "[Web발신]\nKB국민카드1234승인\n홍*동님\n12,900원 일시불\n12/08 12:30\n배달의민족\n누적345,000원", { amount: 12900, type: "지출", content: "배달의민족", cat: "식비/배달", out: "국민카드", date: "2026-12-08" }],
  ["삼성(계좌 없음 → 확인 필요)", "[Web발신]\n삼성카드승인 1234 홍*동 8,500원 일시불 12/09 08:10 GS25역삼점 누적500,000원", { amount: 8500, content: "GS25역삼점", cat: "생활/생필품", review: true }],
  ["현대", "[현대카드]승인 홍*동 32,000원 일시불 12/09 13:05 쿠팡 누적1,000,000원", { amount: 32000, content: "쿠팡", cat: "생활/생필품" }],
  ["롯데", "롯데카드 승인 홍*동 15,000원 일시불 12/09 18:30 CGV강남", { amount: 15000, content: "CGV강남", cat: "취미여행/문화" }],
  ["하나", "[Web발신]\n하나카드(1234) 홍*동님 23,400원 일시불 승인 12/09 11:20 이마트성수점", { amount: 23400, content: "이마트성수점", cat: "식비/식재료" }],
  ["우리", "[우리카드]1234승인 홍*동 6,000원 일시불 12/09 09:12 메가커피", { amount: 6000, content: "메가커피", cat: "식비/커피/간식" }],
  ["할부(하이마트는 마트 아님)", "[Web발신]\n신한카드(1234)승인 홍*동 1,200,000원(03개월)12/09 15:00 하이마트 누적2,500,000원", { amount: 1200000, content: "하이마트", cat: "생활/생필품", memo: "3개월 할부" }],
  ["카카오뱅크 체크", "[카카오뱅크] 체크카드 승인 9,800원 12/09 12:05 CU강남점 잔액1,234,000원", { amount: 9800, content: "CU강남점", out: "카카오뱅크" }],
  ["토스뱅크", "[토스뱅크] 4,500원 결제 | 이디야커피 | 잔액500,000원", { amount: 4500, content: "이디야커피", cat: "식비/커피/간식" }],
  ["급여 입금", "[신한은행] 12/09 09:00 입금 3,200,000원 급여 잔액5,000,000원", { amount: 3200000, type: "수입", content: "급여", cat: "근로소득/월급", in: "급여통장" }],
  ["승인 취소 → 환급", "[Web발신]\n신한카드(1234)승인취소 홍*동 45,000원 12/09 19:40 스타벅스강남점", { amount: 45000, type: "수입", content: "스타벅스강남점 (취소)", cat: "금융소득/환급" }],
  ["1월에 받은 12월 문자는 작년 날짜", null, null],
];
for (const [name, text, exp] of CASES) {
  if (!exp) continue;
  t(`정밀: ${name}`, () => {
    const r = parsePaymentSms(text, IN, OUT); ok(r, "인식 실패");
    if (exp.amount) ok(r.amount === exp.amount, `금액 ${r.amount}`);
    if (exp.type) ok(r.type === exp.type, `구분 ${r.type}`);
    if (exp.content) ok(r.content === exp.content, `내용 "${r.content}"`);
    if (exp.cat) ok(`${r.cat1}/${r.cat2}` === exp.cat, `카테고리 ${r.cat1}/${r.cat2}`);
    if (exp.out) ok(r.outAccount === exp.out, `출금계좌 ${r.outAccount}`);
    if (exp.in) ok(r.inAccount === exp.in, `입금계좌 ${r.inAccount}`);
    if (exp.date) ok(r.date === exp.date, `날짜 ${r.date}`);
    if (exp.memo) ok(r.memo.includes(exp.memo), `메모 ${r.memo}`);
    if (exp.review !== undefined) ok(r.needsReview === exp.review && r.memo.includes("계좌 확인 필요"), `확인 필요 표시 ${r.needsReview} / ${r.memo}`);
  });
}
t("정밀: 광고·인증번호는 거래로 만들지 않음", () => {
  ok(parsePaymentSms("[Web발신](광고) 신한카드 12월 이벤트! 최대 50,000원 캐시백 무료수신거부 080", IN, OUT) === null, "광고");
  ok(parsePaymentSms("[Web발신] 인증번호 [123456]를 입력해주세요", IN, OUT) === null, "인증번호");
});
t("정밀: 1월에 받은 12월 결제 문자는 작년 날짜", () => {
  setSmsClock(() => new Date(2027, 0, 2, 10));
  const r = parsePaymentSms("[현대카드]승인 홍*동 32,000원 일시불 12/31 13:05 쿠팡", IN, OUT);
  setSmsClock(() => new Date(2026, 11, 9, 20, 0, 0));
  ok(r.date === "2026-12-31", r.date);
});
t("여러 문자 붙여넣기: 문자별로 나눠 인식, 광고 제외", () => {
  const pasted = "[Web발신]\n신한카드(1234)승인 홍*동 45,000원(일시불)12/09 19:21 스타벅스강남점 누적1,234,567원\n\n[Web발신]\nKB국민카드1234승인\n홍*동님\n12,900원 일시불\n12/08 12:30\n배달의민족\n누적345,000원\n\n[Web발신](광고) 이벤트 최대 50,000원";
  const r = parseSmsMessages(pasted, IN, OUT);
  ok(r.length === 2 && r[0].content === "스타벅스강남점" && r[1].content === "배달의민족", JSON.stringify(r.map((x) => [x.content, x.amount])));
});

if (failed) { console.log(`\n❌ ${failed}건 실패`); process.exit(1); }
console.log("\n✅ 결제 문자 파서 테스트 통과");
