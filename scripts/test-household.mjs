// 가족과 함께 보기 권한 규칙(src/household.js) 테스트
// 서버 규칙(docs/13_HOUSEHOLD.sql)은 실제 DB에서 세 계정으로 따로 검증함 — 여기는 앱 쪽 규칙이 같은지 확인
import { cleanPerms, presetOf, PRESETS, canSeeTx, canAddTx, canEditTx, describePerms, setPerm, sharedBookToData, memberTransaction, normalizeInviteCode, inviteLink } from "../src/household.js";

let failed = 0;
const t = (name, fn) => { try { fn(); console.log("  ✓ " + name); } catch (e) { failed++; console.log("  ✗ " + name + " — " + e.message); } };
const eq = (a, b, m) => { const A = JSON.stringify(a), B = JSON.stringify(b); if (A !== B) throw new Error(`${m}: ${A} ≠ ${B}`); };

t("권한 정리: 모르는 키·이상한 값 제거, 서버와 같은 모양", () => {
  eq(cleanPerms({ tx: "add", budget: true, cards: true, assets: "yes", bogus: 1 }), { tx: "add", budget: true, cards: true, assets: false, invest: false, goals: false }, "정리");
  eq(cleanPerms({ tx: "admin" }).tx, "summary", "모르는 단계 → 합계만");
  eq(cleanPerms(null), { tx: "summary", budget: false, cards: false, assets: false, invest: false, goals: false }, "빈 값");
});
t("카드값은 거래 보기 이상일 때만 (합계만이면 꺼짐)", () => {
  eq(cleanPerms({ tx: "summary", cards: true }).cards, false, "합계만");
  eq(setPerm({ tx: "view", cards: true }, "tx", "summary").cards, false, "단계를 낮추면 같이 꺼짐");
});
t("프리셋 판별, 세부 조정하면 '직접 설정'", () => {
  for (const p of PRESETS) eq(presetOf(p.perms), p.key, p.key);
  eq(presetOf(setPerm(PRESETS[1].perms, "assets", true)), "custom", "직접");
});
t("보기·입력·수정 권한", () => {
  eq([canSeeTx({ tx: "summary" }), canSeeTx({ tx: "view" }), canAddTx({ tx: "view" }), canAddTx({ tx: "add" })], [false, true, false, true], "보기·입력");
  const mine = { addedBy: "m" }, owners = { id: "o1" };
  eq([canEditTx({ tx: "add" }, mine, "m"), canEditTx({ tx: "add" }, owners, "m"), canEditTx({ tx: "edit" }, owners, "m"), canEditTx({ tx: "view" }, mine, "m")], [true, false, true, false], "수정");
});
t("한 줄 설명", () => {
  eq(describePerms(PRESETS[2].perms), "보기 + 입력 · 예산·월말 예상 · 카드값·할부", "같이 쓰기");
});
t("공유 가계부 → 앱 계산용 data (합계만이면 거래를 넣지 않음)", () => {
  const book = { perms: { tx: "summary", budget: true }, budgets: [{ cat1: "식비", budget: 1 }], fixedRules: [{ id: "r" }], fx: { fxUsdKrw: 1400 } };
  const d = sharedBookToData(book, [{ id: "x" }]);
  eq([d.transactions.length, d.budgets.length, d.settings.fixedTransactionRules.length, d.settings.fxUsdKrw, d.assets.length], [0, 1, 1, 1400, 0], "모양");
  eq(sharedBookToData({ perms: { tx: "view" } }, [{ id: "x" }]).transactions.length, 1, "보기면 거래 포함");
});
t("가족이 넣는 거래: addedBy 필수, '보기 + 입력'이면 대표 확인 필요", () => {
  const a = memberTransaction({ amount: 5000 }, { perms: { tx: "add" }, myId: "m", myLabel: "아내", id: "fm-1" });
  eq([a.id, a.addedBy, a.addedByLabel, a.needsReview], ["fm-1", "m", "아내", true], "add");
  eq(memberTransaction({}, { perms: { tx: "edit" }, myId: "m", id: "x" }).needsReview, undefined, "edit은 확인 없이");
});
t("초대 코드: 소문자·하이픈 없이 입력해도 같은 코드, 링크", () => {
  eq(normalizeInviteCode(" k7qm2xrp9d "), "K7QM-2XRP-9D", "정리");
  eq(inviteLink("https://season.app/", "k7qm-2xrp-9d"), "https://season.app/?join=K7QM-2XRP-9D", "링크");
});

console.log(failed ? `\n❌ ${failed}개 실패` : "\n✅ 가족과 함께 보기 권한 테스트 통과");
process.exit(failed ? 1 : 0);
