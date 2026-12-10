// 시작 체크리스트 계산 + 메뉴 구조 테스트
import { setupSteps, setupProgress, isSnoozed, snoozeUntil, cardsNeedingPayDay } from "../src/setupChecklist.js";
import { GROUPS, ALL_TABS, TAB_INFO, groupOf, lastTabOf, rememberTab } from "../src/navigation.js";

let fail = 0;
const t = (name, ok) => { console.log(`${ok ? "✓" : "✗"} ${name}`); if (!ok) fail++; };
const mem = () => { const m = {}; return { getItem: (k) => m[k] ?? null, setItem: (k, v) => { m[k] = String(v); } }; };

const empty = { transactions: [], accounts: [{ name: "현대카드", type: "카드", active: true }, { name: "통장", type: "은행", active: true }], budgets: [{ cat1: "식비", budget: 100 }], settings: {} };
let s = setupSteps({ data: empty });
t("6단계", s.length === 6);
t("새 사용자 0개 완료, 다음은 첫 거래", setupProgress(s).done === 0 && setupProgress(s).next.id === "firstTx");
t("결제일 없는 카드 안내에 이름", s.find((x) => x.id === "cards").desc.includes("현대카드"));
t("체크카드(payDay 0)는 결제일 정한 것으로 봄", cardsNeedingPayDay([{ name: "체크", type: "카드", active: true, payDay: 0 }]).length === 0);
t("비활성 카드는 묻지 않음", cardsNeedingPayDay([{ name: "옛카드", type: "카드", active: false }]).length === 0);
const full = { ...empty, transactions: [{ id: 1 }], accounts: [{ name: "현대카드", type: "카드", active: true, payDay: 14 }], settings: { setup: { budget: true } } };
s = setupSteps({ data: full, loggedIn: true, pushOn: true, smsOn: true });
t("모두 하면 완료", setupProgress(s).complete);
t("예산을 모두 0으로 두면 예산 미완료", !setupSteps({ data: { ...full, budgets: [] }, loggedIn: true }).find((x) => x.id === "budget").done);
t("알림·문자 상태를 모르면(null) 미완료", !setupSteps({ data: full, loggedIn: true }).find((x) => x.id === "notify").done);
t("알림·문자는 로그인 필요 표시", s.filter((x) => x.needsLogin).map((x) => x.id).join() === "notify,sms");
const now = new Date("2026-12-10T00:00:00Z");
t("나중에: 7일 숨김", isSnoozed({ setup: { snoozedUntil: snoozeUntil(now) } }, new Date("2026-12-16T00:00:00Z")));
t("나중에: 7일 지나면 다시", !isSnoozed({ setup: { snoozedUntil: snoozeUntil(now) } }, new Date("2026-12-18T00:00:00Z")));

t("메뉴 6묶음", GROUPS.length === 6);
t("화면 20개, 중복 없음", ALL_TABS.length === 20 && new Set(ALL_TABS).size === 20);
t("모든 화면에 이름·설명", ALL_TABS.every((id) => TAB_INFO[id]?.label && TAB_INFO[id]?.desc));
t("이름 중복 없음", new Set(ALL_TABS.map((id) => TAB_INFO[id].label)).size === 20);
t("모르는 화면은 홈 묶음", groupOf("없는화면").id === "home");
const st = mem();
t("처음엔 묶음 첫 화면", lastTabOf(groupOf("budget"), st) === "transactions");
rememberTab("budget", st);
t("마지막으로 본 화면 기억", lastTabOf(groupOf("budget"), st) === "budget");
t("다른 묶음은 영향 없음", lastTabOf(groupOf("assets"), st) === "assets");

if (fail) { console.log(`\n❌ ${fail}개 실패`); process.exit(1); }
console.log("\n✅ 시작 체크리스트·메뉴 테스트 통과");
