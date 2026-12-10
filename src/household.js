// ─── 가족과 함께 보기: 권한 규칙 ─────────────────────────────────────────────
// 대표 사용자가 가족마다 볼 수 있는 범위와 입력 권한을 정함. 서버 규칙(docs/13_HOUSEHOLD.sql)과 같은 내용
//   tx      거래: summary(합계만) | view(거래 보기) | add(보기 + 입력, 본인이 입력한 것만 수정) | edit(보기 + 입력·수정·삭제)
//   budget  예산·월말 예상 / cards 카드값·할부(거래 보기 이상) / assets 자산·부채 / invest 투자 / goals 목표 자금
// 외부 의존성 없음

export const TX_LEVELS = [
  { key: "summary", label: "합계만", hint: "월별 수입·지출 합계와 항목별 합계만 (거래 한 건씩은 안 보임)" },
  { key: "view", label: "거래 보기", hint: "거래 내역을 볼 수 있어요" },
  { key: "add", label: "보기 + 입력", hint: "거래를 입력할 수 있고, 본인이 입력한 것만 고치거나 지울 수 있어요" },
  { key: "edit", label: "보기 + 입력·수정·삭제", hint: "모든 거래를 고치거나 지울 수 있어요" },
];
export const SECTIONS = [
  { key: "budget", label: "예산·월말 예상" },
  { key: "cards", label: "카드값·할부", needsTx: true },
  { key: "assets", label: "자산·부채" },
  { key: "invest", label: "투자" },
  { key: "goals", label: "목표 자금" },
];
export const PRESETS = [
  { key: "summary", label: "합계만", desc: "이번 달 얼마 썼는지만", perms: { tx: "summary", budget: true, cards: false, assets: false, invest: false, goals: false } },
  { key: "view", label: "가계부 보기", desc: "거래·예산·카드값을 볼 수 있어요", perms: { tx: "view", budget: true, cards: true, assets: false, invest: false, goals: false } },
  { key: "write", label: "가계부 같이 쓰기", desc: "보기 + 거래 입력", perms: { tx: "add", budget: true, cards: true, assets: false, invest: false, goals: false } },
  { key: "full", label: "전체 보기", desc: "자산·투자·목표까지 모두 보기 (입력은 안 됨)", perms: { tx: "view", budget: true, cards: true, assets: true, invest: true, goals: true } },
];
const TX_KEYS = TX_LEVELS.map((t) => t.key);
const TX_RANK = { summary: 0, view: 1, add: 2, edit: 3 };

// 서버 household_clean_perms 와 같은 규칙: 모르는 키 제거, 잘못된 값은 안전한 쪽으로
export function cleanPerms(p = {}) {
  const tx = TX_KEYS.includes(p?.tx) ? p.tx : "summary";
  return {
    tx,
    budget: p?.budget === true,
    cards: p?.cards === true && TX_RANK[tx] >= 1,
    assets: p?.assets === true,
    invest: p?.invest === true,
    goals: p?.goals === true,
  };
}
export function presetOf(perms) {
  const c = cleanPerms(perms);
  const hit = PRESETS.find((p) => JSON.stringify(cleanPerms(p.perms)) === JSON.stringify(c));
  return hit ? hit.key : "custom";
}
export const canSeeTx = (perms) => TX_RANK[cleanPerms(perms).tx] >= 1;
export const canAddTx = (perms) => TX_RANK[cleanPerms(perms).tx] >= 2;
// 이 거래를 고치거나 지울 수 있는지 (add: 본인 입력분만)
export function canEditTx(perms, tx, myId) {
  const p = cleanPerms(perms);
  if (p.tx === "edit") return true;
  return p.tx === "add" && !!myId && tx?.addedBy === myId;
}
export function txLevelLabel(perms) {
  return TX_LEVELS.find((t) => t.key === cleanPerms(perms).tx)?.label || "합계만";
}
// 한 줄 설명: "보기 + 입력 · 예산·월말 예상 · 카드값·할부"
export function describePerms(perms) {
  const c = cleanPerms(perms);
  return [txLevelLabel(c), ...SECTIONS.filter((s) => c[s.key]).map((s) => s.label)].join(" · ");
}
// 세부 조정: 거래 단계를 합계만으로 낮추면 카드값도 같이 꺼짐
export function setPerm(perms, key, value) {
  return cleanPerms({ ...cleanPerms(perms), [key]: value });
}

// 공유 가계부(get_shared_book 결과 + 거래)를 앱 계산 함수에 넣을 수 있는 data 모양으로
export function sharedBookToData(book, transactions = []) {
  return {
    transactions: canSeeTx(book?.perms) ? transactions : [],
    accounts: Array.isArray(book?.accounts) ? book.accounts : [],
    budgets: Array.isArray(book?.budgets) ? book.budgets : [],
    assets: Array.isArray(book?.assets) ? book.assets : [],
    portfolio: Array.isArray(book?.portfolio) ? book.portfolio : [],
    events: Array.isArray(book?.events) ? book.events : [],
    categories: book?.categories || {},
    settings: { ...(book?.fx || {}), fixedTransactionRules: Array.isArray(book?.fixedRules) ? book.fixedRules : [], currentAge: book?.currentAge },
  };
}

// 가족이 대표 가계부에 넣을 거래 (서버 규칙상 addedBy가 본인이어야 저장됨)
// add 권한이면 대표가 확인하도록 needsReview
export function memberTransaction(tx, { perms, myId, myLabel, id }) {
  const base = { ...tx, id, addedBy: myId, addedByLabel: String(myLabel || "가족").slice(0, 20), addedAt: new Date().toISOString() };
  if (cleanPerms(perms).tx === "add") base.needsReview = true;
  return base;
}

// 초대 코드 정리: 소문자·공백·하이픈 섞여도 같은 코드로
export function normalizeInviteCode(s) {
  const c = String(s || "").toUpperCase().replace(/[^0-9A-Z]/g, "");
  return c.length === 10 ? `${c.slice(0, 4)}-${c.slice(4, 8)}-${c.slice(8)}` : c;
}
export function inviteLink(origin, code) {
  return `${String(origin || "").replace(/\/$/, "")}/?join=${encodeURIComponent(normalizeInviteCode(code))}`;
}
