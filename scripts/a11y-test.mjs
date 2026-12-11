// 접근성 자동 점검 (axe) — 모든 화면을 열어 '심각(critical)·중대(serious)' 문제가 없는지 확인
// 글자 대비, 이름 없는 버튼, 라벨 없는 입력칸, 잘못된 역할(role) 등을 잡아냄
// 실행: npm run build && npx vite preview --port 4173 &  →  node scripts/a11y-test.mjs
//   (CI는 npm install --no-save playwright@1 @axe-core/playwright@4 후 실행)
import { chromium } from "playwright";
import AxeBuilder from "@axe-core/playwright";

const BASE_URL = (process.env.BASE_URL || "http://localhost:4173").replace(/\/$/, "") + "/";
const KEY = "asset-app-final-complete-v1";
const SEED = {
  accounts: [
    { id: "a1", name: "현대카드", type: "카드", active: true, payDay: 14 },
    { id: "a2", name: "국민통장", type: "은행", active: true },
  ],
  transactions: [
    { id: "t1", date: "2026-12-09", type: "지출", cat1: "식비", cat2: "외식", amount: 30000, outAccount: "현대카드", content: "저녁" },
    { id: "t2", date: "2026-12-01", type: "수입", cat1: "근로소득", cat2: "월급", amount: 3000000, inAccount: "국민통장", content: "월급" },
  ],
  budgets: [{ id: "b1", cat1: "식비", budget: 500000 }],
  settings: {},
};
// 차트 라이브러리 내부 SVG 등 앱이 고칠 수 없는 부분은 제외
const EXCLUDE = [".recharts-wrapper", ".recharts-responsive-container"];
const BLOCKING = new Set(["critical", "serious"]);

const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH, args: ["--no-sandbox"] } : {});
const failures = [];
const lines = [];

async function scan(page, name) {
  let builder = new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]);
  for (const sel of EXCLUDE) builder = builder.exclude(sel);
  const { violations } = await builder.analyze();
  const bad = violations.filter((v) => BLOCKING.has(v.impact));
  lines.push(`${bad.length ? "✗" : "✓"} ${name}${bad.length ? ` — ${bad.map((v) => `${v.id}(${v.nodes.length})`).join(", ")}` : ""}`);
  if (process.env.A11Y_VERBOSE) for (const v of bad) for (const nd of v.nodes) {
    const d = nd.any?.[0]?.data || {};
    console.log(`  · ${name} ${v.id} ${nd.target.join(" ")} ${d.fgColor ? `${d.fgColor}/${d.bgColor} ${d.contrastRatio}` : ""} «${(nd.html || "").slice(0, 90)}»`);
  }
  for (const v of bad) {
    failures.push(`[${name}] ${v.id} (${v.impact}): ${v.help}\n    예: ${v.nodes.slice(0, 2).map((x) => x.target.join(" ")).join(" | ")}`);
  }
}

for (const [label, opts] of [["데스크톱", { viewport: { width: 1280, height: 900 } }], ["모바일", { viewport: { width: 390, height: 844 }, isMobile: true }]]) {
  for (const theme of ["dark", "light"]) {
    const ctx = await browser.newContext({ ...opts, serviceWorkers: "block", timezoneId: "Asia/Seoul", locale: "ko-KR" });
    await ctx.clock.setFixedTime(new Date("2026-12-10T12:00:00+09:00"));
    await ctx.addInitScript(([KEY, SEED, theme]) => {
      localStorage.setItem("season-onboarding-done-v1", "1");
      localStorage.setItem("season-theme", theme);
      localStorage.setItem("season-fab-hint-shown", "1");
      if (!sessionStorage.getItem("a11y-seeded")) { localStorage.setItem(KEY, JSON.stringify(SEED)); sessionStorage.setItem("a11y-seeded", "1"); }
    }, [KEY, SEED, theme]);
    const page = await ctx.newPage();
    await page.goto(BASE_URL, { waitUntil: "networkidle" });
    await page.waitForTimeout(800);
    await scan(page, `${label}·${theme} 홈`);
    if (label === "데스크톱") {
      const groups = await page.locator("button.nav-item").count();
      for (let i = 1; i < groups; i++) {
        await page.locator("button.nav-item").nth(i).click();
        await page.waitForTimeout(500);
        const subs = await page.locator("button.subtab").count();
        for (let j = 0; j < Math.max(1, subs); j++) {
          if (subs) { await page.locator("button.subtab").nth(j).click(); await page.waitForTimeout(500); }
          const name = subs ? await page.locator("button.subtab").nth(j).getAttribute("aria-label") : await page.locator("button.nav-item").nth(i).getAttribute("aria-label");
          await scan(page, `${label}·${theme} ${name}`);
        }
      }
    } else {
      await page.locator(".mobile-tab-btn[aria-label='더보기']").click();
      await page.waitForTimeout(400);
      await scan(page, `${label}·${theme} 더보기 메뉴`);
      await page.keyboard.press("Escape");
    }
    await ctx.close();
  }
}
await browser.close();

console.log(lines.join("\n"));
if (failures.length) {
  console.log(`\n❌ 접근성 심각·중대 문제 ${failures.length}종\n` + failures.join("\n"));
  process.exit(1);
}
console.log(`\n✅ 접근성 점검 통과 (${lines.length}개 화면, 심각·중대 문제 없음)`);
