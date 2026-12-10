// 시작 체크리스트 화면 + 서버·기기 상태 확인 훅
import React, { useEffect, useState } from "react";
import { supabase } from "./seasonCore.jsx";
import { setupSteps, setupProgress } from "./setupChecklist.js";

export const SETUP_EVENT = "season-setup-changed";
export const notifySetupChanged = () => { try { window.dispatchEvent(new Event(SETUP_EVENT)); } catch { /* 무시 */ } };

// 휴대폰 알림 구독 여부(이 기기)와 문자 연동 토큰 여부(계정)를 확인
export function useSetupStatus(session) {
  const [pushOn, setPushOn] = useState(null);
  const [smsOn, setSmsOn] = useState(null);
  const uid = session?.user?.id;
  useEffect(() => {
    let alive = true;
    const check = async () => {
      try {
        if ("serviceWorker" in navigator && "PushManager" in window && "Notification" in window) {
          const reg = await navigator.serviceWorker.getRegistration("/");
          const sub = reg && (await reg.pushManager.getSubscription());
          if (alive) setPushOn(!!sub && Notification.permission === "granted");
        } else if (alive) setPushOn(false);
      } catch { if (alive) setPushOn(false); }
      if (!uid || !supabase) { if (alive) setSmsOn(null); return; }
      try {
        const { data, error } = await supabase.rpc("sms_token_status");
        if (alive) setSmsOn(error ? null : !!data);
      } catch { if (alive) setSmsOn(null); }
    };
    check();
    window.addEventListener(SETUP_EVENT, check);
    return () => { alive = false; window.removeEventListener(SETUP_EVENT, check); };
  }, [uid]);
  return { pushOn, smsOn };
}

export default function SetupChecklist({ data, session, status, onAction, onSnooze, variant = "home" }) {
  const loggedIn = !!session?.user;
  const steps = setupSteps({ data, loggedIn, pushOn: status?.pushOn, smsOn: status?.smsOn });
  const p = setupProgress(steps);
  const [open, setOpen] = useState(variant !== "home" || !(data?.transactions?.length > 0));
  if (variant === "home" && p.complete) return null;
  const pct = Math.round((p.done / p.total) * 100);

  return (
    <section className="card setup-card" aria-labelledby="setup-title">
      <div className="setup-head">
        <div>
          <h3 id="setup-title" style={{ margin: 0 }}>{p.complete ? "✅ 시작 설정을 모두 마쳤어요" : "🚀 시작 설정"}</h3>
          <div className="setup-sub">{p.complete ? "이제 대부분 자동으로 기록·알림돼요." : `${p.total}개 중 ${p.done}개 완료 · 다음: ${p.next?.title}`}</div>
        </div>
        {variant === "home" && (
          <button type="button" className="btn btn-ghost btn-sm" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
            {open ? "접기" : "펼치기"}
          </button>
        )}
      </div>
      <div className="setup-bar" role="progressbar" aria-label="시작 설정 진행률" aria-valuemin={0} aria-valuemax={p.total} aria-valuenow={p.done}>
        <span style={{ width: `${pct}%` }} />
      </div>
      {open && (
        <ol className="setup-list">
          {steps.map((s) => {
            const blocked = s.needsLogin && !loggedIn && !s.done;
            return (
              <li key={s.id} className={`setup-item ${s.done ? "done" : ""}`} data-step={s.id}>
                <span className="setup-check" aria-hidden="true">{s.done ? "✓" : ""}</span>
                <div className="setup-text">
                  <div className="setup-title">{s.title}{s.done && <span className="sr-only"> (완료)</span>}</div>
                  {!s.done && <div className="setup-desc">{blocked ? "로그인하면 할 수 있어요." : s.desc}</div>}
                </div>
                {!s.done && (
                  <button type="button" className={`btn btn-sm ${p.next?.id === s.id ? "btn-primary" : "btn-ghost"}`}
                    onClick={() => onAction?.(blocked ? { ...s, action: "login" } : s)} aria-label={`${s.title} — ${blocked ? "로그인" : s.cta}`}>
                    {blocked ? "로그인" : s.cta}
                  </button>
                )}
              </li>
            );
          })}
        </ol>
      )}
      {variant === "home" && !p.complete && (
        <div style={{ textAlign: "right", marginTop: 6 }}>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onSnooze} title="설정 → 기본 설정에서 다시 볼 수 있어요">나중에 할게요</button>
        </div>
      )}
    </section>
  );
}
