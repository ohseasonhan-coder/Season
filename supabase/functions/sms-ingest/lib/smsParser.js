// 자동 생성 — 직접 고치지 말고 src/smsParser.js를 고친 뒤 node scripts/sync-functions.mjs 실행
// ─── 결제 문자 파서 ──────────────────────────────────────────────────────────
// 앱(문자 붙여넣기)과 서버(아이폰 단축어로 받은 문자, supabase/functions/sms-ingest)가 함께 사용
// 외부 의존성 없음. 아래 본문은 seasonCore.jsx에서 그대로 옮긴 것.

// 오늘 날짜 기준 시각. 서버(UTC)에서는 한국 시간으로 맞추기 위해 setSmsClock으로 바꿔 씀
import { applyLearning } from "./merchantRules.js";
let smsClock = () => new Date();
export function setSmsClock(fn) { smsClock = typeof fn === "function" ? fn : () => new Date(); }
const localISODate = (d = smsClock()) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0,10);
const todayISO = () => localISODate();
const uid = () => Math.random().toString(36).slice(2) + Date.now().toString(36);
const n = (v) => { const x = Number(String(v ?? "").replace(/,/g,"").trim()); return Number.isFinite(x) ? x : 0; };
// 서버에는 localStorage가 없음 → 사용자 규칙 없이 동작
const localStorage = (typeof globalThis !== "undefined" && globalThis.localStorage) || { getItem: () => null };

const KOREAN_FINANCIAL_INSTITUTIONS = [
  "KB국민은행","국민은행","국민","KB국민카드","국민카드","신한은행","신한","신한카드","우리은행","우리","우리카드",
  "하나은행","하나","하나카드","NH농협은행","농협은행","농협","농협카드","NH카드","IBK기업은행","기업은행","기업","IBK카드",
  "SC제일은행","씨티은행","부산은행","대구은행","광주은행","전북은행","경남은행","제주은행",
  "수협은행","새마을금고","신협","우체국","케이뱅크","카카오뱅크","토스뱅크",
  "삼성카드","현대카드","롯데카드","BC카드","비씨카드","카카오페이","네이버페이","토스","페이코","쿠팡페이","제로페이"
];
const CARD_INSTITUTION_HINTS = ["카드","페이","토스","PAY","pay","Pay","삼성","현대","롯데","BC","비씨"];
const SMS_CATEGORY_RULE_STORAGE_KEY = "asset-app-sms-category-rules-v1";
const SMS_PATTERN_RULE_STORAGE_KEY = "asset-app-sms-pattern-rules-v1";

function loadUserSmsCategoryRules() {
  try {
    const rows = JSON.parse(localStorage.getItem(SMS_CATEGORY_RULE_STORAGE_KEY) || "[]");
    return Array.isArray(rows) ? rows.filter(r => r && r.pattern && r.cat1) : [];
  } catch {
    return [];
  }
}
function loadUserSmsPatternRules() {
  try {
    const rows = JSON.parse(localStorage.getItem(SMS_PATTERN_RULE_STORAGE_KEY) || "[]");
    return Array.isArray(rows) ? rows.filter(r => r && r.pattern) : [];
  } catch {
    return [];
  }
}
function normalizeSmsLine(line) {
  return String(line || "")
    .replace(/[\u200b\ufeff]/g, "")
    .replace(/\s+/g, " ")
    .replace(/[￦₩]/g, "원")
    .trim();
}
function detectSmsInstitution(line) {
  const normalized = normalizeSmsLine(line);
  return KOREAN_FINANCIAL_INSTITUTIONS.find(name => normalized.includes(name))
    || (normalized.match(/\[([^\]]{2,14})\]/)?.[1] || "금융알림");
}
function parseSmsDate(line) {
  const now = new Date();
  const y = now.getFullYear();
  const m1 = line.match(/(20\d{2})[.\/\-년\s]+(\d{1,2})[.\/\-월\s]+(\d{1,2})/);
  if (m1) return `${m1[1]}-${String(m1[2]).padStart(2,"0")}-${String(m1[3]).padStart(2,"0")}`;
  const m2 = line.match(/(\d{1,2})[.\/월\-\s]+(\d{1,2})\s*(?:일)?\s*(?:\d{1,2}:\d{2})?/);
  if (m2) return `${y}-${String(m2[1]).padStart(2,"0")}-${String(m2[2]).padStart(2,"0")}`;
  return todayISO();
}
function extractSmsAmount(line) {
  const matches = [...String(line).matchAll(/([0-9]{1,3}(?:,[0-9]{3})+|[0-9]+)\s*(?:원|KRW|₩)/gi)]
    .map(m => Number(String(m[1]).replace(/,/g, "")))
    .filter(v => Number.isFinite(v) && v > 0 && v < 1000000000);
  if (!matches.length) return 0;
  // 대부분 첫 금액이 거래금액, 마지막 금액은 잔액인 경우가 많음
  return matches[0];
}
function detectSmsType(line, institution="") {
  const s = normalizeSmsLine(line);
  if (/(취소|승인취소|결제취소|매출취소|환불|환급|캐시백)/.test(s)) return { type:"수입", cat1:"기타수입", cat2:"환급", direction:"refund" };
  if (/(입금|받으셨|입금완료|급여|월급|이자|배당|환급)/.test(s) && !/(출금|결제|승인|사용|인출|납부)/.test(s)) return { type:"수입", cat1:"기타수입", cat2:/(급여|월급)/.test(s)?"월급":/(이자|배당)/.test(s)?"이자":"기타", direction:"in" };
  if (/(체크카드|카드|승인|결제|사용|매입|일시불|할부|페이|PAY|pay|Pay)/.test(s) || CARD_INSTITUTION_HINTS.some(x => institution.includes(x))) return { type:"지출", cat1:"기타지출", cat2:"기타", direction:"card" };
  if (/(출금|인출|이체|송금|자동이체|납부|CMS|공과금|수수료)/.test(s)) return { type:"지출", cat1:"기타지출", cat2:"기타", direction:"out" };
  return { type:"지출", cat1:"기타지출", cat2:"기타", direction:"unknown" };
}
function extractSmsContent(line, institution="") {
  const original = normalizeSmsLine(line);
  const bracket = original.match(/[\(\[（]([^\)\]）]{2,40})[\)\]）]/)?.[1];
  if (bracket && !/카드|은행|승인|출금|입금|잔액|누적|한도/.test(bracket)) return bracket.trim();

  const slashParts = original.split(/[\/|]/).map(x => x.trim()).filter(Boolean);
  const candidateFromSlash = slashParts.find(p =>
    /[가-힣A-Za-z]/.test(p) &&
    !/[0-9,]+\s*원/.test(p) &&
    !/(잔액|누적|한도|승인|결제|출금|입금|사용|일시불|체크|카드|은행|가능|후불)/.test(p)
  );
  if (candidateFromSlash) return candidateFromSlash.slice(0, 40);

  let cleaned = original
    .replace(new RegExp(KOREAN_FINANCIAL_INSTITUTIONS.map(x => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|"), "g"), " ")
    .replace(/\[[^\]]+\]/g, " ")
    .replace(/20\d{2}[.\/\-년\s]+\d{1,2}[.\/\-월\s]+\d{1,2}\s*(?:일)?/g, " ")
    .replace(/\d{1,2}[.\/월\-\s]+\d{1,2}\s*(?:일)?\s*(?:\d{1,2}:\d{2})?/g, " ")
    .replace(/[0-9]{1,3}(?:,[0-9]{3})+\s*(?:원|KRW)|[0-9]+\s*(?:원|KRW)/gi, " ")
    .replace(/(승인취소|결제취소|승인|결제|출금|입금|사용|체크카드|일시불|할부|잔액|누적|한도|가능|알림|완료|이체|송금|납부|인출|후불|교통)/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned.slice(0, 40) || "금융거래";
}
function findMatchedAccount(names=[], institution="", fallbackKeyword="") {
  const cleanInst = String(institution || "").replace(/은행|카드|페이|뱅크|금고/g, "");
  return names.find(a => a.includes(institution))
    || names.find(a => cleanInst && a.includes(cleanInst))
    || names.find(a => fallbackKeyword && a.includes(fallbackKeyword))
    || names[0]
    || "";
}
function applyUserSmsPatternRules(text, accountNamesIn=[], accountNamesOut=[]) {
  const rows = [];
  const rules = loadUserSmsPatternRules();
  for (const rule of rules) {
    try {
      const re = new RegExp(rule.pattern, rule.flags || "g");
      let m;
      while ((m = re.exec(text)) !== null) {
        const amount = Number(String(m[Number(rule.amountGroup || 1)] || "").replace(/,/g,""));
        if (!amount) continue;
        const content = String(m[Number(rule.contentGroup || 2)] || rule.content || "금융거래").trim().slice(0,40);
        const date = rule.dateGroup ? parseSmsDate(String(m[Number(rule.dateGroup)] || todayISO())) : todayISO();
        const type = rule.type || "지출";
        const cat1 = rule.cat1 || guessCategory(content);
        const cat2 = rule.cat2 || guessSubcategory(content, cat1);
        rows.push({
          id: uid(), date, type, cat1, cat2, amount,
          inAccount: type === "수입" ? findMatchedAccount(accountNamesIn, rule.institution || "") : "",
          outAccount: type === "지출" ? findMatchedAccount(accountNamesOut, rule.institution || "", "카드") : "",
          content, memo: `사용자 SMS 패턴: ${rule.name || rule.institution || "직접등록"}`,
        });
      }
    } catch (error) {
      console.warn("사용자 SMS 패턴 오류:", rule, error);
    }
  }
  return rows;
}
function parseSmsText(text, accountNamesInOrOut=[], maybeOut=[]) {
  const accountNamesIn = maybeOut.length ? accountNamesInOrOut : [];
  const accountNamesOut = maybeOut.length ? maybeOut : accountNamesInOrOut;
  const rawText = String(text || "");
  const userPatternRows = applyUserSmsPatternRules(rawText, accountNamesIn, accountNamesOut);
  const lines = rawText
    .split(/\r?\n|(?=\[[^\]]+(?:은행|카드|페이|뱅크|PAY|pay|Pay)\])|(?=(?:KB|NH|IBK|신한|우리|하나|농협|기업|카카오|토스|네이버|페이코|삼성|현대|롯데|BC|비씨))/)
    .map(normalizeSmsLine)
    .filter(line => line && /[0-9,]+\s*(?:원|KRW|₩)/i.test(line));

  const results = [...userPatternRows];
  for (const line of lines) {
    const amount = extractSmsAmount(line);
    if (!amount) continue;
    const institution = detectSmsInstitution(line);
    const date = parseSmsDate(line);
    const detected = detectSmsType(line, institution);
    const content = extractSmsContent(line, institution);
    const cat1 = detected.cat1 === "기타지출" || detected.cat1 === "기타수입" ? guessCategory(content) : detected.cat1;
    const cat2 = detected.cat2 === "기타" ? guessSubcategory(content, cat1) : detected.cat2;
    const isIncome = detected.type === "수입";
    results.push({
      id: uid(),
      date,
      type: detected.type,
      cat1,
      cat2,
      amount,
      inAccount: isIncome ? findMatchedAccount(accountNamesIn, institution) : "",
      outAccount: !isIncome ? findMatchedAccount(accountNamesOut, institution, detected.direction === "card" ? "카드" : "") : "",
      content,
      memo: `SMS 자동인식: ${institution} · ${detected.direction}`,
      smsSource: institution,
      smsRaw: line.slice(0, 160),
    });
  }

  const seen = new Set();
  return results.filter(r => {
    const key = `${r.date}|${r.type}|${r.amount}|${r.content}|${r.smsSource || r.memo}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function guessCategory(content) {
  const c = String(content || "").toLowerCase();
  for (const rule of loadUserSmsCategoryRules()) {
    try {
      if (new RegExp(rule.pattern, "i").test(content)) return rule.cat1 || "기타지출";
    } catch {}
  }
  if (/스타벅스|커피|카페|투썸|이디야|메가|할리스|컴포즈|빽다방|폴바셋/.test(c)) return "식비";
  if (/배달의민족|요기요|쿠팡이츠|배민|맥도날드|버거킹|롯데리아|파리바게뜨|뚜레쥬르|피자헛|도미노|치킨|피자|식당|음식|한식|중식|일식/.test(c)) return "식비";
  if (/마트|이마트|홈플러스|롯데마트|코스트코|gs25|cu|세븐|편의점|마켓컬리|쿠팡|SSG|쓱/.test(c)) return "식비";
  if (/주유|gs칼텍스|sk에너지|현대오일|s-oil|주차|하이패스|톨게이트/.test(c)) return "교통";
  if (/지하철|버스|택시|카카오모빌리티|티머니|캐시비|철도|코레일|srt/.test(c)) return "교통";
  if (/kt|skt|lg유플러스|통신|인터넷|관리비|전기|가스|수도/.test(c)) return "주거";
  if (/올리브영|다이소|무신사|지그재그|의류|미용|헤어|세탁/.test(c)) return "생활";
  if (/병원|의원|약국|치과|한의원|의료/.test(c)) return "생활";
  if (/넷플릭스|유튜브|spotify|왓챠|티빙|웨이브|디즈니|구독|영화|공연|운동|헬스/.test(c)) return "취미여행";
  if (/보험|세금|국민연금|건보|건강보험|지방세|국세|카드대금|대출|이자/.test(c)) return "보험세금";
  if (/어린이집|유치원|육아|문구|학원|선물|경조사|부모님/.test(c)) return "가족";
  if (/급여|월급|상여/.test(c)) return "근로소득";
  if (/이자|배당|환급|환불|캐시백/.test(c)) return "금융소득";
  return "기타지출";
}
function guessSubcategory(content, cat1) {
  const c = String(content || "").toLowerCase();
  for (const rule of loadUserSmsCategoryRules()) {
    try {
      if (new RegExp(rule.pattern, "i").test(content)) return rule.cat2 || "기타";
    } catch {}
  }
  if (cat1 === "식비") {
    if (/커피|카페|스타벅스|투썸|이디야|메가|할리스|컴포즈|빽다방/.test(c)) return "커피/간식";
    if (/마트|편의점|이마트|홈플러스|코스트코|gs25|cu|세븐|마켓컬리|쿠팡/.test(c)) return "식재료";
    if (/배달|요기요|쿠팡이츠|배민/.test(c)) return "배달";
    return "외식";
  }
  if (cat1 === "교통") {
    if (/주유|오일|칼텍스|s-oil/.test(c)) return "주유";
    if (/택시/.test(c)) return "택시";
    if (/주차|하이패스|톨/.test(c)) return "주차";
    return "대중교통";
  }
  if (cat1 === "주거") {
    if (/관리비|전기|가스|수도/.test(c)) return "관리비";
    if (/통신|kt|skt|유플러스|인터넷/.test(c)) return "통신비";
    return "기타";
  }
  if (cat1 === "생활") {
    if (/병원|의원|약국|치과|의료/.test(c)) return "의료";
    if (/의류|무신사|지그재그/.test(c)) return "의류";
    if (/미용|헤어/.test(c)) return "미용";
    return "생필품";
  }
  if (cat1 === "보험세금") {
    if (/보험/.test(c)) return "보험료";
    if (/세금|국세|지방세/.test(c)) return "세금";
    if (/국민연금|건보|건강보험/.test(c)) return "국민연금";
    return "기타";
  }
  if (cat1 === "근로소득") return "월급";
  if (cat1 === "금융소득") return /배당/.test(c) ? "배당" : /이자/.test(c) ? "이자" : "환급";
  return "기타";
}

// CSV 파싱 (신한·KB·하나·우리은행 포맷 지원)

// ═══ 결제 문자 1건 정밀 파서 ═══════════════════════════════════════════════
// 아이폰 단축어는 문자를 1건씩 보내므로, 1건을 정확히 읽는 데 집중
//  - 광고·인증번호 문자는 무시 (거래로 만들지 않음)
//  - 누적·잔액·한도 금액은 결제 금액으로 착각하지 않음
//  - 가게 이름을 정리해서 '내용'에 넣고, 가게 이름으로 카테고리 추정
//  - 카드 문자는 카드사 이름이 맞는 계좌로 연결 (예: KB국민카드 → 계좌 '국민카드')
//  - 승인취소는 '환급'으로, 할부는 메모에 'N개월 할부'
const CARD_COMPANIES = [
  ["신한", /신한/], ["국민", /KB|국민/], ["삼성", /삼성/], ["현대", /현대/], ["롯데", /롯데/],
  ["하나", /하나/], ["우리", /우리/], ["농협", /NH|농협/], ["BC", /BC|비씨/], ["씨티", /씨티|citi/i],
  ["기업", /IBK|기업/], ["카카오뱅크", /카카오뱅크/], ["토스", /토스/], ["케이뱅크", /케이뱅크|K뱅크/],
  ["카카오페이", /카카오페이/], ["네이버페이", /네이버페이|N[pP]ay/], ["우체국", /우체국/], ["새마을", /새마을/],
];
const MERCHANT_CATEGORY = [
  [/하이마트|전자랜드|삼성디지털프라자|LG베스트샵|애플스토어|가전/, "생활", "생필품"],
  [/스타벅스|투썸|이디야|메가(MGC)?커피|메가커피|할리스|컴포즈|빽다방|폴바셋|커피빈|파스쿠찌|공차|베스킨|배스킨|던킨|카페|커피/i, "식비", "커피/간식"],
  [/파리바게|뚜레쥬르|베이커리|제과/, "식비", "커피/간식"],
  [/배달의민족|배민|요기요|쿠팡이츠|땡겨요/, "식비", "배달"],
  [/이마트|홈플러스|롯데마트|코스트코|트레이더스|하나로마트|마트|마켓컬리|컬리|오아시스|정육|청과/, "식비", "식재료"],
  [/GS25|CU|씨유|세븐일레븐|7-?ELEVEN|이마트24|미니스톱|편의점/i, "생활", "생필품"],
  [/맥도날드|버거킹|롯데리아|KFC|맘스터치|서브웨이|피자|치킨|김밥|분식|국밥|식당|반점|횟집|고기|한우|초밥|스시|라멘|돈까스|냉면|족발|보쌈/i, "식비", "외식"],
  [/쿠팡|11번가|G마켓|지마켓|옥션|SSG|쓱|위메프|티몬|네이버쇼핑|다이소|올리브영|무신사|지그재그|29CM|에이블리/i, "생활", "생필품"],
  [/주유|칼텍스|SK에너지|에쓰오일|S-?OIL|현대오일|알뜰주유/i, "교통", "주유"],
  [/택시|카카오T|카카오모빌리티|우티|UT/i, "교통", "택시"],
  [/지하철|버스|티머니|캐시비|코레일|SRT|철도/i, "교통", "대중교통"],
  [/주차|하이패스|톨게이트|도로공사/, "교통", "주차"],
  [/SKT|KT|LG유플러스|U\+|알뜰폰|통신/, "주거", "통신비"],
  [/관리비|한국전력|전기|도시가스|가스|수도/, "주거", "관리비"],
  [/병원|의원|약국|치과|한의원|안과|피부과|정형외과|소아과/, "생활", "의료"],
  [/미용|헤어|네일|바버/, "생활", "미용"],
  [/넷플릭스|NETFLIX|유튜브|YOUTUBE|티빙|웨이브|왓챠|디즈니|쿠팡플레이|멜론|지니|스포티파이|SPOTIFY|애플|APPLE|구글|GOOGLE/i, "취미여행", "구독"],
  [/CGV|롯데시네마|메가박스|영화|공연|인터파크|예스24|교보문고|서점/i, "취미여행", "문화"],
  [/헬스|피트니스|요가|필라테스|골프|수영/, "취미여행", "운동"],
  [/호텔|모텔|숙박|야놀자|여기어때|에어비앤비|항공|대한항공|아시아나|제주항공|진에어|티웨이|여행/, "취미여행", "여행"],
  [/보험|화재|생명|손해/, "보험세금", "보험료"],
  [/국세|지방세|세금|홈택스|위택스/, "보험세금", "세금"],
  [/어린이집|유치원|학원|키즈|장난감|토이/, "가족", "육아"],
];
const AD_OR_NOISE = /\(광고\)|광고\)|수신거부|무료거부|이벤트|혜택\s*안내|캐시백\s*최대|최대\s*[\d,]+원|인증번호|인증 번호|본인확인|비밀번호|로그인 알림|해외 로그인/;

function smsToday() { return localISODate(); }
function pickPrimaryAmount(text) {
  // 누적·잔액·한도·최대 금액 제거 후 첫 금액
  const cleaned = text
    .replace(/(누적|잔액|한도|이용가능|가능금액|최대|총\s*이용)\s*:?\s*-?[\d,]+\s*원/g, " ")
    .replace(/(누적|잔액)\s*-?[\d,]+/g, " ");
  const m = cleaned.match(/(?:^|[^\d,])(\d{1,3}(?:,\d{3})+|\d+)\s*원/);
  return m ? Number(m[1].replace(/,/g, "")) : 0;
}
function pickDate(text) {
  const today = smsToday();
  const [ty, tm] = today.split("-").map(Number);
  const m = text.match(/(\d{1,2})\s*[\/.월]\s*(\d{1,2})\s*일?/);
  if (!m) return today;
  const mm = Number(m[1]), dd = Number(m[2]);
  if (mm < 1 || mm > 12 || dd < 1 || dd > 31) return today;
  const y = mm > tm + 1 ? ty - 1 : ty;      // 1월에 받은 12월 문자 등
  return `${y}-${String(mm).padStart(2, "0")}-${String(dd).padStart(2, "0")}`;
}
function pickInstitution(text) {
  const head = text.replace(/\[Web발신\]/g, "");
  for (const [name, re] of CARD_COMPANIES) if (re.test(head)) return name;
  return "";
}
export function extractMerchant(text) {
  let t = String(text || "")
    .replace(/\[Web발신\]/g, " ")
    .replace(/\[[^\]]{1,20}\]/g, " ")                                  // [신한은행] 등 머리말
    .replace(/[A-Za-z]*[가-힣A-Za-z]*(카드|은행|뱅크|페이)\s*\(?\d{0,4}[*\d]{0,4}\)?/g, " ")  // 카드사·은행명(+끝자리)
    .replace(/(누적|잔액|한도|이용가능)\s*:?\s*-?[\d,]+\s*원?/g, " ")
    .replace(/-?\d{1,3}(?:,\d{3})+\s*원|\d+\s*원/g, " ")
    .replace(/\(?\s*\d{1,2}\s*개월\s*\)?|\(?일시불\)?|할부/g, " ")
    .replace(/\d{1,2}\s*[\/.]\s*\d{1,2}(\s+\d{1,2}:\d{2})?|\d{1,2}:\d{2}(:\d{2})?|\d{1,2}월\s*\d{1,2}일/g, " ")
    .replace(/[가-힣]\*[가-힣]?\s*님?|[가-힣]{1,3}\*+\s*님?/g, " ")       // 홍*동님
    .replace(/(승인취소|취소|승인|결제|사용|체크카드|신용카드|체크|입금|출금|이체|해외|국내|님)/g, " ")
    .replace(/[|│·,:;()<>]/g, " ")
    .replace(/\b\d{2,}\b/g, " ");
  const tokens = t.split(/\s+/).map((x) => x.trim()).filter((x) => x && /[가-힣A-Za-z]/.test(x) && x.length >= 2);
  if (!tokens.length) return "";
  // 보통 가게 이름은 금액·날짜 뒤에 오는 마지막 의미 있는 단어
  return tokens[tokens.length - 1].slice(0, 30);
}
export function categorizeMerchant(merchant, type) { return categorize(merchant, type); }
function categorize(merchant, type) {
  if (type === "수입") {
    if (/급여|월급|상여|봉급/.test(merchant)) return ["근로소득", "월급"];
    if (/이자/.test(merchant)) return ["금융소득", "이자"];
    if (/배당/.test(merchant)) return ["금융소득", "배당"];
    return ["기타수입", "기타"];
  }
  for (const rule of loadUserSmsCategoryRules()) {      // 사용자가 만든 규칙 우선
    try { if (new RegExp(rule.pattern, "i").test(merchant)) return [rule.cat1, rule.cat2 || guessSubcategory(merchant, rule.cat1)]; } catch {}
  }
  for (const [re, c1, c2] of MERCHANT_CATEGORY) if (re.test(merchant)) return [c1, c2];
  return ["기타지출", "기타"];
}
function matchAccount(inst, names, preferCard) {
  if (!names || !names.length) return "";
  const key = { 국민: /국민|KB/i, 농협: /농협|NH/i, BC: /BC|비씨/i, 기업: /기업|IBK/i }[inst] || (inst ? new RegExp(inst) : null);
  const hits = key ? names.filter((n) => key.test(n)) : [];
  if (hits.length) return (preferCard ? hits.find((n) => /카드/.test(n)) : hits.find((n) => !/카드/.test(n))) || hits[0];
  return "";
}

// text: 문자 1건 / 반환: 거래 1건 또는 null (결제·입금 문자가 아니면)
export function parsePaymentSms(text, accountNamesIn = [], accountNamesOut = []) {
  const raw = String(text || "").trim();
  if (!raw || AD_OR_NOISE.test(raw)) return null;
  const body = raw.replace(/\s+/g, " ");
  const amount = pickPrimaryAmount(body);
  if (!(amount > 0)) return null;

  const cancel = /승인\s*취소|취소\s*승인|결제\s*취소|매출\s*취소/.test(body);
  const deposit = !cancel && /입금|급여|이자\s*지급/.test(body) && !/승인|결제/.test(body);
  const withdraw = !cancel && !deposit && /출금|이체|자동이체/.test(body) && !/승인|결제/.test(body);
  const card = !cancel && !deposit && !withdraw && /승인|결제|사용|일시불|개월/.test(body);
  if (!cancel && !deposit && !withdraw && !card) return null;

  const inst = pickInstitution(body);
  const merchant = extractMerchant(body) || (deposit ? "입금" : withdraw ? "출금" : "카드 결제");
  const installment = body.match(/(\d{1,2})\s*개월/);
  const type = deposit || cancel ? "수입" : "지출";
  let [cat1, cat2] = categorize(merchant, type);
  if (cancel) { cat1 = "금융소득"; cat2 = "환급"; }

  const isCardText = /카드|페이/.test(body) || card;
  const matchedOut = type === "지출" ? matchAccount(inst, accountNamesOut, isCardText) : "";
  const matchedIn = type === "수입" ? matchAccount(inst, accountNamesIn, false) : "";
  const outAccount = type === "지출" ? (matchedOut || (isCardText ? accountNamesOut.find((n) => /카드/.test(n)) : "") || accountNamesOut[0] || "") : "";
  const inAccount = type === "수입" ? (matchedIn || accountNamesIn[0] || "") : "";
  const accountGuessed = (type === "지출" && !matchedOut) || (type === "수입" && !matchedIn);
  const memoParts = [`문자 자동입력${inst ? " · " + inst : ""}`];
  if (accountGuessed && inst) memoParts.push(`계좌 확인 필요(${inst})`);
  if (installment && Number(installment[1]) > 1) memoParts.push(`${Number(installment[1])}개월 할부`);
  if (cancel) memoParts.push("승인취소");

  return {
    id: uid(),
    date: pickDate(body),
    type,
    cat1, cat2,
    amount,
    inAccount, outAccount,
    content: cancel ? `${merchant} (취소)` : merchant,
    memo: memoParts.join(" · "),
    smsSource: inst || "문자",
    smsImported: true,
    needsReview: accountGuessed || cat1 === "기타지출",
    accountGuessed,
    smsChannel: isCardText ? "card" : "bank",
    smsRaw: raw.slice(0, 300),
  };
}

// 여러 문자를 한꺼번에 붙여넣은 경우: 문자 단위로 나눠 정밀 파서 적용,
// 정밀 파서가 판단하지 못한 결제성 문자만 기존 파서로 보완. 사용자가 만든 문자 패턴 규칙이 있으면 그것이 우선
// opts.learning: 사용자가 고친 분류·계좌 기억(data.settings.smsLearning) — 있으면 새 문자에 적용
export function parseSmsMessages(text, accountNamesIn = [], accountNamesOut = [], opts = {}) {
  const rows = parseSmsMessagesRaw(text, accountNamesIn, accountNamesOut);
  if (!opts.learning) return rows;
  const names = [...new Set([...accountNamesIn, ...accountNamesOut])];
  return rows.map((r) => applyLearning(r, opts.learning, names));
}
function parseSmsMessagesRaw(text, accountNamesIn = [], accountNamesOut = []) {
  const rawText = String(text || "");
  const userRows = applyUserSmsPatternRules(rawText, accountNamesIn, accountNamesOut);
  if (userRows.length) return parseSmsText(rawText, accountNamesIn, accountNamesOut);
  const chunks = rawText.split(/\n\s*\n|(?=\[Web발신\])/).map((c) => c.trim()).filter(Boolean);
  const out = [];
  for (const chunk of chunks.length ? chunks : [rawText]) {
    const r = parsePaymentSms(chunk, accountNamesIn, accountNamesOut);
    if (r) { out.push(r); continue; }
    if (AD_OR_NOISE.test(chunk)) continue;
    if (/승인|입금|출금|결제/.test(chunk)) out.push(...parseSmsText(chunk, accountNamesIn, accountNamesOut));
  }
  return out;
}


export {
  KOREAN_FINANCIAL_INSTITUTIONS,
  CARD_INSTITUTION_HINTS,
  SMS_CATEGORY_RULE_STORAGE_KEY,
  SMS_PATTERN_RULE_STORAGE_KEY,
  loadUserSmsCategoryRules,
  loadUserSmsPatternRules,
  normalizeSmsLine,
  detectSmsInstitution,
  parseSmsDate,
  extractSmsAmount,
  detectSmsType,
  extractSmsContent,
  findMatchedAccount,
  applyUserSmsPatternRules,
  parseSmsText,
  guessCategory,
  guessSubcategory,
};
