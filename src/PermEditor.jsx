// 가족 권한 고르기: 프리셋 4개 + 세부 조정(거래 단계·항목별 켜고 끄기)
import React, { useState } from "react";
import { PRESETS, TX_LEVELS, SECTIONS, cleanPerms, presetOf, setPerm, describePerms } from "./household.js";

export default function PermEditor({ value, onChange, idPrefix = "perm" }) {
  const perms = cleanPerms(value);
  const preset = presetOf(perms);
  const [detail, setDetail] = useState(preset === "custom");
  return (
    <div className="perm-editor">
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 6 }}>
        {PRESETS.map((p) => (
          <button key={p.key} type="button" onClick={() => onChange(cleanPerms(p.perms))} aria-pressed={preset === p.key}
            className={`btn btn-sm ${preset === p.key ? "btn-primary" : "btn-ghost"}`} style={{ textAlign: "left", height: "auto", padding: "8px 10px", lineHeight: 1.35, display: "block" }}>
            <div style={{ fontWeight: 700 }}>{p.label}</div>
            <div style={{ fontSize: 11, opacity: 0.8, fontWeight: 400 }}>{p.desc}</div>
          </button>
        ))}
      </div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 8, gap: 8, flexWrap: "wrap" }}>
        <span style={{ fontSize: 12, color: "var(--text2)" }}>{preset === "custom" ? "직접 설정 · " : ""}{describePerms(perms)}</span>
        <button type="button" className="btn btn-sm btn-ghost" onClick={() => setDetail(!detail)} aria-expanded={detail}>{detail ? "세부 조정 닫기" : "세부 조정"}</button>
      </div>
      {detail && (
        <div style={{ marginTop: 8, padding: "10px 12px", background: "var(--surface2)", borderRadius: 10, display: "grid", gap: 10 }}>
          <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
            <legend style={{ fontSize: 12, fontWeight: 700, marginBottom: 4 }}>거래</legend>
            {TX_LEVELS.map((l) => (
              <label key={l.key} style={{ display: "flex", gap: 8, alignItems: "flex-start", fontSize: 13, padding: "3px 0", cursor: "pointer" }}>
                <input type="radio" name={`${idPrefix}-tx`} checked={perms.tx === l.key} onChange={() => onChange(setPerm(perms, "tx", l.key))} style={{ width: 16, height: 16, marginTop: 2, flex: "none" }} />
                <span><b>{l.label}</b> <span style={{ color: "var(--text3)", fontSize: 12 }}>— {l.hint}</span></span>
              </label>
            ))}
          </fieldset>
          <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
            <legend style={{ fontSize: 12, fontWeight: 700, marginBottom: 4 }}>함께 볼 항목</legend>
            {SECTIONS.map((s) => {
              const off = s.needsTx && perms.tx === "summary";
              return (
                <label key={s.key} style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 13, padding: "3px 0", cursor: off ? "not-allowed" : "pointer", opacity: off ? 0.5 : 1 }}>
                  <input type="checkbox" disabled={off} checked={!!perms[s.key]} onChange={(e) => onChange(setPerm(perms, s.key, e.target.checked))} style={{ width: 16, height: 16, flex: "none" }} />
                  <span>{s.label}{off ? <span style={{ color: "var(--text3)", fontSize: 12 }}> — 거래 보기 이상일 때만</span> : null}</span>
                </label>
              );
            })}
          </fieldset>
          <div style={{ fontSize: 11, color: "var(--text3)", lineHeight: 1.6 }}>문자 연동, 알림 설정, 분류 학습, 계좌 잔액·메모는 어떤 권한에서도 공유되지 않아요.</div>
        </div>
      )}
    </div>
  );
}
