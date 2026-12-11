// 설정 탭 — 앱을 닫아도 도는 자동화
//  1) 휴대폰 알림: 매일 정한 시각(기본 21시)에 서버가 판단해 보내는 알림 (예산·월말 결산·큰 지출·고정거래)
//  2) 결제 문자 자동 입력: 아이폰 단축어가 문자를 서버로 보내면 거래로 추가
//  3) "이번 달 얼마 썼어?" 단축어: 같은 토큰으로 이번 달 지출·예산 요약을 받아 Siri가 읽어줌
//  4) "지출 기록" 단축어: 받아쓴 말("점심 9천원 현대카드")을 거래로 추가

import React, { useEffect, useState } from "react";
import { supabase, SUPABASE_URL, useToast } from "./seasonCore.jsx";
import { notifyPrefs, notifyHour, NOTIFY_HOURS } from "./notifyRules.js";
import { notifySetupChanged } from "./SetupChecklist.jsx";

const hourLabel = (h) => (h < 12 ? `오전 ${h}시` : h === 12 ? "낮 12시" : h < 18 ? `오후 ${h - 12}시` : `저녁 ${h - 12}시`);

const ua = typeof navigator !== "undefined" ? navigator.userAgent : "";
const isIOS = /iPhone|iPad|iPod/.test(ua) || (ua.includes("Macintosh") && typeof document !== "undefined" && "ontouchend" in document);
const isStandalone = () => typeof window !== "undefined" && (window.matchMedia?.("(display-mode: standalone)").matches || window.navigator.standalone === true);
const pushSupported = () => typeof window !== "undefined" && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
const b64ToBytes = (b64) => { const s = b64.replace(/-/g, "+").replace(/_/g, "/"); const bin = atob(s + "===".slice((s.length + 3) % 4)); return Uint8Array.from(bin, (c) => c.charCodeAt(0)); };

const box = { padding: "12px 14px", borderRadius: 12, background: "var(--surface2)", border: "1px solid var(--border)", fontSize: 13, lineHeight: 1.65 };
const Step = ({ n, children }) => (
  <div style={{ display: "flex", gap: 10, marginBottom: 8 }}>
    <span style={{ flexShrink: 0, width: 22, height: 22, borderRadius: "50%", background: "var(--accent)", color: "#fff", fontSize: 12, fontWeight: 700, display: "flex", alignItems: "center", justifyContent: "center" }}>{n}</span>
    <div style={{ fontSize: 13, lineHeight: 1.6 }}>{children}</div>
  </div>
);
const Toggle = ({ checked, onChange, label, hint, disabled }) => (
  <label style={{ display: "flex", alignItems: "flex-start", gap: 8, padding: "6px 0", cursor: disabled ? "default" : "pointer", opacity: disabled ? 0.5 : 1 }}>
    <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} style={{ marginTop: 3 }} />
    <span style={{ fontSize: 13 }}><b>{label}</b>{hint && <span style={{ color: "var(--text3)" }}> — {hint}</span>}</span>
  </label>
);

function NotificationCard({ data, update, session }) {
  const showToast = useToast();
  const prefs = notifyPrefs(data.settings);
  const setPref = (k, v) => update((d) => ({ ...d, settings: { ...d.settings, notify: { ...notifyPrefs(d.settings), [k]: v } } }));
  const [subscribed, setSubscribed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const loggedIn = !!session?.user;

  useEffect(() => {
    (async () => {
      try {
        if (!pushSupported()) return;
        const reg = await navigator.serviceWorker.getRegistration("/");
        const sub = reg && (await reg.pushManager.getSubscription());
        setSubscribed(!!sub && Notification.permission === "granted");
      } catch { /* 무시 */ }
    })();
  }, []);

  const enable = async () => {
    setMsg("");
    if (!loggedIn) return setMsg("먼저 로그인해주세요. 알림은 계정 데이터를 기준으로 보냅니다.");
    if (!pushSupported()) return setMsg(isIOS ? "아이폰에서는 아래 안내대로 홈 화면에 추가한 앱에서 켤 수 있습니다." : "이 브라우저는 휴대폰 알림을 지원하지 않습니다.");
    setBusy(true);
    try {
      const reg = await navigator.serviceWorker.register("/push-sw.js", { scope: "/" });
      const permission = await Notification.requestPermission();
      if (permission !== "granted") throw new Error("알림 권한이 허용되지 않았습니다. 아이폰 설정 → 알림 → Season에서 허용해주세요.");
      const { data: key, error } = await supabase.rpc("get_vapid_public_key");
      if (error || !key) throw new Error("서버 알림 설정이 아직 준비되지 않았습니다.");
      await navigator.serviceWorker.ready;
      const sub = (await reg.pushManager.getSubscription()) || (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(key) }));
      const j = sub.toJSON();
      const { error: e2 } = await supabase.rpc("save_push_subscription", { p_endpoint: j.endpoint, p_p256dh: j.keys.p256dh, p_auth: j.keys.auth, p_user_agent: ua.slice(0, 300) });
      if (e2) throw new Error("구독 저장 실패: " + e2.message);
      setSubscribed(true); notifySetupChanged();
      showToast?.("이 기기에서 알림을 켰습니다. '테스트 알림'으로 확인해보세요.", "success");
    } catch (e) {
      const m = String(e?.message || e);
      setMsg(e?.name === "NotAllowedError" || /permission denied|denied/i.test(m)
        ? "알림 등록이 거부되었습니다. 아이폰 설정 → 알림 → Season에서 알림을 허용한 뒤 다시 눌러주세요."
        : /push service|AbortError/i.test(m) || e?.name === "AbortError"
          ? "알림 서비스에 연결하지 못했습니다. 인터넷 연결을 확인하고 잠시 후 다시 눌러주세요."
          : m);
    } finally { setBusy(false); }
  };

  const disable = async () => {
    setBusy(true);
    try {
      const reg = await navigator.serviceWorker.getRegistration("/");
      const sub = reg && (await reg.pushManager.getSubscription());
      if (sub) { await supabase?.rpc("delete_push_subscription", { p_endpoint: sub.endpoint }); await sub.unsubscribe(); }
      setSubscribed(false); notifySetupChanged();
      showToast?.("이 기기의 알림을 껐습니다.", "info");
    } catch (e) { setMsg(e.message || String(e)); } finally { setBusy(false); }
  };

  const test = async () => {
    setBusy(true); setMsg("");
    try {
      const { data: r, error } = await supabase.functions.invoke("daily-digest", { body: { mode: "test" } });
      if (error || !r?.ok) throw new Error(r?.error || error?.message || "발송 실패");
      showToast?.("테스트 알림을 보냈습니다. 몇 초 안에 도착해요.", "success");
    } catch (e) { setMsg("테스트 알림 실패: " + (e.message || e)); } finally { setBusy(false); }
  };

  const needsHomeScreen = isIOS && !isStandalone();
  return (
    <div className="card" id="setup-notify">
      <div className="card-title">
        <h3>📱 휴대폰 알림</h3>
        <span className={`badge ${subscribed ? "badge-green" : "badge-muted"}`}>{subscribed ? "이 기기 알림 켜짐" : "꺼짐"}</span>
      </div>
      <p style={{ fontSize: 13, color: "var(--text2)", margin: "0 0 12px" }}>
        앱을 닫아둬도 <b>매일 {hourLabel(notifyHour(data.settings))}</b>에 서버가 확인해서, 알릴 내용이 있을 때만 하나로 묶어 보내드려요.
      </p>

      {needsHomeScreen ? (
        <div style={{ ...box, marginBottom: 12 }}>
          <div style={{ fontWeight: 700, marginBottom: 8 }}>아이폰은 홈 화면에 추가한 앱에서만 알림을 받을 수 있어요</div>
          <Step n={1}>Safari 아래쪽 <b>공유 버튼(□↑)</b>을 누르세요.</Step>
          <Step n={2}><b>홈 화면에 추가</b>를 누르세요.</Step>
          <Step n={3}>홈 화면의 <b>Season 아이콘</b>으로 앱을 연 뒤, 이 화면에서 <b>알림 켜기</b>를 누르세요.</Step>
          <div style={{ fontSize: 12, color: "var(--text3)" }}>iOS 16.4 이상에서 지원됩니다.</div>
        </div>
      ) : (
        <div className="row" style={{ flexWrap: "wrap", gap: 8, marginBottom: 12 }}>
          {subscribed
            ? <><button className="btn btn-primary btn-sm" onClick={test} disabled={busy}>{busy ? "처리 중..." : "테스트 알림 보내기"}</button>
                <button className="btn btn-ghost btn-sm" onClick={disable} disabled={busy}>이 기기 알림 끄기</button></>
            : <button className="btn btn-primary btn-sm" onClick={enable} disabled={busy || !loggedIn}>{busy ? "설정 중..." : "이 기기에서 알림 켜기"}</button>}
          {!loggedIn && <span style={{ fontSize: 12, color: "var(--text3)", alignSelf: "center" }}>로그인 후 사용할 수 있어요</span>}
        </div>
      )}
      {msg && <div className="alert alert-warn" style={{ marginBottom: 12 }}>{msg}</div>}

      <div style={{ borderTop: "1px solid var(--border)", paddingTop: 10 }}>
        <Toggle checked={prefs.enabled} onChange={(v) => setPref("enabled", v)} label="알림 받기" hint="끄면 모든 휴대폰 알림이 멈춥니다" />
        <div style={{ display: "flex", alignItems: "center", gap: 8, margin: "4px 0 8px 22px", fontSize: 13, flexWrap: "wrap" }}>
          <span>알림 받는 시간</span>
          <select aria-label="알림 받는 시간" disabled={!prefs.enabled} value={notifyHour(data.settings)} onChange={(e) => setPref("hour", Number(e.target.value))} style={{ width: "auto", padding: "4px 8px" }}>
            {NOTIFY_HOURS.map((h) => <option key={h} value={h}>{hourLabel(h)}</option>)}
          </select>
          <span style={{ color: "var(--text3)", fontSize: 12 }}>고정거래 자동 추가도 이 시간에 함께 해요</span>
        </div>
        <div style={{ paddingLeft: 22 }}>
          <Toggle disabled={!prefs.enabled} checked={prefs.budget} onChange={(v) => setPref("budget", v)} label="예산 초과·주의" hint="카테고리 예산의 80%, 100%에 도달하면 (달마다 1번씩)" />
          <Toggle disabled={!prefs.enabled} checked={prefs.monthly} onChange={(v) => setPref("monthly", v)} label="월말 결산" hint="매월 1일, 지난달 수입·지출·저축률" />
          <Toggle disabled={!prefs.enabled} checked={prefs.big} onChange={(v) => setPref("big", v)} label="큰 지출" hint="아래 금액 이상 지출이 기록되면" />
          <div style={{ paddingLeft: 22, margin: "2px 0 6px", display: "flex", alignItems: "center", gap: 6, fontSize: 13 }}>
            <input type="number" aria-label="큰 지출 알림 기준 금액" min={10000} step={10000} disabled={!prefs.enabled || !prefs.big} value={prefs.bigAmount}
              onChange={(e) => setPref("bigAmount", Math.max(0, Number(e.target.value) || 0))} style={{ width: 140 }} />원 이상
          </div>
          <Toggle disabled={!prefs.enabled} checked={prefs.forecast !== false} onChange={(v) => setPref("forecast", v)} label="월말 예상 초과" hint="이 속도면 이번 달 예산을 넘을 것 같을 때 (매월 10일 이후, 한 달에 한 번)" />
          <Toggle disabled={!prefs.enabled} checked={prefs.cardBill !== false} onChange={(v) => setPref("cardBill", v)} label="카드값 출금 예정" hint="결제일 이틀 전, 이번에 빠져나갈 카드값 (결제일을 정한 카드만)" />
          <Toggle disabled={!prefs.enabled} checked={prefs.fixed} onChange={(v) => setPref("fixed", v)} label="고정거래 자동 추가" hint="앱을 안 연 사이 월급·관리비 등이 추가되면" />
        </div>
      </div>
    </div>
  );
}

function SmsShortcutCard({ session }) {
  const showToast = useToast();
  const [status, setStatus] = useState(null);
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const loggedIn = !!session?.user;
  const endpoint = `${SUPABASE_URL || "https://<프로젝트>.supabase.co"}/functions/v1/sms-ingest`;

  const refresh = async () => { if (!loggedIn || !supabase) return; const { data } = await supabase.rpc("sms_token_status"); setStatus(data || null); };
  useEffect(() => { refresh(); }, [session?.user?.id]);

  const issue = async () => {
    if (status && !window.confirm("새 토큰을 만들면 기존 단축어에 넣은 토큰은 더 이상 동작하지 않습니다. 계속할까요?")) return;
    setBusy(true);
    try {
      const { data, error } = await supabase.rpc("create_sms_token");
      if (error) throw error;
      setToken(data); await refresh(); notifySetupChanged();
    } catch (e) { showToast?.("토큰 발급 실패: " + (e.message || e), "error"); } finally { setBusy(false); }
  };
  const revoke = async () => {
    if (!window.confirm("연동을 끊으면 단축어로 보낸 문자가 더 이상 추가되지 않습니다. 끊을까요?")) return;
    await supabase.rpc("revoke_sms_token"); setToken(""); await refresh(); notifySetupChanged();
    showToast?.("문자 연동을 끊었습니다.", "info");
  };
  const copy = async (text, label) => { try { await navigator.clipboard.writeText(text); showToast?.(`${label}를 복사했습니다.`, "success"); } catch { showToast?.("복사에 실패했습니다. 길게 눌러 직접 복사하세요.", "warn"); } };
  const fmtT = (t) => (t ? String(t).slice(0, 16).replace("T", " ") : "-");

  return (
    <div className="card" id="setup-sms">
      <div className="card-title">
        <h3>💬 결제 문자 자동 입력 (아이폰 단축어)</h3>
        <span className={`badge ${status ? "badge-green" : "badge-muted"}`}>{status ? "연동됨" : "미연동"}</span>
      </div>
      <p style={{ fontSize: 13, color: "var(--text2)", margin: "0 0 12px" }}>
        카드 승인 문자가 오면 아이폰 단축어가 자동으로 Season에 보내고, 거래로 바로 추가됩니다. 앱을 열지 않아도 됩니다.
      </p>

      {!loggedIn ? <div className="alert alert-warn">로그인 후 사용할 수 있어요.</div> : (
        <>
          {status && (
            <div style={{ fontSize: 12, color: "var(--text3)", marginBottom: 10 }}>
              토큰 발급 {fmtT(status.created_at)} · 마지막 수신 {fmtT(status.last_used_at)} · 누적 {status.total_count || 0}건
            </div>
          )}
          <div className="row" style={{ gap: 8, flexWrap: "wrap", marginBottom: 12 }}>
            <button className="btn btn-primary btn-sm" onClick={issue} disabled={busy}>{status ? "토큰 다시 만들기" : "연동 토큰 만들기"}</button>
            {status && <button className="btn btn-ghost btn-sm" onClick={revoke}>연동 끊기</button>}
          </div>

          {token && (
            <div style={{ ...box, marginBottom: 12, borderColor: "var(--accent)" }}>
              <div style={{ fontWeight: 700, marginBottom: 6 }}>⚠️ 토큰은 지금 한 번만 보여드려요. 단축어(문자 자동 입력·이번 달 요약)에 넣은 뒤 이 화면을 닫으세요.</div>
              <div style={{ fontSize: 12, color: "var(--text3)" }}>보낼 주소</div>
              <div style={{ display: "flex", gap: 6, alignItems: "center", marginBottom: 6 }}>
                <code style={{ fontSize: 12, wordBreak: "break-all", flex: 1 }}>{endpoint}</code>
                <button className="btn btn-ghost btn-sm" onClick={() => copy(endpoint, "주소")}>복사</button>
              </div>
              <div style={{ fontSize: 12, color: "var(--text3)" }}>토큰</div>
              <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                <code style={{ fontSize: 12, wordBreak: "break-all", flex: 1 }}>{token}</code>
                <button className="btn btn-ghost btn-sm" onClick={() => copy(token, "토큰")}>복사</button>
              </div>
            </div>
          )}

          <details>
            <summary style={{ cursor: "pointer", fontSize: 13, fontWeight: 700, marginBottom: 8 }}>아이폰 단축어 설정 방법 (약 3분)</summary>
            <div style={{ ...box, marginTop: 8 }}>
              <Step n={1}><b>단축어</b> 앱 → 아래 <b>자동화</b> 탭 → 오른쪽 위 <b>+</b> → <b>메시지</b>를 고르세요.</Step>
              <Step n={2}><b>메시지 포함</b>에 <code>승인</code>을 입력하고, 아래에서 <b>즉시 실행</b>을 고른 뒤 <b>다음</b>.</Step>
              <Step n={3}><b>새로운 빈 단축어</b> → <b>동작 추가</b>에서 <b>URL 콘텐츠 가져오기</b>를 추가하세요.</Step>
              <Step n={4}>URL에 위의 <b>보낼 주소</b>를 붙여넣고, 화살표(&gt;)를 눌러 <b>방법: POST</b>, <b>요청 본문: JSON</b>으로 바꾸세요.</Step>
              <Step n={5}>JSON에 필드 2개를 추가하세요: <b>텍스트</b> <code>token</code> = 위의 토큰, <b>텍스트</b> <code>text</code> = 값 칸을 눌러 변수 <b>단축어 입력</b>(메시지)을 선택.</Step>
              <Step n={6}>(선택) <b>사전 값 가져오기</b>로 키 <code>message</code>를 꺼낸 뒤 <b>알림 보기</b>를 추가하면 "✅ 스타벅스 45,000원 추가" 같은 확인 알림이 떠요.</Step>
              <Step n={7}>입금 문자도 받으려면 같은 방법으로 <code>입금</code>이 포함된 자동화를 하나 더 만드세요.</Step>
              <div style={{ fontSize: 12, color: "var(--text3)", marginTop: 6 }}>
                결제·입금 내역이 없는 문자는 서버가 무시합니다. 같은 문자가 두 번 와도 거래는 1건만 추가돼요.
                문자 원문은 거래의 확인용 메모로만 저장됩니다.
              </div>
            </div>
          </details>

          <details style={{ marginTop: 8 }}>
            <summary style={{ cursor: "pointer", fontSize: 13, fontWeight: 700, marginBottom: 8 }}>🗣 "Siri야, 이번 달 얼마 썼어?" 단축어 만들기 (약 2분)</summary>
            <div style={{ ...box, marginTop: 8 }}>
              <div style={{ fontSize: 12, color: "var(--text2)", marginBottom: 8 }}>
                앱을 열지 않고 이번 달 지출·오늘 지출·남은 예산을 듣거나 볼 수 있어요. 예: "12월 지출 123만원, 오늘 3만 2천원. 예산 300만원 중 41% 썼고 177만원 남았어요."
              </div>
              <Step n={1}><b>단축어</b> 앱 → <b>단축어</b> 탭 → 오른쪽 위 <b>+</b> → <b>동작 추가</b>에서 <b>URL 콘텐츠 가져오기</b>를 추가하세요.</Step>
              <Step n={2}>URL에 위의 <b>보낼 주소</b>를 붙여넣고, 화살표(&gt;)를 눌러 <b>방법: POST</b>, <b>요청 본문: JSON</b>으로 바꾸세요.</Step>
              <Step n={3}>JSON에 필드 2개를 추가하세요: <b>텍스트</b> <code>token</code> = 문자 자동 입력에 넣은 <b>같은 토큰</b>, <b>텍스트</b> <code>action</code> = <code>summary</code></Step>
              <Step n={4}><b>사전 값 가져오기</b>를 추가하고 키에 <code>message</code>를 입력하세요.</Step>
              <Step n={5}><b>텍스트 말하기</b>(소리로 듣기) 또는 <b>결과 보기</b>(화면으로 보기)를 추가하세요.</Step>
              <Step n={6}>맨 위 이름을 <b>이번 달 얼마 썼어</b>로 바꾸면 "Siri야, 이번 달 얼마 썼어"로 실행돼요. 공유 버튼 → <b>홈 화면에 추가</b>하거나 위젯으로 두어도 돼요.</Step>
              <div style={{ fontSize: 12, color: "var(--text3)", marginTop: 6 }}>
                토큰을 다시 발급하면 문자 자동 입력과 이 단축어 모두에 새 토큰을 넣어야 해요.
              </div>
            </div>
          </details>

          <details style={{ marginTop: 8 }}>
            <summary style={{ cursor: "pointer", fontSize: 13, fontWeight: 700, marginBottom: 8 }}>🎙 "Siri야, 지출 기록" 단축어 만들기 (약 2분)</summary>
            <div style={{ ...box, marginTop: 8 }}>
              <div style={{ fontSize: 12, color: "var(--text2)", marginBottom: 8 }}>
                현금처럼 문자가 안 오는 지출을 말로 남겨요. 예: "점심 9천원 현대카드", "어제 택시 만오천원", "용돈 5만원 받았어". 계좌를 말하지 않으면 '현금' 계좌로 들어가요.
              </div>
              <Step n={1}><b>단축어</b> 앱 → <b>단축어</b> 탭 → <b>+</b> → <b>동작 추가</b>에서 <b>텍스트 받아쓰기</b>를 추가하세요.</Step>
              <Step n={2}><b>URL 콘텐츠 가져오기</b>를 추가하고, URL에 위의 <b>보낼 주소</b>, <b>방법: POST</b>, <b>요청 본문: JSON</b>으로 바꾸세요.</Step>
              <Step n={3}>JSON에 필드 3개: <code>token</code> = 같은 토큰, <code>action</code> = <code>add</code>, <code>text</code> = 값 칸을 눌러 변수 <b>받아쓴 텍스트</b>를 선택.</Step>
              <Step n={4}><b>사전 값 가져오기</b>(키 <code>message</code>) → <b>알림 보기</b> 또는 <b>텍스트 말하기</b>를 추가하면 "🎙 점심 9,000원 · 외식 · 현대카드"처럼 확인해 줘요.</Step>
              <Step n={5}>이름을 <b>지출 기록</b>으로 바꾸면 "Siri야, 지출 기록"으로 실행돼요.</Step>
              <div style={{ fontSize: 12, color: "var(--text3)", marginTop: 6 }}>
                분류를 모르는 지출은 '확인할 거래'에 올라가요. 한 번 고치면 다음부터 같은 말은 그 분류로 들어가요. 앱의 + 버튼 → '한 줄로 입력'에서도 같은 방식으로 쓸 수 있어요.
              </div>
            </div>
          </details>
        </>
      )}
    </div>
  );
}

export default function AutomationSettings({ data, update, session }) {
  return (
    <div className="stack" style={{ marginTop: 16 }}>
      <NotificationCard data={data} update={update} session={session} />
      <SmsShortcutCard session={session} />
    </div>
  );
}
