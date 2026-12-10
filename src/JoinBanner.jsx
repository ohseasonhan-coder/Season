// 초대 링크(?join=코드)로 들어왔을 때 위쪽에 보이는 안내 — 로그인돼 있으면 바로 참여
import React, { useState } from "react";
import { supabase, useToast } from "./seasonCore.jsx";
import { notifyHouseholdChanged, friendlyError } from "./useHousehold.js";

export default function JoinBanner({ code, session, onClose, onJoined }) {
  const showToast = useToast();
  const [busy, setBusy] = useState(false);
  if (!code) return null;
  const accept = async () => {
    setBusy(true);
    const { data: r, error } = await supabase.rpc("accept_household_invite", { p_code: code });
    setBusy(false);
    if (error) return showToast(friendlyError(error), "warn");
    notifyHouseholdChanged();
    showToast(`${r?.owner_label || "대표"}님의 가계부에 참여했어요`);
    onJoined?.(r);
  };
  return (
    <div className="card join-banner" role="status" style={{ padding: "12px 16px", marginBottom: 12, borderLeft: "4px solid var(--accent)", display: "flex", gap: 10, alignItems: "center", justifyContent: "space-between", flexWrap: "wrap" }}>
      <div style={{ fontSize: 13 }}>
        👪 가족 가계부 초대를 받았어요 <span style={{ fontFamily: "ui-monospace, monospace", color: "var(--text3)" }}>{code}</span>
        {!session?.user && <div style={{ fontSize: 12, color: "var(--text3)", marginTop: 2 }}>로그인하면 참여할 수 있어요. 로그인 후 이 안내가 다시 보여요.</div>}
      </div>
      <div style={{ display: "flex", gap: 6 }}>
        {session?.user && <button className="btn btn-sm btn-primary" disabled={busy} onClick={accept}>참여하기</button>}
        <button className="btn btn-sm btn-ghost" onClick={onClose}>닫기</button>
      </div>
    </div>
  );
}
