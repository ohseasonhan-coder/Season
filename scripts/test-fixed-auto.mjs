// 고정거래 자동 생성(src/fixedAuto.js) 테스트
// 실행: node scripts/test-fixed-auto.mjs

import { applyFixedAutoGeneration, initialLastAutoMonth, monthAdd, fixedTxId } from "../src/fixedAuto.js";

const at = (s) => new Date(s + "T10:00:00");           // 기기 현지 시각
const salary = { id: "r1", name: "월급", day: 25, type: "수입", cat1: "근로소득", cat2: "급여", amount: 4000000, inAccount: "급여통장", content: "월급", active: true };
const rent = { id: "r2", name: "관리비", day: 5, type: "지출", cat1: "생활", cat2: "관리비", amount: 230000, outAccount: "급여통장", content: "관리비", active: true };
const data = (rules, txs = [], extra = {}) => ({ transactions: txs, settings: { fixedTransactionRules: rules, ...extra } });

let failed = 0;
const t = (name, fn) => { try { fn(); console.log("  ✓ " + name); } catch (e) { failed++; console.log("  ✗ " + name + " — " + e.message); } };
const eq = (a, b, m) => { const A = JSON.stringify(a), B = JSON.stringify(b); if (A !== B) throw new Error(`${m}: ${A} ≠ ${B}`); };

t("지정일이 지나면 이번 달 거래 생성, 지나기 전이면 생성 안 함", () => {
  const r = applyFixedAutoGeneration(data([salary, rent]), at("2026-12-09"));
  eq(r.added.map((x) => x.date), ["2026-12-05"], "12/9: 관리비(5일)만");
  const r2 = applyFixedAutoGeneration(r.data, at("2026-12-25"));
  eq(r2.added.map((x) => x.date), ["2026-12-25"], "12/25: 월급 추가");
});

t("같은 날 여러 번 열어도 중복 생성 없음, 바뀐 게 없으면 같은 객체 반환", () => {
  const r1 = applyFixedAutoGeneration(data([rent]), at("2026-12-09"));
  const r2 = applyFixedAutoGeneration(r1.data, at("2026-12-09"));
  eq(r2.added.length, 0, "추가"); if (r2.data !== r1.data) throw new Error("새 객체를 만듦(불필요한 저장 발생)");
});

t("사용자가 지운 자동 거래는 다시 만들지 않음", () => {
  const r1 = applyFixedAutoGeneration(data([rent]), at("2026-12-09"));
  const deleted = { ...r1.data, transactions: [] };
  eq(applyFixedAutoGeneration(deleted, at("2026-12-20")).added.length, 0, "재생성");
});

t("같은 내용을 이미 수동 입력했으면 건너뜀", () => {
  const manual = { id: "m1", date: "2026-12-05", type: "지출", amount: 230000, content: "관리비" };
  const r = applyFixedAutoGeneration(data([rent], [manual]), at("2026-12-09"));
  eq(r.added.length, 0, "추가"); eq(r.data.settings.fixedTransactionRules[0].lastAutoMonth, "2026-12", "기록");
});

t("오래 안 열었으면 최근 3개월까지만 소급", () => {
  const old = { ...rent, lastAutoMonth: "2026-06" };
  const r = applyFixedAutoGeneration(data([old]), at("2026-12-09"));
  eq(r.added.map((x) => x.date), ["2026-10-05", "2026-11-05", "2026-12-05"], "소급");
});

t("연도가 바뀌어도 정상", () => {
  const r = applyFixedAutoGeneration(data([{ ...rent, lastAutoMonth: "2026-12" }]), at("2027-01-06"));
  eq(r.added.map((x) => x.date), ["2027-01-05"], "1월"); eq(monthAdd("2026-12", 1), "2027-01", "monthAdd");
});

t("두 기기에서 따로 생성해도 같은 id → 동기화 시 1건", () => {
  const a = applyFixedAutoGeneration(data([rent]), at("2026-12-09")).added[0];
  const b = applyFixedAutoGeneration(data([rent]), at("2026-12-10")).added[0];
  eq(a.id, b.id, "id"); eq(a.id, fixedTxId("r2", "2026-12"), "형식");
});

t("자동 생성 끄기·비활성 규칙은 생성 안 함", () => {
  eq(applyFixedAutoGeneration(data([rent], [], { autoGenerateFixed: false }), at("2026-12-09")).added.length, 0, "끄기");
  eq(applyFixedAutoGeneration(data([{ ...rent, active: false }]), at("2026-12-09")).added.length, 0, "비활성");
});

t("새 규칙: 이번 달 지정일이 지났으면 다음 달부터, 안 지났으면 이번 달부터", () => {
  eq(initialLastAutoMonth(5, at("2026-12-09")), "2026-12", "지남");
  eq(initialLastAutoMonth(25, at("2026-12-09")), "2026-11", "안 지남");
});

t("29~31일 규칙은 28일로 처리 (2월 등 짧은 달 대비)", () => {
  const r = applyFixedAutoGeneration(data([{ ...rent, day: 31 }]), at("2027-02-28"));
  eq(r.added.map((x) => x.date), ["2027-02-28"], "28일");
});

t("한국 시간 오전(UTC로는 전날)에도 오늘 날짜 기준", () => {
  // 2026-12-01 08:00 KST = 2026-11-30 23:00 UTC. 1일 규칙은 12월분이 생성돼야 함
  const kstMorning = new Date(2026, 11, 1, 8, 0, 0);
  const r = applyFixedAutoGeneration(data([{ ...rent, day: 1, lastAutoMonth: "2026-11" }]), kstMorning);
  eq(r.added.map((x) => x.date), ["2026-12-01"], "날짜");
});

if (failed) { console.log(`\n❌ ${failed}건 실패`); process.exit(1); }
console.log("\n✅ 고정거래 자동 생성 테스트 통과");
