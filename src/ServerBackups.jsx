// 서버 자동 백업 — 매일 새벽 4시(한국)에 서버가 내 설정·거래를 저장, 14일 보관
// 날짜를 골라 파일로 내려받거나 그날 상태로 되돌릴 수 있음 (본인 백업만 조회 가능)
import React, { useEffect, useState } from "react";
import { supabase, migrateData, emptyData, isValidAppData, useToast } from "./seasonCore.jsx";

const kb = (b) => (b >= 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1)}MB` : `${Math.max(1, Math.round(b / 1024))}KB`);
const dayLabel = (d) => {
  const [y, m, dd] = String(d).split("-").map(Number);
  const w = ["일", "월", "화", "수", "목", "금", "토"][new Date(y, m - 1, dd).getDay()];
  return `${m}월 ${dd}일 (${w})`;
};

export function backupToAppData(raw) {
  if (!raw || typeof raw !== "object") return null;
  const { backupDay, ...rest } = raw;
  const d = migrateData({ ...emptyData(), ...rest, lastRestoredAt: new Date().toISOString(), restoredFromServerBackup: backupDay || null });
  return isValidAppData(d) ? d : null;
}

export default function ServerBackups({ update, confirm }) {
  const showToast = useToast();
  const showConfirm = confirm || (async (m) => window.confirm(m));
  const [state, setState] = useState({ loading: true, loggedIn: false, rows: [], error: "" });
  const [busy, setBusy] = useState("");

  const load = async () => {
    if (!supabase) return setState({ loading: false, loggedIn: false, rows: [], error: "" });
    const { data: s } = await supabase.auth.getSession();
    if (!s?.session) return setState({ loading: false, loggedIn: false, rows: [], error: "" });
    const { data, error } = await supabase.rpc("list_my_backups");
    setState({ loading: false, loggedIn: true, rows: data || [], error: error ? "백업 목록을 불러오지 못했어요." : "" });
  };
  useEffect(() => { load(); }, []);

  const fetchBackup = async (day) => {
    const { data, error } = await supabase.rpc("get_my_backup", { p_day: day });
    if (error || !data) throw new Error("백업을 불러오지 못했어요.");
    return data;
  };

  const download = async (day) => {
    setBusy(day + ":dl");
    try {
      const raw = await fetchBackup(day);
      const blob = new Blob([JSON.stringify(raw, null, 2)], { type: "application/json" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `season-server-backup-${day}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      showToast(`${dayLabel(day)} 백업을 내려받았어요`, "success");
    } catch (e) { showToast(e.message, "error"); }
    setBusy("");
  };

  const restore = async (day) => {
    if (!(await showConfirm(`${dayLabel(day)} 새벽 상태로 되돌릴까요?\n그 뒤에 입력한 거래와 설정 변경은 사라져요. (지금 상태도 이 화면의 '복원 지점'으로 먼저 저장해 두면 안전해요)`))) return;
    setBusy(day + ":rs");
    try {
      const next = backupToAppData(await fetchBackup(day));
      if (!next) throw new Error("백업 데이터 구조가 올바르지 않아요.");
      update(() => next);
      showToast(`${dayLabel(day)} 상태로 되돌렸어요`, "success");
    } catch (e) { showToast(e.message, "error"); }
    setBusy("");
  };

  return (
    <div className="card" id="server-backups">
      <div className="card-title"><h3>☁️ 서버 자동 백업</h3></div>
      <p style={{ fontSize: 13, color: "var(--text2)", margin: "0 0 12px", lineHeight: 1.6 }}>
        매일 새벽 4시에 서버가 설정과 거래를 자동으로 저장해 14일 동안 보관해요. 휴대폰을 잃어버리거나 실수로 지워도 되돌릴 수 있어요.
      </p>
      {state.loading ? <div style={{ color: "var(--text3)", fontSize: 13 }}>불러오는 중...</div>
        : !state.loggedIn ? <div className="alert alert-info">로그인하면 매일 자동으로 서버에 백업돼요.</div>
        : state.error ? <div className="alert alert-warn">{state.error}</div>
        : state.rows.length === 0 ? <div style={{ color: "var(--text3)", fontSize: 13 }}>아직 백업이 없어요. 내일 새벽 4시에 첫 백업이 만들어져요.</div>
        : (
          <ul className="backup-list">
            {state.rows.map((r) => (
              <li key={r.day}>
                <div>
                  <div style={{ fontWeight: 700, fontSize: 14 }}>{dayLabel(r.day)}</div>
                  <div style={{ fontSize: 12, color: "var(--text3)" }}>거래 {Number(r.tx_count).toLocaleString()}건 · {kb(r.bytes)}</div>
                </div>
                <div style={{ display: "flex", gap: 6 }}>
                  <button type="button" className="btn btn-ghost btn-sm" disabled={!!busy} onClick={() => download(r.day)} aria-label={`${dayLabel(r.day)} 백업 내려받기`}>{busy === r.day + ":dl" ? "..." : "내려받기"}</button>
                  <button type="button" className="btn btn-ghost btn-sm" disabled={!!busy} onClick={() => restore(r.day)} aria-label={`${dayLabel(r.day)} 상태로 되돌리기`}>{busy === r.day + ":rs" ? "..." : "되돌리기"}</button>
                </div>
              </li>
            ))}
          </ul>
        )}
    </div>
  );
}
