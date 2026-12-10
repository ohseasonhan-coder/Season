// 메뉴 구조 — 20개 화면을 6개 묶음으로 정리 (화면 id는 예전 그대로라 저장된 링크·이벤트가 그대로 동작)
//   홈 / 거래·가계부 / 자산·투자 / 계획·분석 / 자동화 / 설정

export const TAB_INFO = {
  dashboard:     { icon: "◈",  label: "홈",             desc: "이번 달 요약·확인할 일" },
  transactions:  { icon: "↔",  label: "거래내역",       desc: "수입·지출·이체 기록" },
  budget:        { icon: "💰", label: "예산",           desc: "카테고리별 예산 현황" },
  monthlyReport: { icon: "🧾", label: "월간 리포트",    desc: "월별 재무 요약 리포트" },
  assets:        { icon: "🏦", label: "자산·부채",      desc: "은행·부동산·대출 잔고" },
  portfolio:     { icon: "📈", label: "투자",           desc: "주식·ETF 현재가 관리" },
  accounts:      { icon: "💳", label: "계좌·카드",      desc: "통장·카드 추가, 카드 결제일" },
  risk:          { icon: "🛡️", label: "투자 위험",      desc: "최대 낙폭·집중도·변동성" },
  goals:         { icon: "🎯", label: "목표 자금",      desc: "목표별 진행률·월 적립액" },
  planning:      { icon: "📅", label: "큰 지출 계획",   desc: "목돈 마련·이벤트 준비" },
  analysis:      { icon: "📊", label: "추세 분석",      desc: "월별 흐름·패턴 차트" },
  professional:  { icon: "🧠", label: "재무 진단",      desc: "재무비율·등급 심층 분석" },
  cfo:           { icon: "🏛️", label: "재무 점수",      desc: "종합 점수와 개선 포인트" },
  decision:      { icon: "🧭", label: "추천 할 일",     desc: "지금 하면 좋은 행동" },
  tax:           { icon: "💸", label: "세금·절세",      desc: "ISA·연금 절세 전략" },
  simulation:    { icon: "🔮", label: "은퇴 시뮬레이션", desc: "은퇴·복리 계산" },
  autoSettings:  { icon: "🔔", label: "알림·문자 연동", desc: "휴대폰 알림, 결제 문자 자동 기록, Siri" },
  automation:    { icon: "🤖", label: "자동 실행 규칙", desc: "리밸런싱·매수 트리거" },
  settings:      { icon: "⚙",  label: "기본 설정",      desc: "프로필·수익률·가족과 함께 보기" },
  data:          { icon: "💾", label: "백업·데이터",    desc: "백업·복원·내보내기·데이터 점검" },
};

export const GROUPS = [
  { id: "home",     icon: "◈",  label: "홈",          short: "홈",   tabs: ["dashboard"] },
  { id: "money",    icon: "↔",  label: "거래·가계부", short: "가계부", tabs: ["transactions", "budget", "monthlyReport"] },
  { id: "wealth",   icon: "🏦", label: "자산·투자",   short: "자산", tabs: ["assets", "portfolio", "accounts", "risk"] },
  { id: "plan",     icon: "🎯", label: "계획·분석",   short: "분석", tabs: ["goals", "planning", "cfo", "decision", "analysis", "professional", "tax", "simulation"] },
  { id: "auto",     icon: "🔔", label: "자동화",      short: "자동화", tabs: ["autoSettings", "automation"] },
  { id: "settings", icon: "⚙",  label: "설정",        short: "설정", tabs: ["settings", "data"] },
];

export const ALL_TABS = GROUPS.flatMap((g) => g.tabs);
export const groupOf = (tab) => GROUPS.find((g) => g.tabs.includes(tab)) || GROUPS[0];
export const tabLabel = (tab) => TAB_INFO[tab]?.label || tab;
export const pageTitle = (tab) => (tab === "dashboard" ? "홈" : tabLabel(tab));

// 묶음을 다시 누르면 그 묶음에서 마지막으로 보던 화면으로
const LAST_KEY = "season-group-last";
export function lastTabOf(group, storage = globalThis.localStorage) {
  try {
    const m = JSON.parse(storage?.getItem(LAST_KEY) || "{}");
    return group.tabs.includes(m[group.id]) ? m[group.id] : group.tabs[0];
  } catch { return group.tabs[0]; }
}
export function rememberTab(tab, storage = globalThis.localStorage) {
  try {
    const g = groupOf(tab);
    const m = JSON.parse(storage?.getItem(LAST_KEY) || "{}");
    m[g.id] = tab;
    storage?.setItem(LAST_KEY, JSON.stringify(m));
  } catch { /* 저장 못 해도 동작에는 문제 없음 */ }
}
