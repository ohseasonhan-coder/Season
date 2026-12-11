// 거래 단위 클라우드 동기화(src/cloudSync.js) 시나리오 테스트
// 가짜 Supabase는 실제 Postgres처럼 jsonb 키 순서를 바꾸고, 시각을 "+00:00" 형식으로 돌려줌
// 실행: node scripts/test-cloud-sync.mjs

import { pull, push, makeBaseStore, fingerprint, mergeTransactions } from "../src/cloudSync.js";

// ── 가짜 Supabase ────────────────────────────────────────────────────────────
const reorder = (v) => {           // jsonb처럼 키 순서를 뒤섞음 (여기서는 역순)
  if (Array.isArray(v)) return v.map(reorder);
  if (v && typeof v === "object") return Object.fromEntries(Object.keys(v).reverse().map((k) => [k, reorder(v[k])]));
  return v;
};
const pgTime = (iso) => (iso ? new Date(iso).toISOString().replace("Z", "+00:00") : iso);

class FakeDB {
  constructor() { this.profiles = new Map(); this.tx = new Map(); this.calls = { upsertTx: 0, deleteTx: 0, upsertProfile: 0, selectTx: 0 }; }
  client() { const db = this; return { from: (t) => new Q(db, t) }; }
  txOf(uid) { return [...this.tx.values()].filter((r) => r.user_id === uid); }
}
class Q {
  constructor(db, table) { Object.assign(this, { db, table, op: "select", f: {}, inF: null }); }
  select() { this.op = this.op === "upsert" ? "upsert" : "select"; return this; }
  eq(c, v) { this.f[c] = v; return this; }
  in(c, v) { this.inF = [c, v]; return this; }
  order() { return this; }
  range(a, b) { this.rng = [a, b]; return this; }
  maybeSingle() { this.single = true; return this; }
  upsert(rows) { this.op = "upsert"; this.rows = Array.isArray(rows) ? rows : [rows]; return this; }
  delete() { this.op = "delete"; return this; }
  then(res, rej) { try { res(this.run()); } catch (e) { rej(e); } }
  run() {
    const { db } = this;
    if (this.table === "asset_app_profiles") {
      if (this.op === "upsert") {
        db.calls.upsertProfile++;
        for (const r of this.rows) db.profiles.set(r.user_id, { data: reorder(JSON.parse(JSON.stringify(r.data))), updated_at: pgTime(r.updated_at) });
        return { error: null };
      }
      const p = db.profiles.get(this.f.user_id);
      return { data: p ? { data: p.data, updated_at: p.updated_at } : null, error: null };
    }
    if (this.op === "upsert") {
      db.calls.upsertTx++;
      const keys = this.rows.map((r) => r.user_id + "|" + r.id);
      if (new Set(keys).size !== keys.length) return { error: { message: "ON CONFLICT DO UPDATE command cannot affect row a second time" } };
      for (const r of this.rows) db.tx.set(r.user_id + "|" + r.id, { ...r, data: reorder(JSON.parse(JSON.stringify(r.data))), updated_at: pgTime(r.updated_at) });
      return { error: null };
    }
    if (this.op === "delete") {
      db.calls.deleteTx++;
      for (const id of this.inF[1]) db.tx.delete(this.f.user_id + "|" + id);
      return { error: null };
    }
    db.calls.selectTx++;
    const rows = db.txOf(this.f.user_id).sort((a, b) => a.id.localeCompare(b.id)).map((r) => ({ id: r.id, data: r.data }));
    return { data: rows.slice(this.rng[0], this.rng[1] + 1), error: null };
  }
}

// ── 기기(브라우저) 흉내 ──────────────────────────────────────────────────────
class MemStorage { constructor() { this.m = new Map(); } getItem(k) { return this.m.has(k) ? this.m.get(k) : null; } setItem(k, v) { this.m.set(k, String(v)); } removeItem(k) { this.m.delete(k); } }
let clock = Date.parse("2026-12-08T00:00:00Z");
const now = () => new Date((clock += 1000)).toISOString();
const tx = (id, amount, extra = {}) => ({ id, date: "2026-12-0" + ((amount % 9) + 1), type: "지출", cat1: "식비", cat2: "외식", amount, content: "c" + id, ...extra });
const baseData = (txs, settings = { theme: "dark" }) => ({ version: 10, settings, accounts: [{ name: "통장" }], transactions: txs, lastSavedAt: now() });

class Device {
  constructor(db, userId) { this.db = db; this.userId = userId; this.storage = new MemStorage(); this.bs = makeBaseStore(this.storage); this.data = baseData([]); }
  async pull(choice) {
    const r = await pull({ supabase: this.db.client(), userId: this.userId, localData: this.data, baseStore: this.bs });
    if (r.status === "choose" || r.status === "profile_conflict") { this.last = r; if (choice) { r.commit(); this.data = r.options[choice]; } return r; }
    this.data = r.data; return r;
  }
  async push(manual = false) { return push({ supabase: this.db.client(), userId: this.userId, data: this.data, baseStore: this.bs, manual, now }); }
  add(...t) { this.data = { ...this.data, transactions: [...this.data.transactions, ...t] }; }
  remove(...ids) { this.data = { ...this.data, transactions: this.data.transactions.filter((t) => !ids.includes(t.id)) }; }
  edit(id, patch) { this.data = { ...this.data, transactions: this.data.transactions.map((t) => (t.id === id ? { ...t, ...patch } : t)) }; }
  ids() { return this.data.transactions.map((t) => t.id).sort(); }
}
const serverIds = (db, uid = "u1") => db.txOf(uid).map((r) => r.id).sort();

// ── 테스트 러너 ──────────────────────────────────────────────────────────────
let failed = 0;
async function t(name, fn) { try { await fn(); console.log("  ✓ " + name); } catch (e) { failed++; console.log("  ✗ " + name + " — " + e.message); } }
const eq = (a, b, msg) => { const A = JSON.stringify(a), B = JSON.stringify(b); if (A !== B) throw new Error(`${msg}: ${A} ≠ ${B}`); };
const ok = (c, msg) => { if (!c) throw new Error(msg); };

console.log("기본 동작");
await t("새 계정: 이 기기 데이터가 전부 서버로 올라감", async () => {
  const db = new FakeDB(); const A = new Device(db, "u1"); A.add(tx("a", 1), tx("b", 2));
  eq((await A.pull()).status, "new", "status");
  const r = await A.push(); ok(r.ok, r.message);
  eq(serverIds(db), ["a", "b"], "서버 거래"); ok(db.profiles.has("u1"), "설정 저장 안 됨");
  ok(!("transactions" in db.profiles.get("u1").data), "설정 JSON에 거래가 들어감");
});

await t("변경 없으면 아무것도 다시 올리지 않음 (jsonb 키 순서·시각 형식 차이에도)", async () => {
  const db = new FakeDB(); const A = new Device(db, "u1"); A.add(tx("a", 1)); await A.pull(); await A.push();
  const before = { ...db.calls };
  const r1 = await A.pull(); eq(r1.status, "merged", "재조회 상태(거짓 충돌 없어야 함)");
  const r2 = await A.push(); eq([r2.upserted, r2.deleted, r2.profileSaved], [0, 0, false], "불필요한 업로드");
  eq(db.calls.upsertTx, before.upsertTx, "거래 upsert 호출 수");
});

await t("거래 1건만 고치면 1건만 전송", async () => {
  const db = new FakeDB(); const A = new Device(db, "u1"); A.add(...Array.from({ length: 50 }, (_, i) => tx("t" + i, i + 1)));
  await A.pull(); await A.push(); A.edit("t7", { amount: 999 });
  const r = await A.push(); eq([r.upserted, r.deleted, r.profileSaved], [1, 0, false], "전송량");
  eq(db.tx.get("u1|t7").data.amount, 999, "서버 반영");
});

console.log("두 기기 동시 사용");
await t("두 기기가 동시에 추가해도 둘 다 살아남음 (예전 방식에서는 한쪽 유실)", async () => {
  const db = new FakeDB(); const A = new Device(db, "u1"), B = new Device(db, "u1");
  A.add(tx("x", 1)); await A.pull(); await A.push(); await B.pull();
  A.add(tx("a1", 2)); B.add(tx("b1", 3)); await A.push(); await B.push();
  eq(serverIds(db), ["a1", "b1", "x"], "서버");
  await A.pull(); await B.pull(); eq(A.ids(), ["a1", "b1", "x"], "A"); eq(B.ids(), ["a1", "b1", "x"], "B");
});

await t("한 기기에서 삭제하면 다른 기기에서도 삭제", async () => {
  const db = new FakeDB(); const A = new Device(db, "u1"), B = new Device(db, "u1");
  A.add(tx("x", 1), tx("y", 2)); await A.pull(); await A.push(); await B.pull();
  A.remove("x"); await A.push(); eq(serverIds(db), ["y"], "서버");
  await B.pull(); eq(B.ids(), ["y"], "B");
  const r = await B.push(); eq([r.upserted, r.deleted], [0, 0], "B가 x를 되살리면 안 됨");
});

await t("다른 기기에서 고친 내용이 반영됨", async () => {
  const db = new FakeDB(); const A = new Device(db, "u1"), B = new Device(db, "u1");
  A.add(tx("x", 1)); await A.pull(); await A.push(); await B.pull();
  B.edit("x", { amount: 500 }); await B.push(); await A.pull();
  eq(A.data.transactions[0].amount, 500, "A");
});

await t("양쪽에서 같은 거래를 고치면 지금 동기화하는 기기의 수정이 우선", async () => {
  const db = new FakeDB(); const A = new Device(db, "u1"), B = new Device(db, "u1");
  A.add(tx("x", 1)); await A.pull(); await A.push(); await B.pull();
  B.edit("x", { amount: 200 }); await B.push(); A.edit("x", { amount: 300 });
  await A.pull(); eq(A.data.transactions[0].amount, 300, "A 로컬 수정 유지"); await A.push();
  eq(db.tx.get("u1|x").data.amount, 300, "서버");
});

await t("내가 지운 거래를 다른 기기에서 고쳤으면 지우지 않고 살림 (수정 우선)", async () => {
  const db = new FakeDB(); const A = new Device(db, "u1"), B = new Device(db, "u1");
  A.add(tx("x", 1)); await A.pull(); await A.push(); await B.pull();
  B.edit("x", { amount: 777 }); await B.push(); A.remove("x");
  await A.pull(); eq(A.ids(), ["x"], "A"); eq(A.data.transactions[0].amount, 777, "B 수정 반영");
});

console.log("안전장치");
await t("다른 계정으로 쓰던 기기: 자동으로 섞지 않고 선택을 물어봄", async () => {
  const db = new FakeDB(); const owner = new Device(db, "u2"); owner.add(tx("s1", 1)); await owner.pull(); await owner.push();
  const D = new Device(db, "u2"); D.add(tx("other-user-tx", 5));   // 이 기기엔 다른 사람 거래가 있음
  const r = await D.pull(); eq(r.status, "choose", "status"); eq(r.localOnlyCount, 1, "건수");
  eq(r.options.server.transactions.map((t) => t.id), ["s1"], "서버만"); eq(r.options.merged.transactions.map((t) => t.id).sort(), ["other-user-tx", "s1"], "합치기");
  eq(serverIds(db, "u2"), ["s1"], "선택 전에는 서버를 건드리지 않음");
  eq((await D.push()).needsPull, true, "선택 전 자동저장 차단");
});

await t("'서버만 사용' 선택 시 이 기기 거래는 업로드되지 않음", async () => {
  const db = new FakeDB(); const owner = new Device(db, "u2"); owner.add(tx("s1", 1)); await owner.pull(); await owner.push();
  const D = new Device(db, "u2"); D.add(tx("other", 5)); await D.pull("server"); await D.push();
  eq(serverIds(db, "u2"), ["s1"], "서버");
});

await t("'합치기' 선택 시 이 기기 거래도 업로드", async () => {
  const db = new FakeDB(); const owner = new Device(db, "u2"); owner.add(tx("s1", 1)); await owner.pull(); await owner.push();
  const D = new Device(db, "u2"); D.add(tx("mine", 5)); await D.pull("merged"); await D.push();
  eq(serverIds(db, "u2"), ["mine", "s1"], "서버");
});

await t("처음 로그인: 서버 설정이 오래됐으면 '이 기기 그대로'를 고를 수 있고, 고르면 이 기기 설정·거래가 올라감", async () => {
  const db = new FakeDB(); const old = new Device(db, "u3"); old.data = baseData([], { theme: "dark", notify: { hour: 21 } }); old.add(tx("s1", 1)); await old.pull(); await old.push();
  const D = new Device(db, "u3"); D.data = { ...baseData([], { theme: "light", notify: { hour: 8 } }), accounts: [{ name: "통장" }, { name: "현대카드", type: "카드", payDay: 14 }] };
  D.add(tx("s1", 1), tx("mine", 7));
  const r = await D.pull(); eq(r.status, "choose", "status"); eq(r.profileDiffers, true, "설정 다름 표시");
  eq(r.options.server.settings.notify.hour, 21, "서버 쪽은 서버 설정"); eq(r.options.local.settings.notify.hour, 8, "이 기기 쪽은 이 기기 설정");
  eq(r.options.local.transactions.map((t) => t.id).sort(), ["mine", "s1"], "이 기기 쪽 거래 합집합");
  r.commit(); D.data = r.options.local; await D.push();
  eq(db.profiles.get("u3").data.settings.notify.hour, 8, "서버에 이 기기 설정 저장"); eq(serverIds(db, "u3"), ["mine", "s1"], "서버 거래");
});

await t("처음 로그인: 거래가 하나도 없는 새 기기는 묻지 않고 서버 데이터를 받음", async () => {
  const db = new FakeDB(); const owner = new Device(db, "u4"); owner.add(tx("s1", 1)); await owner.pull(); await owner.push();
  const D = new Device(db, "u4"); D.data = baseData([], { theme: "light" });
  const r = await D.pull(); eq(r.status, "merged", "status"); eq(D.ids(), ["s1"], "서버 거래");
});

await t("처음 로그인: 서버와 이 기기가 완전히 같으면 묻지 않음", async () => {
  const db = new FakeDB(); const A = new Device(db, "u5"); A.add(tx("s1", 1)); await A.pull(); await A.push();
  const D = new Device(db, "u5"); D.data = JSON.parse(JSON.stringify(A.data));
  const r = await D.pull(); eq(r.status, "merged", "status");
});

await t("자동 저장은 대량 삭제를 보류하고, '저장' 버튼으로만 확정", async () => {
  const db = new FakeDB(); const A = new Device(db, "u1"); A.add(...Array.from({ length: 30 }, (_, i) => tx("t" + i, i + 1)));
  await A.pull(); await A.push(); A.data = { ...A.data, transactions: [] };
  const auto = await A.push(false); eq([auto.deleted, auto.heldDeletes], [0, 30], "자동"); eq(serverIds(db).length, 30, "서버 유지");
  const man = await A.push(true); eq(man.deleted, 30, "수동"); eq(serverIds(db).length, 0, "서버 삭제");
});

await t("소량 삭제는 자동 저장에서 바로 반영", async () => {
  const db = new FakeDB(); const A = new Device(db, "u1"); A.add(...Array.from({ length: 30 }, (_, i) => tx("t" + i, i + 1)));
  await A.pull(); await A.push(); A.remove("t1", "t2"); const r = await A.push(false);
  eq([r.deleted, r.heldDeletes], [2, 0], "삭제"); eq(serverIds(db).length, 28, "서버");
});

await t("내가 저장한 직후 이 기기에서 설정을 또 고치고 동기화해도 거짓 충돌이 나지 않음", async () => {
  // 서버는 시각을 "+00:00"으로, 앱은 "Z"로 기록 → 문자열로만 비교하면 '서버도 바뀜'으로 오판
  const db = new FakeDB(); const A = new Device(db, "u1");
  await A.pull(); A.data = { ...A.data, settings: { theme: "light" } }; await A.push();
  A.data = { ...A.data, settings: { theme: "blue" } };          // 자동 저장 전에
  const r = await A.pull();                                       // '불러오기'를 누름
  eq(r.status, "merged", "status"); eq(A.data.settings.theme, "blue", "이 기기 수정 유지");
});

console.log("규모·이전");
await t("거래 2,500건: 나눠서 전부 저장하고 전부 불러옴 (1,000건 제한 넘김)", async () => {
  const db = new FakeDB(); const A = new Device(db, "u1"); A.add(...Array.from({ length: 2500 }, (_, i) => tx("t" + String(i).padStart(5, "0"), i + 1)));
  await A.pull(); const r = await A.push(); eq(r.upserted, 2500, "업로드"); eq(db.calls.upsertTx, 5, "500건씩 5번");
  const B = new Device(db, "u1"); await B.pull(); eq(B.data.transactions.length, 2500, "B 조회");
});

await t("예전 방식(JSON 안에 거래) 계정: 거래를 테이블로 옮기고 설정에서 거래 사본 제거", async () => {
  const db = new FakeDB();
  db.profiles.set("u3", { data: { version: 10, settings: { theme: "light" }, transactions: [tx("old1", 1), tx("old2", 2)] }, updated_at: pgTime("2026-11-01T00:00:00Z") });
  const A = new Device(db, "u3"); const r = await A.pull(); eq(r.status, "merged", "status"); ok(r.legacyMigration, "이전 표시");
  eq(A.ids(), ["old1", "old2"], "불러온 거래"); eq(A.data.settings.theme, "light", "설정");
  await A.push(); eq(serverIds(db, "u3"), ["old1", "old2"], "테이블로 이전");
  ok(!("transactions" in db.profiles.get("u3").data), "설정 JSON에 거래 사본이 남음");
  const B = new Device(db, "u3"); await B.pull(); eq(B.ids(), ["old1", "old2"], "다른 기기");
});

await t("설정을 양쪽에서 다르게 고치면 설정만 선택을 물어보고, 거래는 자동 병합", async () => {
  const db = new FakeDB(); const A = new Device(db, "u1"), B = new Device(db, "u1");
  A.add(tx("x", 1)); await A.pull(); await A.push(); await B.pull();
  B.data = { ...B.data, settings: { theme: "light" } }; B.add(tx("b1", 2)); await B.push();
  A.data = { ...A.data, settings: { theme: "blue" } }; A.add(tx("a1", 3));
  const r = await A.pull(); eq(r.status, "profile_conflict", "status");
  eq(r.options.local.settings.theme, "blue", "이 기기 설정"); eq(r.options.server.settings.theme, "light", "서버 설정");
  eq(r.options.local.transactions.map((t) => t.id).sort(), ["a1", "b1", "x"], "거래는 병합됨");
});

await t("한쪽에서만 설정을 고치면 묻지 않고 반영", async () => {
  const db = new FakeDB(); const A = new Device(db, "u1"), B = new Device(db, "u1");
  await A.pull(); await A.push(); await B.pull();
  B.data = { ...B.data, settings: { theme: "light" } }; await B.push();
  const r = await A.pull(); eq(r.status, "merged", "status"); eq(A.data.settings.theme, "light", "A");
});

await t("키 순서만 다른 같은 거래는 같은 것으로 판단", async () => {
  eq(fingerprint({ a: 1, b: { c: 2, d: 3 } }), fingerprint({ b: { d: 3, c: 2 }, a: 1 }), "지문");
  const { stats } = mergeTransactions([{ id: "x", b: 1, a: 2 }], [{ id: "x", a: 2, b: 1 }], { x: fingerprint({ id: "x", a: 2, b: 1 }) });
  eq(stats.fromServer, 0, "변경 없음");
});

if (failed) { console.log(`\n❌ ${failed}건 실패`); process.exit(1); }
console.log("\n✅ 클라우드 동기화 시나리오 테스트 통과");
