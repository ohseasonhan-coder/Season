// 말·한 줄로 거래 기록(src/voiceEntry.js) 테스트
// 실행: node scripts/test-voice-entry.mjs
import { parseVoiceEntry, parseKoreanAmount } from "../src/voiceEntry.js";
import { learnFromTransaction, merchantKey } from "../src/merchantRules.js";

let failed = 0;
const t = (name, fn) => { try { fn(); console.log("  ✓ " + name); } catch (e) { failed++; console.log("  ✗ " + name + " — " + e.message); } };
const eq = (a, b, m) => { const A = JSON.stringify(a), B = JSON.stringify(b); if (A !== B) throw new Error(`${m}: ${A} ≠ ${B}`); };
const NOW = new Date(2026, 11, 9, 12);
const ACC = [{ name: "현대카드", type: "카드", active: true }, { name: "신한은행", type: "통장", active: true }, { name: "현금", type: "현금", active: true }];
const p = (s, o = {}) => parseVoiceEntry(s, { accounts: ACC, now: NOW, ...o });
const pick = (r) => r.error || [r.tx.date, r.tx.type, r.tx.amount, r.tx.content, r.tx.cat1, r.tx.type === "수입" ? r.tx.inAccount : r.tx.outAccount, r.tx.needsReview];

t("한국어 금액", () => {
  eq(["만", "1만2천", "구천오백", "12,000", "1.5만", "삼십만", "천이백", "350만", "만오천"].map(parseKoreanAmount), [10000, 12000, 9500, 12000, 15000, 300000, 1200, 3500000, 15000], "금액");
});
t("기본: 내용·금액·계좌, 오늘 날짜", () => {
  eq(pick(p("점심 9천원 현대카드")), ["2026-12-09", "지출", 9000, "점심", "식비", "현대카드", false], "점심");
  eq(pick(p("스타벅스 4,500원 현대카드로")), ["2026-12-09", "지출", 4500, "스타벅스", "식비", "현대카드", false], "조사 '로'");
  eq(pick(p("회식 1.5만원 현대카드로 결제했어")), ["2026-12-09", "지출", 15000, "회식", "식비", "현대카드", false], "군말 제거");
});
t("날짜: 어제·그제·N월 N일·N일", () => {
  eq(p("어제 택시 만 오천원").tx.date, "2026-12-08", "어제 + 띄어 쓴 금액");
  eq(p("그저께 커피 4천원").tx.date, "2026-12-07", "그저께");
  eq(p("12월 3일 주유 7만원 현대").tx.date, "2026-12-03", "N월 N일 + 계좌 앞부분");
  eq(p("11월 30일 주유 7만원").tx.date, "2026-11-30", "지난달");
  eq(p("5일 약국 8천원").tx.date, "2026-12-05", "이번 달 N일");
});
t("계좌를 말하지 않으면 현금, 현금 계좌도 없으면 첫 계좌 + 확인 필요", () => {
  eq(pick(p("장보기 3만2천원")), ["2026-12-09", "지출", 32000, "장보기", "식비", "현금", false], "현금");
  const r = parseVoiceEntry("장보기 3만2천원", { accounts: ACC.slice(0, 2), now: NOW });
  eq([r.tx.outAccount, r.tx.needsReview], ["현대카드", true], "추정");
});
t("수입: 받았어·입금·월급 → 입금 계좌, 카드 제외", () => {
  eq(pick(p("월급 350만원 신한은행 입금")), ["2026-12-09", "수입", 3500000, "월급", "근로소득", "신한은행", false], "월급");
  eq(pick(p("용돈 5만원 받았어")), ["2026-12-09", "수입", 50000, "용돈", "기타수입", "현금", false], "용돈");
});
t("원 없이 숫자만 말해도 금액으로", () => {
  eq(pick(p("택시 12000")), ["2026-12-09", "지출", 12000, "택시", "교통", "현금", false], "택시");
});
t("금액이 없으면 안내", () => {
  eq(p("점심 먹었어").error, "금액을 못 찾았어요. 예: '점심 9천원 현대카드'", "오류");
  eq(p("").error, "내용이 비어 있어요", "빈 값");
});
t("모르는 지출은 확인 필요 → 고치면 학습 → 다음엔 바로", () => {
  const r = p("뜨개공방 3만원 현대카드");
  eq([r.tx.cat1, r.tx.needsReview, r.tx.voiceEntry], ["기타지출", true, true], "처음");
  const learning = learnFromTransaction(undefined, r.tx, { ...r.tx, cat1: "취미여행", cat2: "문화" });
  eq(learning.merchants[merchantKey("뜨개공방")].cat1, "취미여행", "학습");
  const r2 = p("뜨개공방 2만원", { learning });
  eq([r2.tx.cat1, r2.tx.cat2, r2.tx.needsReview], ["취미여행", "문화", false], "다음");
});
console.log(failed ? `\n❌ ${failed}건 실패` : "\n✅ 말로 기록 테스트 통과");
process.exit(failed ? 1 : 0);
