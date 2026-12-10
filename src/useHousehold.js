// 가족과 함께 보기: 내가 대표인 가족 목록 · 내가 참여한 가계부 · 아직 안 쓴 초대 (서버 RLS로 내 것만 보임)
// 여러 화면(상단 전환 버튼·설정)이 같은 정보를 쓰므로 바뀌면 'season-household-changed' 이벤트로 함께 새로고침
import { useCallback, useEffect, useState } from "react";
import { supabase } from "./seasonCore.jsx";

export const HOUSEHOLD_EVENT = "season-household-changed";
export const notifyHouseholdChanged = () => { try { window.dispatchEvent(new Event(HOUSEHOLD_EVENT)); } catch { /* 무시 */ } };

export function useHousehold(session) {
  const uid = session?.user?.id || null;
  const [state, setState] = useState({ owned: [], joined: [], invites: [], loading: false, loaded: false, error: "" });
  const refresh = useCallback(async () => {
    if (!uid || !supabase) { setState({ owned: [], joined: [], invites: [], loading: false, loaded: false, error: "" }); return; }
    setState((s) => ({ ...s, loading: true }));
    try {
      const [mem, inv] = await Promise.all([
        supabase.from("household_members").select("owner_id,member_id,member_label,owner_label,perms,created_at,updated_at").order("created_at"),
        supabase.from("household_invites").select("code_hash,perms,member_label,expires_at,used_by,created_at").is("used_by", null).gt("expires_at", new Date().toISOString()).order("created_at", { ascending: false }),
      ]);
      if (mem.error) throw mem.error;
      const rows = mem.data || [];
      setState({
        owned: rows.filter((r) => r.owner_id === uid),
        joined: rows.filter((r) => r.member_id === uid),
        invites: inv.error ? [] : inv.data || [],
        loading: false, loaded: true, error: "",
      });
    } catch (e) {
      setState((s) => ({ ...s, loading: false, error: e?.message || "불러오지 못했어요" }));
    }
  }, [uid]);
  useEffect(() => {
    refresh();
    const on = () => refresh();
    window.addEventListener(HOUSEHOLD_EVENT, on);
    return () => window.removeEventListener(HOUSEHOLD_EVENT, on);
  }, [refresh]);
  return { ...state, uid, refresh };
}

// 서버 오류 메시지에서 사용자에게 보여줄 문장만
export function friendlyError(e) {
  const m = String(e?.message || e || "");
  return m.replace(/^.*?ERROR:\s*/i, "").replace(/\s*\(SQLSTATE.*$/, "") || "잠시 후 다시 시도해 주세요";
}
