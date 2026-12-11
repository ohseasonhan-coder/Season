// 매 정시(pg_cron '0 * * * *') 실행되는 서버 작업 — 사용자가 고른 알림 시각(기본 21시, 한국 시간)이 된 사람만 처리
//   1) 고정거래 자동 생성 (앱을 안 열어도 생성)
//   2) 알림 판단 → 사용자별 하루 1개 휴대폰 알림 발송
//   3) 오전 9시: 운영자(admin_user_ids)에게 최근 24시간 앱 오류·예약 작업 실패·백업 누락이 있을 때만 알림
// 호출 방식
//   - 예약 실행(pg_cron): 헤더 x-cron-secret, body {mode:"run"} / {mode:"dry"}(발송·저장 없이 점검) / {mode:"init"}(VAPID 키 준비)
//     점검용 옵션: hour(그 시각 사용자로 계산), all:true(시각과 상관없이 모든 사용자)
//   - 앱의 '테스트 알림' 버튼: 사용자 로그인 토큰, body {mode:"test"}

import { buildAlerts, composeNotification, notifyHour } from "./lib/notifyRules.js";
import { applyFixedAutoGeneration } from "./lib/fixedAuto.js";
import { generateVapidKeys, sendWebPush } from "./lib/webpush.js";

const VAPID_SUBJECT = "mailto:season-cfo@users.noreply.github.com";
const PAGE = 1000;
const LOG_KEEP_DAYS = 120;
export const OPS_HOUR = 9;

// 운영 점검 결과 → 알림 문구 (문제가 없으면 null)
export function composeOpsNotification(r) {
  if (!r) return null;
  const parts = [];
  if (r.errors > 0) {
    const top = (r.top || [])[0];
    parts.push(`앱 오류 ${r.errors}건${top ? ` (가장 많음: ${String(top.message).slice(0, 40)} ×${top.count})` : ""}`);
  }
  if (r.cronFailures > 0) parts.push(`예약 작업 실패 ${r.cronFailures}건`);
  if (r.expectBackup && !(r.backupsToday > 0)) parts.push("오늘 새벽 자동 백업이 만들어지지 않았어요");
  if (!parts.length) return null;
  return { title: "⚙️ Season 운영 점검", body: parts.join(" · "), url: "/", tag: "season-ops" };
}

// 앱(브라우저)에서 '테스트 알림'을 부를 수 있도록 CORS 허용 — 예약 실행은 비밀값으로 따로 보호
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...CORS } });

export function createHandler({ supabase, nowKst, fetchImpl = fetch }) {
  async function secret(name) {
    const { data, error } = await supabase.rpc("get_app_secret", { p_name: name });
    if (error) throw new Error("비밀값 조회 실패: " + error.message);
    return data || null;
  }

  async function ensureVapid() {
    const existing = await secret("vapid");
    if (existing) return JSON.parse(existing);
    const keys = await generateVapidKeys();
    const { data, error } = await supabase.rpc("set_app_secret_if_absent", { p_name: "vapid", p_value: JSON.stringify(keys) });
    if (error) throw new Error("VAPID 키 저장 실패: " + error.message);
    return JSON.parse(data);   // 동시에 두 번 생성돼도 먼저 저장된 키를 사용
  }

  async function allRows(build) {
    const out = [];
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await build().range(from, from + PAGE - 1);
      if (error) throw new Error(error.message);
      out.push(...(data || []));
      if (!data || data.length < PAGE) return out;
    }
  }

  async function sendToSubscriptions(subs, message, vapid) {
    const r = { sent: 0, failed: 0, removed: 0 };
    for (const s of subs) {
      try {
        const res = await sendWebPush(s, message, { ...vapid, subject: VAPID_SUBJECT }, { fetchImpl });
        if (res.ok) {
          r.sent++;
          await supabase.from("push_subscriptions").update({ last_sent_at: new Date().toISOString(), fail_count: 0 }).eq("endpoint", s.endpoint);
        } else if (res.gone || (s.fail_count || 0) >= 9) {
          r.removed++;
          await supabase.from("push_subscriptions").delete().eq("endpoint", s.endpoint);
        } else {
          r.failed++;
          await supabase.from("push_subscriptions").update({ fail_count: (s.fail_count || 0) + 1 }).eq("endpoint", s.endpoint);
        }
      } catch (e) {
        r.failed++;
        console.warn("push 실패:", e?.message || e);
      }
    }
    return r;
  }

  async function opsCheck({ dry, curHour, now, profileCount }) {
    if (curHour !== OPS_HOUR) return null;
    const { data: rep, error } = await supabase.rpc("ops_daily_report");
    if (error || !rep) return { error: "ops_daily_report 실패" };
    const report = { ...rep, expectBackup: profileCount > 0 };
    const message = composeOpsNotification(report);
    const out = { errors: report.errors || 0, cronFailures: report.cronFailures || 0, backupsToday: report.backupsToday || 0, notified: 0 };
    if (!message || dry) return out;
    const admins = (report.adminIds || []).filter(Boolean);
    if (!admins.length) return out;
    const key = `ops:${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    const vapid = await ensureVapid();
    for (const uid of admins) {
      const { data: done } = await supabase.from("notification_log").select("key").eq("user_id", uid).eq("key", key);
      if (done?.length) continue;
      const { data: subs } = await supabase.from("push_subscriptions").select("endpoint,user_id,p256dh,auth,fail_count").eq("user_id", uid);
      if (!subs?.length) continue;
      const r = await sendToSubscriptions(subs, message, vapid);
      if (r.sent > 0) {
        out.notified++;
        await supabase.from("notification_log").upsert([{ user_id: uid, key }], { onConflict: "user_id,key", ignoreDuplicates: true });
      }
    }
    return out;
  }

  async function run(opts) {
    const now = nowKst();
    const curHour = Number.isInteger(opts.hour) ? opts.hour : now.getHours();
    const summary = await runUsers({ ...opts, now, curHour });
    try {
      const ops = await opsCheck({ dry: opts.dry, curHour, now, profileCount: summary.users });
      if (ops) summary.ops = ops;
    } catch (e) {
      summary.ops = { error: String(e?.message || e) };
    }
    return summary;
  }

  async function runUsers({ dry, all, now, curHour }) {
    const allProfiles = await allRows(() => supabase.from("asset_app_profiles").select("user_id,data,updated_at").order("user_id"));
    const profiles = all ? allProfiles : allProfiles.filter((p) => notifyHour(p.data?.settings) === curHour);
    if (!profiles.length) return { hour: curHour, users: allProfiles.length, due: 0, fixedAdded: 0, fixedSkippedLegacy: 0, notified: 0, alerts: 0, sent: 0, failed: 0, removed: 0, errors: 0 };
    const vapid = dry ? null : await ensureVapid();
    const subsAll = await allRows(() => supabase.from("push_subscriptions").select("endpoint,user_id,p256dh,auth,fail_count").order("endpoint"));
    const subsBy = new Map();
    for (const s of subsAll) subsBy.set(s.user_id, [...(subsBy.get(s.user_id) || []), s]);
    const summary = { hour: curHour, users: allProfiles.length, due: profiles.length, fixedAdded: 0, fixedSkippedLegacy: 0, notified: 0, alerts: 0, sent: 0, failed: 0, removed: 0, errors: 0 };
    const cutoff = new Date(Date.now() - LOG_KEEP_DAYS * 864e5).toISOString();

    for (const p of profiles) {
      try {
        const profileData = p.data || {};
        const legacy = Array.isArray(profileData.transactions) && profileData.transactions.length > 0;
        let txs = legacy ? profileData.transactions : (await allRows(() => supabase.from("app_transactions").select("id,data").eq("user_id", p.user_id).order("id"))).map((r) => ({ ...(r.data || {}), id: r.id }));

        // 1) 고정거래 (예전 저장 방식 계정은 앱에서 이전이 끝날 때까지 건드리지 않음)
        let newFixed = [];
        if (legacy) summary.fixedSkippedLegacy++;
        else {
          const { data: next, added } = applyFixedAutoGeneration({ ...profileData, transactions: txs }, now);
          if (added.length) {
            summary.fixedAdded += added.length;
            newFixed = added;
            if (!dry) {
              const stamp = new Date().toISOString();
              const rows = added.map((t) => ({ user_id: p.user_id, id: t.id, date: t.date, data: t, updated_at: stamp }));
              const { error } = await supabase.from("app_transactions").upsert(rows, { onConflict: "user_id,id", ignoreDuplicates: true });
              if (error) throw new Error("고정거래 저장 실패: " + error.message);
              // 규칙의 '마지막 생성 월' 기록 — 그 사이 앱에서 설정을 저장했다면 건너뜀(앱이 다음에 열릴 때 기록)
              const { transactions: _omit, ...profileOnly } = next;
              await supabase.from("asset_app_profiles").update({ data: profileOnly, updated_at: stamp })
                .eq("user_id", p.user_id).eq("updated_at", p.updated_at);
            }
            txs = next.transactions;
          }
        }

        // 2) 알림
        const subs = subsBy.get(p.user_id) || [];
        if (!subs.length) continue;
        const { data: logRows, error: logErr } = await supabase.from("notification_log").select("key").eq("user_id", p.user_id).gte("sent_at", cutoff);
        if (logErr) throw new Error(logErr.message);
        const alerts = buildAlerts({ ...profileData, transactions: txs }, now, new Set((logRows || []).map((r) => r.key)), { newFixed });
        summary.alerts += alerts.length;
        const message = composeNotification(alerts);
        if (!message || dry) continue;
        const r = await sendToSubscriptions(subs, message, vapid);
        summary.sent += r.sent; summary.failed += r.failed; summary.removed += r.removed;
        if (r.sent > 0) {
          summary.notified++;
          await supabase.from("notification_log").upsert(alerts.map((a) => ({ user_id: p.user_id, key: a.key })), { onConflict: "user_id,key", ignoreDuplicates: true });
        }
      } catch (e) {
        summary.errors++;
        console.warn("사용자 처리 실패:", e?.message || e);
      }
    }
    if (!dry && curHour === 21) await supabase.from("notification_log").delete().lt("sent_at", cutoff);   // 오래된 기록 정리는 하루 한 번
    return summary;
  }

  return async function handler(req) {
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
    if (req.method !== "POST") return json({ ok: false, error: "POST만 허용" }, 405);
    let body = {};
    try { body = await req.json(); } catch { /* 빈 본문 허용 */ }
    const mode = body.mode || "run";

    // 앱의 '테스트 알림' 버튼
    if (mode === "test") {
      const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
      const { data: u, error } = token ? await supabase.auth.getUser(token) : { data: null, error: true };
      if (error || !u?.user?.id) return json({ ok: false, error: "로그인이 필요합니다" }, 401);
      const { data: subs } = await supabase.from("push_subscriptions").select("endpoint,user_id,p256dh,auth,fail_count").eq("user_id", u.user.id);
      if (!subs?.length) return json({ ok: false, error: "이 계정에 알림이 켜진 기기가 없습니다" }, 404);
      const r = await sendToSubscriptions(subs, { title: "Season 테스트 알림", body: "휴대폰 알림이 정상적으로 설정되었습니다. 정한 시간에 필요한 알림만 보내드려요.", url: "/", tag: "season-test" }, await ensureVapid());
      return json({ ok: r.sent > 0, ...r }, r.sent > 0 ? 200 : 502);
    }

    // 예약 실행
    const given = req.headers.get("x-cron-secret") || "";
    const expected = await secret("cron_secret");
    if (!expected || given.length !== expected.length || given !== expected) return json({ ok: false, error: "unauthorized" }, 401);
    if (mode === "init") { const v = await ensureVapid(); return json({ ok: true, publicKey: v.publicKey }); }
    if (mode === "run" || mode === "dry") {
      const hour = Number.isInteger(body.hour) && body.hour >= 0 && body.hour <= 23 ? body.hour : undefined;
      return json({ ok: true, mode, ...(await run({ dry: mode === "dry", hour, all: body.all === true })) });
    }
    return json({ ok: false, error: "unknown mode" }, 400);
  };
}
