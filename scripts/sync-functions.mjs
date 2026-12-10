// 앱과 서버 함수가 같은 로직을 쓰도록 src의 공용 모듈을 supabase/functions/*/lib로 복사
// 실행: node scripts/sync-functions.mjs        (복사)
//       node scripts/sync-functions.mjs --check (CI: 복사본이 원본과 같은지 확인)
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { dirname } from "node:path";

const MAP = {
  "daily-digest": ["notifyRules.js", "fixedAuto.js", "webpush.js", "forecast.js", "finance.js", "recurring.js", "merchantRules.js", "cardBill.js"],
  "sms-ingest": ["smsParser.js", "merchantRules.js", "finance.js", "monthSummary.js", "cancelMatch.js", "forecast.js", "voiceEntry.js", "recurring.js"],
};
const check = process.argv.includes("--check");
let bad = 0;
for (const [fn, files] of Object.entries(MAP)) {
  for (const f of files) {
    const src = `src/${f}`, dst = `supabase/functions/${fn}/lib/${f}`;
    const body = "// 자동 생성 — 직접 고치지 말고 " + src + "를 고친 뒤 node scripts/sync-functions.mjs 실행\n" + readFileSync(src, "utf-8");
    if (check) {
      if (!existsSync(dst) || readFileSync(dst, "utf-8") !== body) { console.log("✗ 원본과 다름: " + dst); bad++; }
    } else {
      mkdirSync(dirname(dst), { recursive: true }); writeFileSync(dst, body); console.log("복사: " + dst);
    }
  }
}
if (check) { if (bad) { console.log("node scripts/sync-functions.mjs 를 실행하세요"); process.exit(1); } console.log("✅ 서버 함수 공용 모듈이 원본과 같음"); }
