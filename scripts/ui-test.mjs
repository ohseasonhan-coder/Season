// 화면 클릭 시험 — 실제 사용자처럼 버튼을 눌러 기능이 끝까지 동작하는지 확인
//   정기결제 찾기 · 카드값 미리보기 · 할부 · 알림 시간 · 가족과 함께 보기(가짜 서버)
//
// 실행 (CI와 같은 방식):
//   npm run build && npx vite preview --port 4173 &
//   VITE_SUPABASE_URL=https://hhtestfake.supabase.co VITE_SUPABASE_ANON_KEY=uitest npx vite build --outDir dist-uitest
//   npx vite preview --outDir dist-uitest --port 4174 &
//   node scripts/ui-test.mjs
// 환경변수: BASE_URL(기본 http://localhost:4173), FAKE_URL(기본 http://localhost:4174, 가짜 서버용 빌드),
//          CHROME_PATH(로컬 크롬), ONLY=recurring,household 처럼 일부만
//
// 날짜는 2026-12-10 12:00(한국 시간)으로 고정해 언제 돌려도 같은 결과가 나오게 함.

import { chromium } from "playwright";

const BASE_URL = (process.env.BASE_URL || "http://localhost:4173").replace(/\/$/, "") + "/";
const FAKE_URL = (process.env.FAKE_URL || "http://localhost:4174").replace(/\/$/, "") + "/";
const FAKE_SUPABASE = "https://hhtestfake.supabase.co";
const KEY = "asset-app-final-complete-v1";
const OB = "season-onboarding-done-v1";
const NOW = new Date("2026-12-10T12:00:00+09:00");
const TODAY = "2026-12-10";
const MONTH = "2026-12";
const ONLY = (process.env.ONLY || "").split(",").map((s) => s.trim()).filter(Boolean);

const results = [];
let failed = 0;
const check = (name, ok, detail = "") => {
  results.push(`${ok ? "✓" : "✗"} ${name}${ok ? "" : `  — ${typeof detail === "string" ? detail : JSON.stringify(detail)}`.slice(0, 400)}`);
  if (!ok) failed++;
};
const monthsAgo = (k) => {
  let y = 2026, m = 12 - k;
  while (m <= 0) { m += 12; y--; }
  return `${y}-${String(m).padStart(2, "0")}`;
};
const wait = (pg, ms) => pg.waitForTimeout(ms);

const browser = await chromium.launch(
  process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH, args: ["--no-sandbox"] } : {}
);

async function newPage({ mobile = false, seed, fake, url = BASE_URL, initExtra = "" } = {}) {
  const ctx = await browser.newContext({
    viewport: mobile ? { width: 430, height: 900 } : { width: 1280, height: 1000 },
    isMobile: mobile,
    timezoneId: "Asia/Seoul",
    locale: "ko-KR",
    serviceWorkers: "block",
  });
  await ctx.clock.setFixedTime(NOW);
  if (fake) await ctx.route(`${FAKE_SUPABASE}/**`, (route) => fake.handle(route));
  await ctx.addInitScript(
    ([KEY, OB, seed, extra]) => {
      localStorage.setItem(OB, "1");
      if (!localStorage.getItem("season-theme")) localStorage.setItem("season-theme", "dark");
      if (seed && !sessionStorage.getItem("uitest-seeded")) {
        localStorage.setItem(KEY, JSON.stringify(seed));
        sessionStorage.setItem("uitest-seeded", "1");
      }
      if (!localStorage.getItem(KEY)) localStorage.setItem(KEY, JSON.stringify({ accounts: [], transactions: [], settings: {} }));
      for (const [k, v] of Object.entries(extra || {})) localStorage.setItem(k, v);
    },
    [KEY, OB, seed || null, initExtra || null]
  );
  const pg = await ctx.newPage();
  const errs = [];
  pg.on("pageerror", (e) => errs.push(String(e.message || e)));
  await pg.goto(url, { waitUntil: "networkidle" });
  await wait(pg, 1000);
  return { ctx, pg, errs };
}
// 메뉴 이동: 묶음(사이드바) → 하위 화면(위쪽 탭)
async function goTab(pg, group, sub) {
  await pg.click(`button.nav-item[aria-label='${group}']`, { timeout: 5000 });
  if (sub) await pg.click(`button.subtab[aria-label='${sub}']`, { timeout: 5000 });
  await wait(pg, 800);
}
const stored = (pg) => pg.evaluate((k) => JSON.parse(localStorage.getItem(k)), KEY);

// ─────────────────────────────── 정기결제 찾기
async function recurring() {
  let i = 0;
  const ex = (month, day, content, amount, extra = {}) => ({ id: `t${++i}`, date: `${month}-${String(day).padStart(2, "0")}`, type: "지출", cat1: "취미여행", cat2: "구독", amount, outAccount: "현대카드", content, smsImported: true, ...extra });
  const txs = [
    ...[2, 1].map((k) => ex(monthsAgo(k), 5, "넷플릭스", 17000)),
    ...[3, 2, 1, 0].map((k) => ex(monthsAgo(k), 3, "유튜브프리미엄", k ? 14900 : 16000)),
    ...[3, 2, 1].map((k) => ex(monthsAgo(k), 8, "헬스장A", 50000, { cat2: "운동", smsImported: false })),
  ];
  const seed = { accounts: [{ id: "a1", name: "현대카드", type: "카드", active: true }], transactions: txs, budgets: [], settings: { fixedTransactionRules: [] } };
  const { ctx, pg, errs } = await newPage({ mobile: true, seed });
  const card = pg.locator(".recurring-card");
  check("정기결제: 카드에 3개 표시", (await card.innerText()).includes("매달 나가는 결제 3개"));
  await card.locator("button").first().click(); await wait(pg, 300);
  check("정기결제: 목록 3줄", (await card.locator(".recurring-row").count()) === 3);
  const yt = await card.locator(".recurring-row", { hasText: "유튜브프리미엄" }).innerText();
  check("정기결제: 가격 인상 표시", yt.includes("지난번보다 +1,100원"), yt);
  await card.locator(".recurring-row", { hasText: "넷플릭스" }).getByRole("button", { name: "고정지출로 등록" }).click(); await wait(pg, 500);
  check("정기결제: 문자 결제는 따로 만들지 않는다는 안내", (await pg.innerText("body")).includes("문자로 들어오니 따로 만들지 않아요"));
  await card.locator(".recurring-row", { hasText: "헬스장A" }).getByRole("button", { name: "고정지출로 등록" }).click(); await wait(pg, 500);
  check("정기결제: 자동 기록 안내", (await pg.innerText("body")).includes("매달 8일에 자동으로 기록돼요"));
  await card.locator(".recurring-row", { hasText: "유튜브" }).getByRole("button", { name: "정기결제 아니에요" }).click(); await wait(pg, 500);
  check("정기결제: 모두 처리하면 카드 사라짐", (await pg.locator(".recurring-card").count()) === 0);
  const d = await stored(pg);
  const rules = d.settings.fixedTransactionRules;
  check("정기결제: 규칙 2개 저장", JSON.stringify(rules.map((r) => r.content).sort()) === JSON.stringify(["넷플릭스", "헬스장A"]), rules);
  check("정기결제: 넷플릭스는 자동 생성 안 함(skipAuto)", rules.find((r) => r.content === "넷플릭스")?.skipAuto === true);
  check("정기결제: 숨김 저장", JSON.stringify(d.settings.dismissedRecurring) === JSON.stringify(["유튜브프리미엄"]), d.settings.dismissedRecurring);
  await pg.reload({ waitUntil: "networkidle" }); await wait(pg, 800);
  check("정기결제: 새로고침 후에도 안 보임", (await pg.locator(".recurring-card").count()) === 0);
  check("정기결제: 화면 오류 없음", !errs.length, errs);
  await ctx.close();
}

// ─────────────────────────────── 카드값 미리보기
async function cardBill() {
  let i = 0;
  const ex = (date, amount, card, content, extra = {}) => ({ id: `t${++i}`, date, type: "지출", cat1: "식비", cat2: "외식", amount, outAccount: card, content, ...extra });
  const P = monthsAgo(1);
  const seed = {
    accounts: [
      { id: "a1", name: "현대카드", type: "카드", active: true, payDay: 14 },
      { id: "a2", name: "신한카드", type: "카드", active: true },
      { id: "a3", name: "국민통장", type: "은행", active: true },
    ],
    transactions: [ex(`${P}-03`, 40000, "현대카드", "마트A"), ex(`${P}-15`, 25000, "현대카드", "식당B"), ex(`${P}-20`, 900000, "현대카드", "가전C", { memo: "3개월 할부" }), ex(`${MONTH}-02`, 15000, "현대카드", "카페D"), ex(`${P}-05`, 30000, "신한카드", "주유E")],
    budgets: [], settings: {},
  };
  const { ctx, pg, errs } = await newPage({ mobile: true, seed });
  const card = pg.locator(".cardbill-card");
  const txt = await card.innerText();
  check("카드값: 카드 표시", txt.includes("다가오는 카드값") && txt.includes("현대카드"), txt);
  check("카드값: 결제일 미설정 카드 안내", (await pg.locator(".cardbill-setup", { hasText: "신한카드" }).count()) === 1);
  check("카드값: 할부 포함 표시", txt.includes("할부 300,000원 포함"), txt);
  await card.locator(".cardbill-row", { hasText: "현대카드" }).locator("button").first().click(); await wait(pg, 300);
  const row = await card.locator(".cardbill-row", { hasText: "현대카드" }).innerText();
  check("카드값: 펼치면 할부 회차", row.includes("할부 1/3회"), row);
  await pg.getByLabel("신한카드 결제일").selectOption("14"); await wait(pg, 500);
  check("카드값: 결제일 정하면 청구서 생김", (await card.locator(".cardbill-row", { hasText: "신한카드" }).count()) === 1);
  const sh = (await stored(pg)).accounts.find((a) => a.name === "신한카드");
  check("카드값: 저장 payDay 14, cycleStart 1", sh?.payDay === 14 && sh?.cycleStart === 1, sh);
  await card.locator(".cardbill-row", { hasText: "현대카드" }).getByRole("button", { name: "결제일·이용기간 바꾸기" }).click();
  await pg.getByLabel("출금 통장").selectOption("국민통장"); await wait(pg, 400);
  check("카드값: 출금 통장 표시", (await card.innerText()).includes("국민통장에서"));
  check("카드값: 화면 오류 없음", !errs.length, errs);
  await ctx.close();
}

// ─────────────────────────────── 할부
async function installments() {
  const seed = {
    accounts: [{ id: "a1", name: "현대카드", type: "카드", active: true, payDay: 14 }, { id: "a3", name: "국민통장", type: "은행", active: true }],
    transactions: [
      { id: "nb", date: `${monthsAgo(3)}-15`, type: "지출", cat1: "생활", cat2: "생필품", amount: 1000000, outAccount: "현대카드", content: "노트북", memo: "문자 자동입력 · 현대 · 3개월 할부" },
      { id: "sofa", date: `${MONTH}-01`, type: "지출", cat1: "생활", cat2: "생필품", amount: 600000, outAccount: "현대카드", content: "소파", installmentMonths: 6 },
      { id: "tv", date: `${MONTH}-02`, type: "지출", cat1: "생활", cat2: "생필품", amount: 900000, outAccount: "현대카드", content: "TV", memo: "문자 자동입력 · 현대 · 3개월 할부" },
    ],
    budgets: [], settings: {},
  };
  const { ctx, pg, errs } = await newPage({ seed });
  const box = pg.locator(".installment-box");
  check("할부: 요약 3건", (await box.innerText()).includes("진행 중인 할부 3건"));
  await box.locator("button").first().click(); await wait(pg, 300);
  check("할부: 3줄", (await box.locator(".installment-row").count()) === 3);
  const sofa = (await box.locator(".installment-row", { hasText: "소파" }).innerText()).replace(/\n/g, " ");
  check("할부: 소파 6개월·남은 금액", sofa.includes("6개월") && sofa.includes("남은 600,000원"), sofa);
  await goTab(pg, "거래·가계부", "거래내역");
  await pg.locator("table tbody tr", { hasText: "소파" }).getByRole("button", { name: "수정" }).click(); await wait(pg, 500);
  const sel = pg.getByLabel("할부 개월");
  check("할부: 수정 시 할부 칸 = 6개월", (await sel.count()) === 1 && (await sel.inputValue()) === "6");
  await sel.selectOption("1");
  await pg.getByRole("button", { name: "수정 저장", exact: true }).click(); await wait(pg, 1200);
  check("할부: 일시불로 저장", (await stored(pg)).transactions.find((t) => t.id === "sofa")?.installmentMonths === 1);
  await pg.locator("table tbody tr", { hasText: "TV" }).getByRole("button", { name: "수정" }).click(); await wait(pg, 500);
  check("할부: 메모의 3개월 할부가 칸에 반영", (await pg.getByLabel("할부 개월").inputValue()) === "3");
  await goTab(pg, "홈");
  check("할부: 일시불로 바꾸면 목록에서 빠짐", (await pg.locator(".installment-box").innerText()).includes("진행 중인 할부 2건"));
  check("할부: 화면 오류 없음", !errs.length, errs);
  await ctx.close();
}

// ─────────────────────────────── 알림 시간
async function notifyHour() {
  const { ctx, pg, errs } = await newPage({ seed: { accounts: [], transactions: [], settings: {} } });
  await goTab(pg, "자동화", "알림·문자 연동");
  const sel = pg.getByLabel("알림 받는 시간");
  check("알림 시간: 기본 저녁 9시", (await sel.count()) === 1 && (await sel.inputValue()) === "21");
  check("알림 시간: 설명 저녁 9시", (await pg.innerText("body")).includes("매일 저녁 9시에"));
  await sel.selectOption("8"); await wait(pg, 400);
  check("알림 시간: 설명이 오전 8시로", (await pg.innerText("body")).includes("매일 오전 8시에"));
  const n = (await stored(pg)).settings.notify;
  check("알림 시간: hour 8 저장", n?.hour === 8, n);
  check("알림 시간: 화면 오류 없음", !errs.length, errs);
  await ctx.close();
}

// ─────────────────────────────── 가족과 함께 보기 (가짜 Supabase)
const O = "11111111-1111-1111-1111-111111111111";
const M = "22222222-2222-2222-2222-222222222222";
const ADD_PERMS = { tx: "add", budget: true, cards: true, assets: false, invest: false, goals: false };
const memberRow = (perms = ADD_PERMS) => ({ owner_id: O, member_id: M, owner_label: "승훈", member_label: "아내", perms, created_at: "2026-12-10T00:00:00Z" });
const BOOK = {
  owner_id: O, owner_label: "승훈", member_label: "아내", perms: ADD_PERMS,
  accounts: [{ name: "현대카드", type: "카드", active: true, payDay: 14 }, { name: "국민통장", type: "은행", active: true }],
  categories: { 지출: { 식비: ["외식", "식재료"], 생활: ["생필품"] }, 수입: { 기타수입: ["용돈"] } },
  budgets: [{ cat1: "식비", budget: 500000 }], fixedRules: [],
};
const OWNER_TXS = [
  { id: "o1", data: { id: "o1", date: TODAY, type: "지출", amount: 120000, content: "마트", cat1: "식비", cat2: "식재료", outAccount: "현대카드" } },
  { id: "m-old", data: { id: "m-old", date: TODAY, type: "지출", amount: 8000, content: "커피", cat1: "식비", cat2: "외식", addedBy: M, addedByLabel: "아내", needsReview: true } },
];

function sessionFor(uid, email) {
  const exp = Math.floor(NOW.getTime() / 1000) + 86400;
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const jwt = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: uid, role: "authenticated", aud: "authenticated", exp, iat: exp - 86400, email })}.sig`;
  return { access_token: jwt, refresh_token: "r", expires_in: 86400, expires_at: exp, token_type: "bearer", user: { id: uid, email, aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {}, created_at: "2026-01-01T00:00:00Z" } };
}

class FakeSupabase {
  constructor({ uid, members = [], book = null, ownerTxs = [], invites = [], profile = null }) {
    Object.assign(this, { uid, members, book, ownerTxs, invites, profile });
    this.calls = [];
  }
  call(path) { return this.calls.find((c) => c.path === path); }
  async handle(route) {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname;
    const body = req.postData();
    this.calls.push({ method: req.method(), path, query: url.search, body });
    const json = (obj, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(obj) });
    const empty = () => route.fulfill({ status: 204, body: "" });
    if (path.startsWith("/auth/v1/")) return json({ id: this.uid, aud: "authenticated", role: "authenticated", email: "x@test" });
    if (path === "/rest/v1/household_members") {
      if (req.method() === "GET") return json(this.members);
      this.members = []; return empty();
    }
    if (path === "/rest/v1/household_invites") return req.method() === "GET" ? json(this.invites) : empty();
    if (path === "/rest/v1/rpc/get_shared_book") return json(this.book);
    if (path === "/rest/v1/rpc/create_household_invite") return json("K7QM-2XRP-9D");
    if (path === "/rest/v1/rpc/update_household_member") return json(JSON.parse(body).p_perms);
    if (path === "/rest/v1/rpc/accept_household_invite") {
      this.members = [memberRow()];
      return json({ owner_id: O, owner_label: "승훈", perms: ADD_PERMS });
    }
    if (path === "/rest/v1/rpc/list_my_backups") return json([{ day: "2026-12-10", tx_count: 2, bytes: 4096, created_at: "2026-12-09T19:07:00Z" }, { day: "2026-12-09", tx_count: 1, bytes: 2048, created_at: "2026-12-08T19:07:00Z" }]);
    if (path === "/rest/v1/rpc/get_my_backup") {
      const day = JSON.parse(body).p_day;
      return json({ accounts: [{ id: "a1", name: "백업통장", type: "은행", active: true }], settings: {}, transactions: [{ id: "bk1", date: day, type: "지출", cat1: "식비", cat2: "외식", amount: 7777, outAccount: "백업통장", content: "백업거래" }], backupDay: day });
    }
    if (path.startsWith("/rest/v1/rpc/")) return json(null);
    if (path === "/rest/v1/app_transactions") {
      const uidQ = url.searchParams.get("user_id") || "";
      if (req.method() === "GET") return json(uidQ === `eq.${O}` && this.uid !== O ? this.ownerTxs : []);
      if (req.method() === "POST") return json([], 201);
      return json([{ id: (url.searchParams.get("id") || "x").replace("eq.", "") }]);
    }
    if (path === "/rest/v1/asset_app_profiles") {
      if (req.method() === "GET") return json(this.profile ? [this.profile] : []);
      this.savedProfile = JSON.parse(body || "null");
      return json([], 201);
    }
    return json([]);
  }
}
const openAs = (fake, email, opts = {}) =>
  newPage({ ...opts, fake, url: opts.url || FAKE_URL, initExtra: { "sb-hhtestfake-auth-token": JSON.stringify(sessionFor(fake.uid, email)) } });

async function householdOwner() {
  const fake = new FakeSupabase({ uid: O, members: [memberRow()], invites: [{ code_hash: "h1", perms: ADD_PERMS, member_label: "엄마", expires_at: "2026-12-17T00:00:00Z", used_by: null }] });
  const { ctx, pg, errs } = await openAs(fake, "owner@test");
  await goTab(pg, "설정", "기본 설정"); await wait(pg, 400);
  const card = pg.locator(".household-card");
  const txt = await card.innerText();
  check("가족(대표): 아내와 권한 설명", txt.includes("아내") && txt.includes("보기 + 입력"), txt.slice(0, 300));
  check("가족(대표): 안 쓴 초대 표시", txt.includes("엄마") && txt.includes("지우기"), txt.slice(0, 400));
  await card.getByRole("button", { name: "+ 가족 초대하기" }).click();
  const form = card.locator(".invite-form");
  await form.getByPlaceholder("예: 아내").fill("동생");
  await form.getByPlaceholder("예: 승훈").fill("승훈");
  await form.getByRole("button", { name: "가계부 같이 쓰기" }).click();
  await form.getByRole("button", { name: "세부 조정" }).click();
  await form.getByLabel("자산·부채").check();
  check("가족(대표): 세부 조정하면 '직접 설정'", (await form.innerText()).includes("직접 설정"));
  await form.getByRole("button", { name: "초대 코드 만들기" }).click(); await wait(pg, 600);
  const inv = JSON.parse(fake.call("/rest/v1/rpc/create_household_invite")?.body || "{}");
  check("가족(대표): 초대 권한 = 입력 + 자산", JSON.stringify(inv.p_perms) === JSON.stringify({ tx: "add", budget: true, cards: true, assets: true, invest: false, goals: false }) && inv.p_member_label === "동생", inv);
  check("가족(대표): 코드 표시", (await card.locator(".invite-made").innerText()).includes("K7QM-2XRP-9D"));
  await card.locator(".invite-made").getByRole("button", { name: "닫기" }).click();
  const row = card.locator(".household-member", { hasText: "아내" });
  await row.getByRole("button", { name: "권한 바꾸기" }).click();
  await row.getByRole("button", { name: "합계만" }).click();
  await row.getByRole("button", { name: "권한 저장" }).click(); await wait(pg, 600);
  const upd = JSON.parse(fake.call("/rest/v1/rpc/update_household_member")?.body || "{}");
  check("가족(대표): 권한 저장 = 합계만", upd.p_perms?.tx === "summary" && upd.p_member === M, upd);
  await row.getByRole("button", { name: "내보내기" }).click();
  check("가족(대표): 내보내기는 확인 단계를 거침", (await row.getByRole("button", { name: "정말 내보내기" }).count()) === 1);
  check("가족(대표): 화면 오류 없음", !errs.length, errs);
  await ctx.close();
}

async function householdMember() {
  const fake = new FakeSupabase({ uid: M, members: [memberRow()], book: BOOK, ownerTxs: OWNER_TXS });
  const { ctx, pg, errs } = await openAs(fake, "member@test", { mobile: true });
  const sw = pg.locator("select.book-switcher:visible");
  check("가족(구성원): 상단에 가계부 전환", (await sw.count()) === 1);
  await sw.selectOption(O); await wait(pg, 1500);
  const sb = pg.locator(".shared-book");
  const txt = await sb.innerText();
  check("가족(구성원): 대표 가계부·권한 표시", txt.includes("승훈님의 가계부") && txt.includes("보기 + 입력"), txt.slice(0, 200));
  check("가족(구성원): 이번 달 지출 128,000원", txt.includes("128,000원"), txt.slice(0, 400));
  check("가족(구성원): 예산(식비 500,000원)", txt.includes("식비") && txt.includes("500,000원"));
  check("가족(구성원): 권한 없는 자산·투자 칸 없음", (await pg.locator(".shared-assets, .shared-invest").count()) === 0);
  const rows = sb.locator(".shared-tx-row");
  check("가족(구성원): 거래 2건", (await rows.count()) === 2);
  check("가족(구성원): 대표 거래는 수정 불가", (await rows.filter({ hasText: "마트" }).getByRole("button", { name: "수정" }).count()) === 0);
  check("가족(구성원): 내가 입력한 거래는 수정 가능", (await rows.filter({ hasText: "커피" }).getByRole("button", { name: "수정" }).count()) === 1);
  await sb.getByRole("button", { name: "+ 거래 추가" }).click();
  const form = sb.locator(".shared-tx-form");
  await form.getByLabel("한 줄로 입력").fill("점심 9천원 현대카드");
  await form.getByRole("button", { name: "채우기" }).click();
  check("가족(구성원): 한 줄 입력으로 금액 채움", (await form.getByLabel("금액").inputValue()) === "9000");
  await form.getByRole("button", { name: "대표 가계부에 추가" }).click(); await wait(pg, 800);
  const ins = fake.calls.find((c) => c.method === "POST" && c.path === "/rest/v1/app_transactions" && (c.body || "").includes(O));
  let r = ins ? JSON.parse(ins.body) : {};
  r = Array.isArray(r) ? r[0] : r;
  const d = r.data || {};
  check("가족(구성원): 대표 계정 행으로 저장", r.user_id === O, r);
  check("가족(구성원): addedBy·확인 필요·금액·카드", d.addedBy === M && d.needsReview === true && d.amount === 9000 && d.outAccount === "현대카드", d);
  check("가족(구성원): 목록에 바로 보임", (await sb.locator(".shared-tx-row").count()) === 3);
  await sb.getByRole("button", { name: "내 가계부로" }).click(); await wait(pg, 600);
  check("가족(구성원): 내 가계부로 전환", (await pg.locator(".shared-book").count()) === 0);
  check("가족(구성원): 화면 오류 없음", !errs.length, errs);
  await ctx.close();
}

async function householdSummary() {
  const perms = { tx: "summary", budget: true, cards: false, assets: false, invest: false, goals: false };
  const book = { owner_id: O, owner_label: "승훈", member_label: "아내", perms, budgets: [{ cat1: "식비", budget: 500000 }], fixedRules: [], summary: { month: MONTH, months: [{ month: MONTH, income: 0, expense: 128000 }], byCat: [{ month: MONTH, cat1: "식비", amount: 128000 }] } };
  const fake = new FakeSupabase({ uid: M, members: [memberRow(perms)], book, ownerTxs: OWNER_TXS });
  const { ctx, pg, errs } = await openAs(fake, "member@test");
  await pg.locator("select.book-switcher:visible").selectOption(O); await wait(pg, 1500);
  const txt = await pg.locator(".shared-book").innerText();
  check("가족(합계만): 지출 합계·예산", txt.includes("128,000원") && txt.includes("식비"), txt.slice(0, 300));
  check("가족(합계만): 거래 목록 없음", (await pg.locator(".shared-transactions").count()) === 0);
  check("가족(합계만): 거래 조회 요청 자체를 안 보냄", !fake.calls.some((c) => c.path === "/rest/v1/app_transactions" && c.query.includes(O)));
  await pg.reload(); await wait(pg, 1500);
  check("가족(합계만): 새로고침해도 함께 보는 가계부 유지", (await pg.locator(".shared-book").count()) === 1);
  check("가족(합계만): 화면 오류 없음", !errs.length, errs);
  await ctx.close();
}

async function householdJoin() {
  const fake = new FakeSupabase({ uid: M });
  const { ctx, pg, errs } = await openAs(fake, "member@test", { url: FAKE_URL + "?join=k7qm2xrp9d" });
  const banner = pg.locator(".join-banner");
  check("초대 링크: 배너와 정리된 코드", (await banner.count()) === 1 && (await banner.innerText()).includes("K7QM-2XRP-9D"));
  check("초대 링크: 주소창에서 코드 지움", !pg.url().includes("join="), pg.url());
  await banner.getByRole("button", { name: "참여하기" }).click(); await wait(pg, 1500);
  const acc = fake.call("/rest/v1/rpc/accept_household_invite");
  check("초대 링크: 참여 요청", acc && JSON.parse(acc.body).p_code === "K7QM-2XRP-9D", acc);
  check("초대 링크: 참여 후 바로 전환 가능", (await pg.locator(".join-banner").count()) === 0 && (await pg.locator("select.book-switcher:visible").count()) === 1);
  check("초대 링크: 화면 오류 없음", !errs.length, errs);
  await ctx.close();
}


// ─────────────────────────────── 홈·시작 체크리스트·입력 칸 안내
async function home() {
  const { ctx, pg, errs } = await newPage({ seed: { accounts: [{ id: "c1", name: "현대카드", type: "카드", active: true }, { id: "b1", name: "국민통장", type: "은행", active: true }], transactions: [], settings: {} } });
  const setup = pg.locator(".setup-card");
  check("홈: 새 사용자에게 시작 설정 표시", (await setup.count()) === 1 && (await setup.innerText()).includes("6개 중 0개 완료"));
  check("홈: 새 사용자에게 재무 점수·분석을 바로 보여주지 않음", (await pg.locator("#home-detail-body").count()) === 0);
  check("홈: 남의 목표(출산 등)가 없음", !(await pg.innerText("body")).includes("출산"));
  check("홈: 안 쓴 카드는 결제일을 따로 묻지 않음", (await pg.locator(".cardbill-setup").count()) === 0);
  const h = await pg.evaluate(() => document.documentElement.scrollHeight);
  check("홈: 첫 화면 길이 화면 3장 이하", h <= 3000, `${h}px`);
  await setup.locator("[data-step='cards']").getByRole("button").click(); await wait(pg, 1000);
  check("체크리스트: 카드 결제일 → 계좌·카드 화면", (await pg.locator("button.subtab.active").innerText()).includes("계좌·카드"));
  await goTab(pg, "거래·가계부", "예산");
  await goTab(pg, "홈");
  check("체크리스트: 예산 화면을 열면 '예산 확인' 완료", (await pg.locator(".setup-card [data-step='budget']").getAttribute("class")).includes("done"));
  await pg.locator(".setup-card [data-step='firstTx']").getByRole("button").click(); await wait(pg, 600);
  const qa = pg.locator(".qa-sheet[role='dialog']");
  check("체크리스트: 첫 거래 → 빠른 입력 창(일반거래)", (await qa.count()) === 1 && (await qa.locator(".qa-mode-btn.active").innerText()).includes("일반거래"));
  await pg.keyboard.press("Escape"); await wait(pg, 300);
  await pg.goto(BASE_URL, { waitUntil: "networkidle" }); await wait(pg, 600);
  await goTab(pg, "거래·가계부", "거래내역");
  check("입력 칸: 처음에는 빨간 오류 표시 없음", (await pg.locator(".form-grid .field-has-error").count()) === 0);
  check("입력 칸: 라벨과 입력칸 연결(금액)", (await pg.getByLabel("금액", { exact: true }).count()) >= 1);
  await pg.getByRole("button", { name: "거래 저장", exact: true }).click(); await wait(pg, 400);
  check("입력 칸: 저장을 누르면 빠진 칸 표시", (await pg.locator(".form-grid .field-has-error").count()) >= 1);
  check("홈·입력: 화면 오류 없음", !errs.length, errs);
  await ctx.close();

  // 거래가 있으면: 요약·최근 거래·예산 막대, '나중에 할게요'로 체크리스트 접기
  const txs = [
    { id: "h1", date: "2026-12-09", type: "지출", cat1: "식비", cat2: "외식", amount: 30000, outAccount: "국민통장", content: "저녁" },
    { id: "h2", date: "2026-12-10", type: "지출", cat1: "식비", cat2: "외식", amount: 12000, outAccount: "국민통장", content: "점심" },
    { id: "h3", date: "2026-11-05", type: "지출", cat1: "식비", cat2: "외식", amount: 100000, outAccount: "국민통장", content: "회식" },
    { id: "h4", date: "2026-12-01", type: "수입", cat1: "근로소득", cat2: "월급", amount: 3000000, inAccount: "국민통장", content: "월급" },
  ];
  const p2 = await newPage({ seed: { accounts: [{ id: "b1", name: "국민통장", type: "은행", active: true }], transactions: txs, budgets: [{ id: "bg", cat1: "식비", budget: 100000 }], settings: {} } });
  const sum = await p2.pg.locator(".home-summary").innerText();
  check("홈: 이번 달 지출 42,000원", sum.includes("42,000"), sum);
  check("홈: 오늘 12,000원·수입 3,000,000원", sum.includes("12,000원") && sum.includes("3,000,000원"), sum);
  check("홈: 지난달 이맘때 비교", sum.includes("지난달 이맘때보다 58,000원 덜 썼어요"), sum);
  check("홈: 예산 남은 금액", sum.includes("58,000원 남음"), sum);
  check("홈: 최근 거래 4건", (await p2.pg.locator(".home-recent-list li").count()) === 4);
  await p2.pg.getByRole("button", { name: "나중에 할게요" }).click(); await wait(p2.pg, 400);
  check("홈: '나중에 할게요'로 체크리스트 숨김", (await p2.pg.locator(".setup-card").count()) === 0);
  await goTab(p2.pg, "설정", "기본 설정");
  check("설정: 체크리스트는 설정에서 계속 보임", (await p2.pg.locator(".setup-card").count()) === 1);
  check("홈(거래 있음): 화면 오류 없음", !p2.errs.length, p2.errs);
  await p2.ctx.close();
}

// ─────────────────────────────── 서버 자동 백업 (가짜 서버)
async function serverBackups() {
  const fake = new FakeSupabase({ uid: O });
  const { ctx, pg, errs } = await openAs(fake, "owner@test", { seed: { accounts: [], transactions: [{ id: "now1", date: TODAY, type: "지출", cat1: "식비", amount: 1000, content: "지금거래" }], settings: {} } });
  await goTab(pg, "설정", "백업·데이터"); await wait(pg, 800);
  const card = pg.locator("#server-backups");
  const txt = await card.innerText();
  check("서버 백업: 날짜별 목록", txt.includes("12월 10일 (목)") && txt.includes("거래 2건"), txt.slice(0, 300));
  const dl = pg.waitForEvent("download", { timeout: 5000 }).catch(() => null);
  await card.getByRole("button", { name: "12월 10일 (목) 백업 내려받기" }).click();
  const file = await dl;
  check("서버 백업: 파일 내려받기", file && file.suggestedFilename() === "season-server-backup-2026-12-10.json", file?.suggestedFilename());
  const rb = card.getByRole("button", { name: "12월 9일 (수) 상태로 되돌리기" });
  await rb.click({ timeout: 8000 }); await wait(pg, 400);
  const ok = pg.getByRole("button", { name: "확인", exact: true });
  await ok.last().click({ timeout: 8000 }); await wait(pg, 800);
  const d = await stored(pg);
  check("서버 백업: 되돌리면 그날 거래로 바뀜", d.transactions.length === 1 && d.transactions[0].id === "bk1" && d.restoredFromServerBackup === "2026-12-09", d.transactions.map((t) => t.id));
  check("서버 백업: 화면 오류 없음", !errs.length, errs);
  await ctx.close();
}

// ─────────────────────────────── 처음 로그인: 오래된 서버 설정이 이 기기 최신 설정을 덮어쓰지 않음
async function firstLogin() {
  const oldProfile = { user_id: O, updated_at: "2026-05-07T08:51:32+00:00", data: { version: 10, accounts: [{ id: "x", name: "옛통장", type: "은행", active: true }], settings: { notify: { hour: 21 } }, budgets: [] } };
  const fake = new FakeSupabase({ uid: O, profile: oldProfile });
  const seed = { accounts: [{ id: "a1", name: "새카드", type: "카드", active: true, payDay: 14 }], transactions: [{ id: "mine1", date: TODAY, type: "지출", cat1: "식비", cat2: "외식", amount: 5000, outAccount: "새카드", content: "점심" }], budgets: [{ id: "b", cat1: "식비", budget: 300000 }], settings: { notify: { hour: 8 } } };
  const { ctx, pg, errs } = await openAs(fake, "owner@test", { seed });
  await wait(pg, 1200);
  const dlg = pg.locator("[role='dialog'][aria-labelledby='sync-dialog-title']");
  const txt = (await dlg.count()) ? await dlg.innerText() : "";
  check("처음 로그인: 서버와 다르면 고르는 창", txt.includes("이 기기와 서버의 가계부가 달라요") && txt.includes("계좌·예산·자산·설정도 서버와 달라요"), txt.slice(0, 200));
  check("처음 로그인: 서버 마지막 저장 시각 표시", txt.includes("2026-05-07"), txt);
  check("처음 로그인: 고르기 전에는 서버에 저장 안 함", !fake.savedProfile);
  await dlg.getByRole("button", { name: /이 기기 그대로 쓰기/ }).click(); await wait(pg, 1500);
  const d = await stored(pg);
  check("이 기기 그대로: 이 기기 계좌·설정 유지", d.accounts.some((a) => a.name === "새카드") && !d.accounts.some((a) => a.name === "옛통장") && d.settings.notify.hour === 8, d.accounts.map((a) => a.name));
  const saved = Array.isArray(fake.savedProfile) ? fake.savedProfile[0] : fake.savedProfile;
  check("이 기기 그대로: 서버에 이 기기 설정 저장", saved?.data?.settings?.notify?.hour === 8, saved?.data?.settings);
  check("처음 로그인: 화면 오류 없음", !errs.length, errs);
  await ctx.close();
}

const SUITES = { home, recurring, cardBill, installments, notifyHour, householdOwner, householdMember, householdSummary, householdJoin, serverBackups, firstLogin };
for (const [name, fn] of Object.entries(SUITES)) {
  if (ONLY.length && !ONLY.some((o) => name.toLowerCase().startsWith(o.toLowerCase()))) continue;
  const before = results.length;
  try {
    await fn();
  } catch (e) {
    check(`${name} 중단`, false, String(e.message || e).split("\n")[0]);
  }
  console.log(`[${name}]\n  ` + results.slice(before).join("\n  "));
}
await browser.close();

if (failed) {
  console.log(`\n❌ 화면 시험 ${failed}개 실패`);
  process.exit(1);
}
console.log(`\n✅ 화면 시험 ${results.length}개 모두 통과`);
