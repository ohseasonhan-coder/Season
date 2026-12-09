// 테스트용 가짜 Supabase 클라이언트 (서버 함수 handler.js 테스트에 사용)
// 지원: from(t).select/eq/gte/lt/in/order/range/maybeSingle, insert/upsert(onConflict, ignoreDuplicates),
//       update(...).eq, delete().eq/lt, rpc(name, args), auth.getUser(token)

export class FakeSupabase {
  constructor({ tables = {}, keys = {}, rpc = {}, users = {} } = {}) {
    this.tables = tables;            // { name: [row, ...] }
    this.keys = { asset_app_profiles: ["user_id"], app_transactions: ["user_id", "id"], push_subscriptions: ["endpoint"],
      notification_log: ["user_id", "key"], sms_ingest_tokens: ["user_id"], ...keys };
    this.rpcs = rpc;                 // { name: (args) => data }
    this.users = users;              // { token: userId }
    this.auth = { getUser: async (t) => (this.users[t] ? { data: { user: { id: this.users[t] } }, error: null } : { data: null, error: { message: "invalid" } }) };
  }
  t(name) { return (this.tables[name] ||= []); }
  from(name) { return new Query(this, name); }
  async rpc(name, args) { if (!this.rpcs[name]) return { data: null, error: { message: "no rpc " + name } }; return { data: await this.rpcs[name](args), error: null }; }
}

class Query {
  constructor(db, table) { Object.assign(this, { db, table, op: "select", filters: [], rng: null, single: false }); }
  select() { if (this.op === "select") this.op = "select"; else this.returning = true; return this; }
  eq(c, v) { this.filters.push((r) => String(r[c]) === String(v)); return this; }
  gte(c, v) { this.filters.push((r) => r[c] >= v); return this; }
  lt(c, v) { this.filters.push((r) => r[c] < v); return this; }
  in(c, vs) { const s = new Set(vs.map(String)); this.filters.push((r) => s.has(String(r[c]))); return this; }
  order(c) { this.orderBy = c; return this; }
  range(a, b) { this.rng = [a, b]; return this; }
  maybeSingle() { this.single = true; return this; }
  insert(rows) { this.op = "insert"; this.rows = [].concat(rows); return this; }
  upsert(rows, opt = {}) { this.op = "upsert"; this.rows = [].concat(rows); this.ignoreDup = !!opt.ignoreDuplicates; return this; }
  update(patch) { this.op = "update"; this.patch = patch; return this; }
  delete() { this.op = "delete"; return this; }
  then(res, rej) { try { res(this.run()); } catch (e) { rej(e); } }
  match(r) { return this.filters.every((f) => f(r)); }
  key(r) { return this.db.keys[this.table].map((k) => r[k]).join("|"); }
  run() {
    const rows = this.db.t(this.table);
    const clone = (x) => JSON.parse(JSON.stringify(x));
    if (this.op === "select") {
      let out = rows.filter((r) => this.match(r)).map(clone);
      if (this.orderBy) out.sort((a, b) => String(a[this.orderBy]).localeCompare(String(b[this.orderBy])));
      if (this.rng) out = out.slice(this.rng[0], this.rng[1] + 1);
      if (this.single) return { data: out[0] || null, error: null };
      return { data: out, error: null };
    }
    if (this.op === "insert" || this.op === "upsert") {
      for (const r of this.rows) {
        const i = rows.findIndex((x) => this.key(x) === this.key(r));
        if (i >= 0) { if (this.op === "insert") return { error: { message: "duplicate key" } }; if (!this.ignoreDup) rows[i] = { ...rows[i], ...clone(r) }; }
        else rows.push({ sent_at: new Date().toISOString(), ...clone(r) });
      }
      return { data: null, error: null };
    }
    if (this.op === "update") {
      const hit = rows.filter((r) => this.match(r));
      for (const r of hit) Object.assign(r, clone(this.patch));
      return { data: this.returning ? hit.map(clone) : null, error: null, count: hit.length };
    }
    if (this.op === "delete") {
      const keep = rows.filter((r) => !this.match(r));
      this.db.tables[this.table] = keep;
      return { data: null, error: null };
    }
  }
}
