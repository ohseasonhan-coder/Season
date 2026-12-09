// 자동 생성 — 직접 고치지 말고 src/voiceEntry.js를 고친 뒤 node scripts/sync-functions.mjs 실행
// ─── 말·한 줄로 거래 기록 ───────────────────────────────────────────────────
// "점심 9천원 현대카드", "어제 택시 만 오천원", "용돈 5만원 받았어" → 거래 1건
//  - 금액: 9천원 · 1만2천원 · 12,000원 · 만원 · 구천원 · 만 오천 원 · (원 없이) 9000
//  - 날짜: 오늘(기본) · 어제 · 그제/그저께 · 12월 3일 · 3일
//  - 계좌: 계좌 이름 또는 앞부분('현대' → 현대카드), 없으면 '현금' 계좌 → 그것도 없으면 첫 계좌로 넣고 확인 필요
//  - 구분: 받았/입금/월급/용돈 받… → 수입, 그 외 지출
//  - 분류: 배운 규칙(merchantRules) → 가게 이름 규칙 → 자주 쓰는 말(점심·장보기…) → 모르면 기타지출 + 확인 필요
// 외부 의존성 없음 — 앱(빠른 입력)과 서버(Siri 단축어, supabase/functions/sms-ingest)가 같은 파일을 씀
import { categorizeMerchant, guessCategory, guessSubcategory } from "./smsParser.js";
import { applyLearning } from "./merchantRules.js";

const DIGIT = { 영: 0, 공: 0, 일: 1, 이: 2, 삼: 3, 사: 4, 오: 5, 육: 6, 륙: 6, 칠: 7, 팔: 8, 구: 9 };
const SMALL = { 십: 10, 백: 100, 천: 1000 };
const NUM_TOKEN = /^[0-9,.일이삼사오육륙칠팔구영공십백천만억]+원?$/;
const HAS_UNIT_OR_DIGIT = /[0-9십백천만억]/;

// "1만2천" → 12000, "구천오백" → 9500, "만" → 10000, "12,000" → 12000, "1.5만" → 15000
export function parseKoreanAmount(str) {
  const s = String(str || "").replace(/[\s,원]/g, "");
  if (!s) return 0;
  if (/^\d+(\.\d+)?$/.test(s)) return Math.round(Number(s));
  let total = 0, section = 0, num = null, i = 0;
  const flushBig = (mult) => { total += ((section + (num ?? 0)) || 1) * mult; section = 0; num = null; };
  while (i < s.length) {
    const c = s[i];
    const m = s.slice(i).match(/^\d+(\.\d+)?/);
    if (m) { num = Number(m[0]); i += m[0].length; continue; }
    if (c in DIGIT) { num = DIGIT[c]; i++; continue; }
    if (c in SMALL) { section += (num ?? 1) * SMALL[c]; num = null; i++; continue; }
    if (c === "만") { flushBig(10000); i++; continue; }
    if (c === "억") { flushBig(100000000); i++; continue; }
    return 0;
  }
  return Math.round(total + section + (num ?? 0));
}

const VOICE_WORDS = [
  [/점심|저녁|아침|식사|밥|회식|술|외식|야식|삼겹살|곱창|떡볶이|짜장|짬뽕|라면|햄버거|국수|칼국수|찌개/, "식비", "외식"],
  [/장보기|장 봄|장봤|반찬|식료품/, "식비", "식재료"],
  [/간식|빵|디저트|아이스크림/, "식비", "커피/간식"],
  [/배달/, "식비", "배달"],
  [/주차/, "교통", "주차"],
  [/기름|주유/, "교통", "주유"],
  [/교통|버스|지하철|기차/, "교통", "대중교통"],
  [/약|병원|진료/, "생활", "의료"],
  [/옷|신발/, "생활", "의류"],
  [/미용실|머리/, "생활", "미용"],
  [/선물|축의금|조의금|경조사/, "가족", "기타"],
];
const INCOME_RE = /받았|받음|받은|입금|월급|급여|용돈 ?받|환급|수입|들어왔/;
const FILLER = /(썼어요|썼어|썼음|썼다|쓴 거|지출|기록해 ?줘|기록|결제했어|결제|했어요|했어|입금됐어|입금|들어왔어|받았어요|받았어|받음|받은|사용)/g;

function pad2(x) { return String(x).padStart(2, "0"); }
function ymd(d) { return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; }

function pickDate(text, now) {
  let t = text, date = ymd(now);
  const rel = [[/그저께|그제/, -2], [/어제/, -1], [/오늘/, 0]];
  for (const [re, k] of rel) if (re.test(t)) { date = ymd(new Date(now.getFullYear(), now.getMonth(), now.getDate() + k)); t = t.replace(re, " "); return { date, rest: t }; }
  const md = t.match(/(\d{1,2})\s*월\s*(\d{1,2})\s*일/);
  if (md) {
    const m = Number(md[1]), d = Number(md[2]);
    const y = m > now.getMonth() + 1 ? now.getFullYear() - 1 : now.getFullYear();
    return { date: `${y}-${pad2(m)}-${pad2(d)}`, rest: t.replace(md[0], " ") };
  }
  const dOnly = t.match(/(?:^|\s)(\d{1,2})\s*일(?=\s|$|에)/);
  if (dOnly && Number(dOnly[1]) >= 1 && Number(dOnly[1]) <= now.getDate()) {
    return { date: `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(Number(dOnly[1]))}`, rest: t.replace(dOnly[0], " ") };
  }
  return { date, rest: t };
}

// 금액 찾기: '원'이 붙은 덩어리 우선, 앞쪽의 숫자 덩어리도 이어 붙임("만 오천 원"). 없으면 100 이상 맨 숫자
function pickAmount(text) {
  const tokens = text.split(/\s+/).filter(Boolean);
  let end = tokens.findIndex((tk) => /원$/.test(tk) && NUM_TOKEN.test(tk) && HAS_UNIT_OR_DIGIT.test(tk) || tk === "원");
  if (end >= 0) {
    let start = tokens[end] === "원" ? end - 1 : end;
    if (start < 0) return { amount: 0, rest: text };
    while (start > 0 && NUM_TOKEN.test(tokens[start - 1]) && HAS_UNIT_OR_DIGIT.test(tokens[start - 1])) start--;
    const amount = parseKoreanAmount(tokens.slice(start, end + 1).join(""));
    if (amount > 0) return { amount, rest: [...tokens.slice(0, start), ...tokens.slice(end + 1)].join(" ") };
  }
  const i = tokens.findIndex((tk) => /^[0-9][0-9,]*$/.test(tk) && parseKoreanAmount(tk) >= 100);
  if (i >= 0) return { amount: parseKoreanAmount(tokens[i]), rest: [...tokens.slice(0, i), ...tokens.slice(i + 1)].join(" ") };
  return { amount: 0, rest: text };
}

function pickAccount(text, accounts) {
  const names = accounts.filter(Boolean);
  const cands = [];
  for (const name of names) {
    if (text.includes(name)) cands.push({ name, hit: name });
    const short = name.replace(/\s*(카드|은행|통장|계좌|페이)$/, "").trim();
    if (short.length >= 2 && short !== name && text.includes(short)) cands.push({ name, hit: short });
  }
  if (!cands.length) return { account: "", rest: text };
  cands.sort((a, b) => b.hit.length - a.hit.length);
  const { name, hit } = cands[0];
  const re = new RegExp(hit.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(카드|은행|통장|계좌|페이)?(으로|로|에서|에)?");
  return { account: name, rest: text.replace(re, " ") };
}

// accounts: [{ name, type, active }] / learning: data.settings.smsLearning / now: 한국 날짜 Date
export function parseVoiceEntry(input, { accounts = [], learning, now = new Date() } = {}) {
  const raw = String(input || "").replace(/\s+/g, " ").trim();
  if (!raw) return { error: "내용이 비어 있어요" };
  const active = accounts.filter((a) => a && a.active !== false && a.name);
  const { date, rest: r1 } = pickDate(raw, now);
  const { amount, rest: r2 } = pickAmount(r1);
  if (!(amount > 0)) return { error: "금액을 못 찾았어요. 예: '점심 9천원 현대카드'" };
  const type = INCOME_RE.test(raw) ? "수입" : "지출";
  const pool = type === "수입" ? active.filter((a) => a.type !== "카드") : active;
  const { account: said, rest: r3 } = pickAccount(r2, pool.map((a) => a.name));
  const cash = pool.find((a) => /현금/.test(a.name))?.name;
  const account = said || cash || pool[0]?.name || "";
  const accountGuessed = !said && !cash;
  const content = r3.replace(FILLER, " ").replace(/\s*(으로|로|에서)\s*$/, "").replace(/\s+/g, " ").trim().slice(0, 40) || (type === "수입" ? "수입" : "지출");

  let [cat1, cat2] = categorizeMerchant(content, type);
  if (type === "지출" && cat1 === "기타지출") {
    const w = VOICE_WORDS.find(([re]) => re.test(content));
    if (w) [cat1, cat2] = [w[1], w[2]];
    else { const g = guessCategory(content); if (g && g !== "기타지출") { cat1 = g; cat2 = guessSubcategory(content, g); } }
  }
  if (type === "수입" && cat1 === "기타수입" && /용돈/.test(raw)) cat2 = "기타";

  let tx = {
    date, type, cat1, cat2, amount,
    inAccount: type === "수입" ? account : "",
    outAccount: type === "지출" ? account : "",
    content, memo: `말로 기록: ${raw.slice(0, 60)}`,
    voiceEntry: true, accountGuessed,
    needsReview: accountGuessed || cat1 === "기타지출",
  };
  if (learning) tx = applyLearning(tx, learning, active.map((a) => a.name));
  return { tx };
}
