// DB 변경 파일 점검 — supabase/migrations 가 규칙대로인지 확인 (CI에서 실행)
// 규칙: <14자리 버전>_<이름>.sql, 버전 중복·역순 금지, 비어 있으면 안 됨,
//       비밀값처럼 보이는 문자열(JWT, 긴 키)을 넣으면 안 됨, 이미 DB에 반영된 버전은 지우면 안 됨
import fs from "node:fs";
import path from "node:path";

const dir = path.resolve("supabase/migrations");
// 실제 DB 이력(supabase_migrations.schema_migrations)에 기록된 버전 — 새 파일을 반영하면 여기에 추가
export const APPLIED = [
  "20261201000000", // baseline_profiles
  "20261208053929", // api_usage_limit
  "20261208054549", // app_error_log
  "20261208084252", // app_transactions_table
  "20261209024804", // push_and_sms_automation
  "20261209030000", // daily_cron
  "20261210054632", // household_sharing
  "20261210083000", // ops_monitoring_backups
];

const errors = [];
const files = fs.readdirSync(dir).filter((f) => !f.startsWith(".")).sort();
const versions = [];
for (const f of files) {
  const m = /^(\d{14})_([a-z0-9_]+)\.sql$/.exec(f);
  if (!m) { errors.push(`파일 이름 규칙 위반: ${f} (예: 20261211000000_add_table.sql)`); continue; }
  const [, version] = m;
  if (versions.includes(version)) errors.push(`버전 중복: ${version}`);
  versions.push(version);
  const sql = fs.readFileSync(path.join(dir, f), "utf8");
  const body = sql.replace(/--.*$/gm, "").trim();
  if (!body) errors.push(`내용이 비어 있음: ${f}`);
  if (/eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}/.test(sql)) errors.push(`JWT처럼 보이는 비밀값: ${f}`);
  if (/\b(sk-ant-|sk_live_|sbp_)[A-Za-z0-9_-]{10,}/.test(sql)) errors.push(`API 키처럼 보이는 비밀값: ${f}`);
}
for (const v of APPLIED) {
  if (!versions.includes(v)) errors.push(`DB에 이미 반영된 버전의 파일이 없음: ${v} (반영된 파일은 지우거나 이름을 바꾸면 안 돼요)`);
}
const maxApplied = APPLIED.at(-1);
for (const v of versions) {
  if (!APPLIED.includes(v) && v < maxApplied) errors.push(`새 파일 버전 ${v}이 이미 반영된 마지막 버전 ${maxApplied}보다 앞서요 — 지금 시각으로 다시 이름 붙이세요`);
}

if (errors.length) {
  console.error("❌ DB 변경 파일 점검 실패\n- " + errors.join("\n- "));
  process.exit(1);
}
const pending = versions.filter((v) => !APPLIED.includes(v));
console.log(`✅ DB 변경 파일 ${files.length}개 정상` + (pending.length ? ` (아직 반영 안 된 새 파일: ${pending.join(", ")})` : ""));
