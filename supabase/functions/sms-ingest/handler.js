// 아이폰 단축어 → 결제 문자 → 거래 자동 입력
// POST { "token": "sst_...", "text": "<문자 내용>" }  (토큰은 헤더 x-season-token 으로 보내도 됨)
// 응답 { ok, added, message } — 단축어가 message를 알림으로 보여줌
// POST { "token": "sst_...", "action": "summary" } → 이번 달 지출·예산 요약 (Siri가 읽어줌)
// POST { "token": "sst_...", "action": "add", "text": "점심 9천원 현대카드" } → 말로 기록 (Siri 받아쓰기)

import { parseSmsMessages, setSmsClock } from "./lib/smsParser.js";
import { buildMonthSummary } from "./lib/monthSummary.js";
import { isCancelTx, settleIncoming, CANCEL_WINDOW_DAYS } from "./lib/cancelMatch.js";
import { parseVoiceEntry } from "./lib/voiceEntry.js";

const DAILY_LIMIT = 300;
const MAX_TEXT = 2000;

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json; charset=utf-8" } });
const won = (v) => Math.round(Number(v) || 0).toLocaleString("ko-KR") + "원";

async function sha256hex(s) {
  const buf = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function createHandler({ supabase, nowKst }) {
  setSmsClock(nowKst);

  return async function handler(req) {
    if (req.method !== "POST") return json({ ok: false, message: "POST로 보내주세요" }, 405);
    let body = {};
    const raw = await req.text();
    try { body = JSON.parse(raw); } catch { body = { text: raw }; }
    const token = String(body.token || req.headers.get("x-season-token") || "").trim();
    const text = String(body.text ?? body.message ?? "").slice(0, MAX_TEXT);

    if (!/^sst_[0-9a-f]{48}$/.test(token)) return json({ ok: false, message: "연동 토큰이 올바르지 않습니다. 앱 설정에서 다시 발급하세요." }, 401);
    const action = String(body.action || "ingest");
    if (!["ingest", "summary", "add"].includes(action)) return json({ ok: false, message: "알 수 없는 요청입니다" }, 400);
    if (action !== "summary" && !text.trim()) return json({ ok: false, message: action === "add" ? "말한 내용이 비어 있어요" : "문자 내용이 비어 있습니다" }, 400);

    const { data: tok, error: tokErr } = await supabase.from("sms_ingest_tokens").select("user_id,day,day_count,total_count").eq("token_hash", await sha256hex(token)).maybeSingle();
    if (tokErr) return json({ ok: false, message: "서버 오류" }, 500);
    if (!tok) return json({ ok: false, message: "연동 토큰이 만료되었거나 재발급되었습니다. 앱 설정에서 새 토큰을 넣어주세요." }, 401);

    const today = ((d) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10))(nowKst());
    const dayCount = tok.day === today ? tok.day_count : 0;
    if (dayCount >= DAILY_LIMIT) return json({ ok: false, message: `하루 처리 한도(${DAILY_LIMIT}건)를 넘었습니다` }, 429);
    await supabase.from("sms_ingest_tokens").update({ day: today, day_count: dayCount + 1, total_count: (tok.total_count || 0) + 1, last_used_at: new Date().toISOString() }).eq("user_id", tok.user_id);

    const { data: prof, error: profErr } = await supabase.from("asset_app_profiles").select("data").eq("user_id", tok.user_id).maybeSingle();
    if (profErr) return json({ ok: false, message: "서버 오류" }, 500);
    if (!prof?.data) return json({ ok: false, message: "앱에서 로그인해 한 번 동기화한 뒤 사용하세요" }, 409);
    if (action === "summary") {
      // 이번 달 거래만 읽어서 요약 (예전 저장 방식 계정은 프로필 안의 거래 사용)
      let txs = Array.isArray(prof.data.transactions) && prof.data.transactions.length ? prof.data.transactions : null;
      if (!txs) {
        const [y, m] = today.slice(0, 7).split("-").map(Number);
        const start = `${y}-${String(m).padStart(2, "0")}-01`;
        const next = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`;
        txs = [];
        for (let from = 0; ; from += 1000) {
          const { data: rows, error } = await supabase.from("app_transactions").select("id,data").eq("user_id", tok.user_id).gte("date", start).lt("date", next).order("id").range(from, from + 999);
          if (error) return json({ ok: false, message: "서버 오류" }, 500);
          txs.push(...(rows || []).map((r) => ({ ...(r.data || {}), id: r.id })));
          if (!rows || rows.length < 1000) break;
        }
      }
      return json({ ok: true, ...buildMonthSummary({ ...prof.data, transactions: txs }, nowKst()) });
    }
    if (Array.isArray(prof.data.transactions) && prof.data.transactions.length > 0) {
      return json({ ok: false, message: "앱을 한 번 열어 새 저장 방식으로 동기화한 뒤 사용하세요" }, 409);
    }

    if (action === "add") {
      // 말로 기록: 해석 실패는 단축어가 그대로 보여주도록 200 + ok:false
      const r = parseVoiceEntry(text, { accounts: Array.isArray(prof.data.accounts) ? prof.data.accounts : [], learning: prof.data.settings?.smsLearning, now: nowKst() });
      if (r.error) return json({ ok: false, added: 0, message: `🎙 ${r.error}` });
      const id = `voice-${Date.now().toString(36)}-${(await sha256hex(text + Math.random())).slice(0, 6)}`;
      const data = { ...r.tx, id, source: "siri" };
      const { error } = await supabase.from("app_transactions").insert({ user_id: tok.user_id, id, date: data.date, data, updated_at: new Date().toISOString() });
      if (error) return json({ ok: false, message: "거래 저장 실패" }, 500);
      const acct = data.type === "수입" ? data.inAccount : data.outAccount;
      return json({ ok: true, added: 1, message: `🎙 ${data.content} ${won(data.amount)} · ${data.cat2 && data.cat2 !== "기타" ? data.cat2 : data.cat1} · ${acct}${data.date !== today ? ` · ${Number(data.date.slice(5, 7))}/${Number(data.date.slice(8))}` : ""}${data.needsReview ? " (앱에서 확인 필요)" : ""}`, transaction: { content: data.content, amount: data.amount, type: data.type, date: data.date } });
    }

    // 앱과 같은 방식으로 계좌 목록 전달 (카드는 출금 계좌로만)
    const active = (Array.isArray(prof.data.accounts) ? prof.data.accounts : []).filter((a) => a && a.active && a.name);
    const namesIn = active.filter((a) => a.type !== "카드").map((a) => a.name);
    const namesOut = active.map((a) => a.name);
    // 사용자가 앱에서 고친 분류·계좌 기억을 새 문자에도 적용
    const parsed = parseSmsMessages(text, namesIn, namesOut, { learning: prof.data.settings?.smsLearning });
    if (!parsed.length) return json({ ok: true, added: 0, message: "결제·입금 문자가 아니라서 건너뛰었어요 (광고·인증번호 등)" });

    // 같은 문자가 두 번 와도 1건만: 문자 내용으로 id 고정
    const textHash = await sha256hex(text);
    const stamp = new Date().toISOString();
    const rows = parsed.map((t, i) => {
      const id = `sms-${textHash.slice(0, 20)}-${i}`;
      const data = { ...t, id, smsRaw: String(t.smsRaw || "").slice(0, 300), source: "iphone-shortcut" };
      return { user_id: tok.user_id, id, date: /^\d{4}-\d{2}-\d{2}$/.test(t.date) ? t.date : null, data, updated_at: stamp };
    });
    const { data: existing } = await supabase.from("app_transactions").select("id").eq("user_id", tok.user_id).in("id", rows.map((r) => r.id));
    const have = new Set((existing || []).map((r) => r.id));
    // 이미 원래 결제와 상계 처리한 취소 문자는 다시 처리하지 않음 (처리 기록은 notification_log에 'sms-cancel:<id>' 키로 120일 보관)
    const { data: doneLog } = await supabase.from("notification_log").select("key").eq("user_id", tok.user_id).in("key", rows.map((r) => `sms-cancel:${r.id}`));
    for (const l of doneLog || []) have.add(String(l.key).slice("sms-cancel:".length));
    const freshRows = rows.filter((r) => !have.has(r.id));
    if (!freshRows.length) return json({ ok: true, added: 0, message: "이미 추가된 문자입니다" });

    // 승인취소: 최근 60일 안의 원래 결제를 찾아 함께 지움
    let settle = { add: freshRows.map((r) => r.data), removeIds: [], offsets: [] };
    const cancelDates = freshRows.filter((r) => isCancelTx(r.data) && r.date).map((r) => r.date).sort();
    if (cancelDates.length) {
      const [y, m, d] = cancelDates[0].split("-").map(Number);
      const from = new Date(Date.UTC(y, m - 1, d - CANCEL_WINDOW_DAYS)).toISOString().slice(0, 10);
      const { data: recent, error: recErr } = await supabase.from("app_transactions").select("id,data").eq("user_id", tok.user_id).gte("date", from).range(0, 4999);
      if (recErr) return json({ ok: false, message: "서버 오류" }, 500);
      settle = settleIncoming((recent || []).map((r) => ({ ...(r.data || {}), id: r.id })), freshRows.map((r) => r.data));
    }
    if (settle.removeIds.length) {
      const { error } = await supabase.from("app_transactions").delete().eq("user_id", tok.user_id).in("id", settle.removeIds);
      if (error) return json({ ok: false, message: "취소 처리 실패" }, 500);
    }
    if (settle.offsets.length) {
      await supabase.from("notification_log").upsert(settle.offsets.map((o) => ({ user_id: tok.user_id, key: `sms-cancel:${o.cancel.id}` })), { onConflict: "user_id,key", ignoreDuplicates: true });
    }
    const addIds = new Set(settle.add.map((t) => t.id));
    const fresh = freshRows.filter((r) => addIds.has(r.id)).map((r) => ({ ...r, data: settle.add.find((t) => t.id === r.id) }));
    if (fresh.length) {
      const { error } = await supabase.from("app_transactions").upsert(fresh, { onConflict: "user_id,id", ignoreDuplicates: true });
      if (error) return json({ ok: false, message: "거래 저장 실패" }, 500);
    }
    const offsetLines = settle.offsets.map((o) => `↩️ ${String(o.original.content || "").slice(0, 20)} ${won(o.original.amount)} 결제 취소 → 원래 거래와 함께 지웠어요`);
    // 단축어 알림에 보일 문구: "💳 스타벅스강남점 45,000원 · 커피/간식 · 신한카드"
    const line = (d) => `${d.type === "수입" ? "💰" : "💳"} ${d.content || d.cat1} ${won(d.amount)} · ${d.cat2 && d.cat2 !== "기타" ? d.cat2 : d.cat1} · ${d.type === "수입" ? d.inAccount : d.outAccount}${d.needsReview ? " (앱에서 확인 필요)" : ""}`;
    return json({ ok: true, added: fresh.length, canceled: settle.offsets.length, message: [...offsetLines, ...fresh.map((r) => line(r.data))].join("\n"), transactions: fresh.map((r) => ({ content: r.data.content, amount: r.data.amount, type: r.data.type, category: `${r.data.cat1}/${r.data.cat2}` })) });
  };
}
