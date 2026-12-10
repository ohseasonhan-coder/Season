// 설정 > 👪 가족과 함께 보기
//  - 대표: 초대 코드 만들기(프리셋 + 세부 조정), 함께 보는 가족의 권한 바꾸기·내보내기, 안 쓴 초대 지우기
//  - 가족: 초대 코드 입력해서 참여, 참여한 가계부에서 나가기
import React, { useEffect, useState } from "react";
import { supabase, useToast } from "./seasonCore.jsx";
import PermEditor from "./PermEditor.jsx";
import { PRESETS, cleanPerms, presetOf, describePerms, normalizeInviteCode, inviteLink } from "./household.js";
import { useHousehold, notifyHouseholdChanged, friendlyError } from "./useHousehold.js";

const OWNER_LABEL_KEY = "season-household-owner-label";
const presetLabel = (p) => PRESETS.find((x) => x.key === presetOf(p))?.label || "직접 설정";
const dateKo = (iso) => { const d = new Date(iso); return `${d.getMonth() + 1}/${d.getDate()}`; };

function MemberRow({ m, onSaved }) {
  const showToast = useToast();
  const [edit, setEdit] = useState(false);
  const [perms, setPerms] = useState(cleanPerms(m.perms));
  const [label, setLabel] = useState(m.member_label || "");
  const [armed, setArmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    const { error } = await supabase.rpc("update_household_member", { p_member: m.member_id, p_perms: perms, p_member_label: label.trim() || m.member_label });
    setBusy(false);
    if (error) return showToast(friendlyError(error), "warn");
    showToast(`${label || "가족"} 권한을 바꿨어요 · ${describePerms(perms)}`);
    setEdit(false); onSaved();
  };
  const remove = async () => {
    if (!armed) { setArmed(true); return; }
    setBusy(true);
    const { error } = await supabase.from("household_members").delete().eq("owner_id", m.owner_id).eq("member_id", m.member_id);
    setBusy(false);
    if (error) return showToast(friendlyError(error), "warn");
    showToast(`${m.member_label || "가족"}님은 이제 내 가계부를 볼 수 없어요`);
    onSaved();
  };
  return (
    <div className="household-member" style={{ background: "var(--surface2)", borderRadius: 10, padding: "10px 12px" }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
        <div>
          <strong>{m.member_label || "가족"}</strong>
          <span className="badge" style={{ marginLeft: 6, fontSize: 11 }}>{presetLabel(m.perms)}</span>
          <div style={{ fontSize: 12, color: "var(--text3)", marginTop: 2 }}>{describePerms(m.perms)}</div>
        </div>
        <div style={{ display: "flex", gap: 6 }}>
          <button className="btn btn-sm btn-ghost" onClick={() => { setEdit(!edit); setArmed(false); }}>{edit ? "닫기" : "권한 바꾸기"}</button>
          <button className="btn btn-sm btn-ghost" style={armed ? { color: "var(--red)", borderColor: "var(--red)" } : undefined} disabled={busy} onClick={remove}>{armed ? "정말 내보내기" : "내보내기"}</button>
        </div>
      </div>
      {edit && (
        <div style={{ marginTop: 10, display: "grid", gap: 8 }}>
          <label style={{ fontSize: 12 }}>부르는 이름 <input value={label} maxLength={20} onChange={(e) => setLabel(e.target.value)} style={{ width: 140, marginLeft: 6, padding: "4px 8px" }} /></label>
          <PermEditor value={perms} onChange={setPerms} idPrefix={`m-${m.member_id}`} />
          <div><button className="btn btn-sm btn-primary" disabled={busy} onClick={save}>권한 저장</button></div>
        </div>
      )}
    </div>
  );
}

function InviteMaker({ onCreated }) {
  const showToast = useToast();
  const [open, setOpen] = useState(false);
  const [memberLabel, setMemberLabel] = useState("");
  const [ownerLabel, setOwnerLabel] = useState(() => { try { return localStorage.getItem(OWNER_LABEL_KEY) || ""; } catch { return ""; } });
  const [perms, setPerms] = useState(cleanPerms(PRESETS[1].perms));
  const [made, setMade] = useState(null);
  const [busy, setBusy] = useState(false);
  const create = async () => {
    if (!ownerLabel.trim()) return showToast("가족에게 보일 내 이름을 적어 주세요", "warn");
    setBusy(true);
    const { data: code, error } = await supabase.rpc("create_household_invite", { p_perms: perms, p_member_label: memberLabel.trim(), p_owner_label: ownerLabel.trim() });
    setBusy(false);
    if (error) return showToast(friendlyError(error), "warn");
    try { localStorage.setItem(OWNER_LABEL_KEY, ownerLabel.trim()); } catch { /* 무시 */ }
    setMade({ code, link: inviteLink(window.location.origin, code), label: memberLabel.trim(), perms });
    onCreated();
  };
  const copy = async (text, what) => {
    try { await navigator.clipboard.writeText(text); showToast(`${what}를 복사했어요`); } catch { showToast("복사하지 못했어요. 길게 눌러 직접 복사해 주세요", "warn"); }
  };
  const share = async () => {
    if (!navigator.share) return copy(made.link, "초대 링크");
    try { await navigator.share({ title: "Season 가계부 초대", text: `${ownerLabel}님의 가계부를 함께 볼 수 있어요. 초대 코드: ${made.code}`, url: made.link }); } catch { /* 취소 */ }
  };
  if (!open) return <button className="btn btn-sm btn-primary" onClick={() => { setOpen(true); setMade(null); }}>+ 가족 초대하기</button>;
  if (made) return (
    <div className="invite-made" style={{ border: "1px solid var(--accent)", borderRadius: 10, padding: 12, display: "grid", gap: 8 }}>
      <div style={{ fontSize: 13 }}>{made.label ? `${made.label}님에게` : "가족에게"} 이 코드를 보내 주세요 <span style={{ color: "var(--text3)" }}>(7일 동안 한 번만 쓸 수 있어요)</span></div>
      <div className="invite-code" style={{ fontSize: 26, fontWeight: 800, letterSpacing: 2, fontFamily: "ui-monospace, monospace", textAlign: "center", padding: "6px 0" }}>{made.code}</div>
      <div style={{ fontSize: 12, color: "var(--text3)", textAlign: "center" }}>{describePerms(made.perms)}</div>
      <div style={{ display: "flex", gap: 6, justifyContent: "center", flexWrap: "wrap" }}>
        <button className="btn btn-sm btn-primary" onClick={share}>링크 보내기</button>
        <button className="btn btn-sm btn-ghost" onClick={() => copy(made.code, "코드")}>코드 복사</button>
        <button className="btn btn-sm btn-ghost" onClick={() => { setOpen(false); setMade(null); }}>닫기</button>
      </div>
      <div style={{ fontSize: 11, color: "var(--text3)", lineHeight: 1.6 }}>코드는 지금만 보여요(서버에는 알아볼 수 없게 저장). 잃어버리면 새로 만들면 돼요. 가족은 Season에 로그인한 뒤 링크를 열거나 설정에서 코드를 입력하면 돼요.</div>
    </div>
  );
  return (
    <div className="invite-form" style={{ border: "1px solid var(--border)", borderRadius: 10, padding: 12, display: "grid", gap: 10 }}>
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", fontSize: 13 }}>
        <label>부를 이름 <input placeholder="예: 아내" value={memberLabel} maxLength={20} onChange={(e) => setMemberLabel(e.target.value)} style={{ width: 120, marginLeft: 4, padding: "4px 8px" }} /></label>
        <label>가족에게 보일 내 이름 <input placeholder="예: 승훈" value={ownerLabel} maxLength={20} onChange={(e) => setOwnerLabel(e.target.value)} style={{ width: 120, marginLeft: 4, padding: "4px 8px" }} /></label>
      </div>
      <PermEditor value={perms} onChange={setPerms} idPrefix="invite" />
      <div style={{ display: "flex", gap: 6 }}>
        <button className="btn btn-sm btn-primary" disabled={busy} onClick={create}>초대 코드 만들기</button>
        <button className="btn btn-sm btn-ghost" onClick={() => setOpen(false)}>취소</button>
      </div>
    </div>
  );
}

function JoinBox({ initialCode = "", onJoined }) {
  const showToast = useToast();
  const [code, setCode] = useState(initialCode);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (initialCode) setCode(initialCode); }, [initialCode]);
  const join = async () => {
    const c = normalizeInviteCode(code);
    if (c.replace(/-/g, "").length !== 10) return showToast("초대 코드 10자리를 입력해 주세요", "warn");
    setBusy(true);
    const { data, error } = await supabase.rpc("accept_household_invite", { p_code: c });
    setBusy(false);
    if (error) return showToast(friendlyError(error), "warn");
    setCode("");
    showToast(`${data?.owner_label || "대표"}님의 가계부에 참여했어요. 위쪽에서 '함께 보는 가계부'로 바꿔 볼 수 있어요`);
    onJoined(data);
  };
  return (
    <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
      <input aria-label="초대 코드" placeholder="초대 코드 (예: K7QM-2XRP-9D)" value={code} onChange={(e) => setCode(e.target.value)} onKeyDown={(e) => e.key === "Enter" && join()}
        style={{ width: 230, padding: "6px 10px", fontFamily: "ui-monospace, monospace", textTransform: "uppercase" }} />
      <button className="btn btn-sm btn-primary" disabled={busy} onClick={join}>참여하기</button>
    </div>
  );
}

function JoinedRow({ j, onLeft }) {
  const showToast = useToast();
  const [armed, setArmed] = useState(false);
  const leave = async () => {
    if (!armed) { setArmed(true); return; }
    const { error } = await supabase.from("household_members").delete().eq("owner_id", j.owner_id).eq("member_id", j.member_id);
    if (error) return showToast(friendlyError(error), "warn");
    showToast(`${j.owner_label || "대표"}님의 가계부에서 나왔어요`);
    onLeft();
  };
  return (
    <div style={{ background: "var(--surface2)", borderRadius: 10, padding: "10px 12px", display: "flex", justifyContent: "space-between", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
      <div><strong>{j.owner_label || "대표"}님의 가계부</strong><div style={{ fontSize: 12, color: "var(--text3)", marginTop: 2 }}>내 권한: {describePerms(j.perms)}</div></div>
      <button className="btn btn-sm btn-ghost" style={armed ? { color: "var(--red)", borderColor: "var(--red)" } : undefined} onClick={leave}>{armed ? "정말 나가기" : "나가기"}</button>
    </div>
  );
}

export default function HouseholdSettings({ session, pendingJoin = "", onJoined }) {
  const hh = useHousehold(session);
  const showToast = useToast();
  const loggedIn = !!session?.user;
  const changed = () => { hh.refresh(); notifyHouseholdChanged(); };
  const cancelInvite = async (inv) => {
    const { error } = await supabase.from("household_invites").delete().eq("code_hash", inv.code_hash);
    if (error) return showToast(friendlyError(error), "warn");
    showToast("초대를 지웠어요. 그 코드로는 이제 참여할 수 없어요");
    hh.refresh();
  };
  return (
    <div className="card household-card" style={{ padding: 16, marginTop: 16 }}>
      <div className="card-title" style={{ marginBottom: 6 }}>👪 가족과 함께 보기</div>
      <div style={{ fontSize: 13, color: "var(--text2)", lineHeight: 1.6, marginBottom: 12 }}>
        가족을 초대해서 내 가계부를 함께 볼 수 있어요. <b>무엇을 볼 수 있고, 입력까지 할 수 있는지는 내가 정해요.</b> 가족도 자기 가계부는 따로 쓰고, 위쪽에서 바꿔 가며 봐요.
      </div>
      {!loggedIn ? (
        <div style={{ fontSize: 13, color: "var(--text3)" }}>로그인하면 사용할 수 있어요.</div>
      ) : (
        <div style={{ display: "grid", gap: 16 }}>
          <section>
            <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 6 }}>내 가계부를 함께 보는 가족 {hh.owned.length ? `${hh.owned.length}명` : ""}</div>
            <div style={{ display: "grid", gap: 8 }}>
              {hh.owned.map((m) => <MemberRow key={m.member_id} m={m} onSaved={changed} />)}
              {!hh.owned.length && <div style={{ fontSize: 12, color: "var(--text3)" }}>아직 없어요.</div>}
              <InviteMaker onCreated={hh.refresh} />
              {hh.invites.length > 0 && (
                <div style={{ fontSize: 12, color: "var(--text3)" }}>
                  아직 쓰지 않은 초대
                  {hh.invites.map((inv) => (
                    <div key={inv.code_hash} className="household-invite" style={{ display: "flex", justifyContent: "space-between", gap: 8, alignItems: "center", padding: "4px 0" }}>
                      <span>{inv.member_label || "가족"} · {presetLabel(inv.perms)} · {dateKo(inv.expires_at)}까지</span>
                      <button className="btn btn-sm btn-ghost" onClick={() => cancelInvite(inv)}>지우기</button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>
          <section>
            <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 6 }}>내가 참여한 가계부</div>
            <div style={{ display: "grid", gap: 8 }}>
              {hh.joined.map((j) => <JoinedRow key={j.owner_id} j={j} onLeft={changed} />)}
              <JoinBox initialCode={pendingJoin} onJoined={(d) => { changed(); onJoined?.(d); }} />
            </div>
          </section>
          {hh.error && <div style={{ fontSize: 12, color: "var(--red)" }}>{hh.error}</div>}
        </div>
      )}
    </div>
  );
}
