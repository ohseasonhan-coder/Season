// 배포 전 자동 점검(스모크 테스트)
// 빌드된 앱을 헤드리스 브라우저로 열어 모든 탭을 눌러보고,
// 런타임 오류·오류 화면이 나오면 실패(exit 1) 처리합니다.
//
// 실행: npm run build && npx vite preview --port 4173 & node scripts/smoke-test.mjs
// 환경변수: BASE_URL (기본 http://localhost:4173), CHROME_PATH (로컬 크롬 사용 시)

import { chromium } from "playwright";
import { mkdirSync, readFileSync } from "node:fs";

const BASE_URL = process.env.BASE_URL || "http://localhost:4173";
const SHOT_DIR = "smoke-screenshots";
const ONBOARDING_KEY = "season-onboarding-done-v1";
const ERROR_SCREENS = ["앱 화면을 불러오는 중 문제가 발생", "앱 로드 오류", "앱 Promise 오류"];

mkdirSync(SHOT_DIR, { recursive: true });
const failures = [];
const pageErrors = [];

const browser = await chromium.launch(
  process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH, args: ["--no-sandbox"] } : {}
);

async function hasErrorScreen(page) {
  const text = await page.innerText("body").catch(() => "");
  return ERROR_SCREENS.find((s) => text.includes(s));
}

async function check(name, page, fn) {
  const before = pageErrors.length;
  try {
    await fn();
    const screen = await hasErrorScreen(page);
    if (screen) throw new Error(`오류 화면 표시: "${screen}"`);
    if (pageErrors.length > before) throw new Error(pageErrors.slice(before).join(" / "));
    console.log(`  ✓ ${name}`);
  } catch (e) {
    failures.push(`${name}: ${e.message}`);
    console.log(`  ✗ ${name} — ${e.message}`);
    await page.screenshot({ path: `${SHOT_DIR}/${name.replace(/[^\w가-힣-]/g, "_")}.png` }).catch(() => {});
  }
}

try {
  // ── 데스크톱
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 }, acceptDownloads: true });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => pageErrors.push(String(e.message || e)));

  console.log("데스크톱");
  await check("첫 화면(온보딩)", page, async () => {
    await page.goto(BASE_URL, { waitUntil: "networkidle" });
    await page.waitForTimeout(1500);
  });

  await page.evaluate((k) => localStorage.setItem(k, "1"), ONBOARDING_KEY);
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForTimeout(1000);

  // 메뉴: 6개 묶음(사이드바) × 묶음 안 하위 화면(위쪽 탭)을 모두 눌러 봄
  const navCount = await page.locator("button.nav-item").count();
  if (navCount !== 6) failures.push(`메뉴 묶음이 ${navCount}개입니다 (6개여야 함)`);
  let screens = 0;
  for (let i = 0; i < navCount; i++) {
    const btn = page.locator("button.nav-item").nth(i);
    const group = (await btn.getAttribute("aria-label")) || `묶음${i + 1}`;
    await check(`메뉴: ${group}`, page, async () => {
      await btn.click({ timeout: 5000 });
      await page.waitForTimeout(400);
    });
    screens++;
    const subCount = await page.locator("button.subtab").count();
    for (let j = 1; j < subCount; j++) {
      const sub = page.locator("button.subtab").nth(j);
      const label = (await sub.getAttribute("aria-label")) || `화면${j + 1}`;
      await check(`화면: ${group} › ${label}`, page, async () => {
        await sub.click({ timeout: 5000 });
        await page.waitForTimeout(400);
      });
      screens++;
    }
  }
  if (screens < 20) failures.push(`눌러 본 화면이 ${screens}개뿐입니다 (20개여야 함)`);

  await check("홈: 자세한 분석 펼치기", page, async () => {
    await page.locator("button.nav-item[aria-label='홈']").click();
    await page.waitForTimeout(300);
    await page.locator(".home-detail-toggle").click();
    await page.waitForTimeout(1200);
    if ((await page.locator("#home-detail-body").innerText()).trim().length < 50) throw new Error("분석 내용이 비어 있음");
    await page.locator(".home-detail-toggle").click();
  });

  await check("월간 리포트 HTML 다운로드", page, async () => {
    await page.locator("button.nav-item[aria-label='거래·가계부']").click();
    await page.locator("button.subtab[aria-label='월간 리포트']").click();
    await page.waitForTimeout(400);
    const [download] = await Promise.all([
      page.waitForEvent("download", { timeout: 5000 }),
      page.getByText("HTML 다운로드").click(),
    ]);
    // 파일명 보고 방식은 브라우저 버전마다 달라서, 내려받은 내용 자체를 확인
    const html = readFileSync(await download.path(), "utf-8");
    if (!html.includes("월간 재무 리포트") || !html.includes("</html>")) {
      throw new Error("다운로드된 리포트 내용이 비어 있거나 손상됨");
    }
  });

  await check("거래내역 CSV 버튼", page, async () => {
    await page.locator("button.nav-item[aria-label='거래·가계부']").click();
    await page.locator("button.subtab[aria-label='거래내역']").click();
    await page.waitForTimeout(400);
    if ((await page.getByText("CSV 내보내기").count()) === 0) throw new Error("CSV 내보내기 버튼 없음");
  });

  // ── 모바일
  console.log("모바일");
  const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true });
  const m = await mobile.newPage();
  m.on("pageerror", (e) => pageErrors.push(String(e.message || e)));
  await check("모바일 첫 화면", m, async () => {
    await m.goto(BASE_URL, { waitUntil: "networkidle" });
    await m.evaluate((k) => localStorage.setItem(k, "1"), ONBOARDING_KEY);
    await m.reload({ waitUntil: "networkidle" });
    await m.waitForTimeout(1000);
    const w = await m.evaluate(() => document.documentElement.scrollWidth);
    if (w > 400) throw new Error(`가로 스크롤 발생 (폭 ${w}px)`);
    const h = await m.evaluate(() => document.documentElement.scrollHeight);
    if (h > 844 * 4) throw new Error(`홈이 너무 깁니다 (${h}px, 화면 4장 이하여야 함)`);
  });
  await check("모바일 하단 메뉴·더보기", m, async () => {
    for (const label of ["가계부", "자산", "분석"]) {
      await m.locator(`.mobile-tab-btn[aria-label]`).filter({ hasText: label }).click();
      await m.waitForTimeout(400);
    }
    await m.locator(".mobile-tab-btn[aria-label='더보기']").click();
    await m.locator(".mobile-more-item[aria-label='알림·문자 연동']").click();
    await m.waitForTimeout(600);
    if ((await m.locator("#setup-notify").count()) === 0) throw new Error("알림 설정 화면이 열리지 않음");
    const w = await m.evaluate(() => document.documentElement.scrollWidth);
    if (w > 400) throw new Error(`가로 스크롤 발생 (폭 ${w}px)`);
  });
} catch (e) {
  failures.push(`점검 실행 실패: ${e.message}`);
} finally {
  await browser.close();
}

if (failures.length) {
  console.log(`\n❌ 실패 ${failures.length}건`);
  failures.forEach((f) => console.log(" - " + f));
  process.exit(1);
}
console.log("\n✅ 모든 점검 통과");
