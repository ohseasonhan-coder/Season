// AssetsTab — seasonCore.jsx에서 분리 (탭 화면과 이 탭에서만 쓰는 도우미)
import React, { useState } from "react";
import {
  Field,
  fmt,
  n,
  uid,
  useToast,
} from "../seasonCore.jsx";

// ─── Assets Tab ───────────────────────────────────────────────────────────────
function AssetsTab({ data, update }) {
  const showToast = useToast();

  const empty={id:"",kind:"자산",category:"은행예금",name:"",current:"",previous:"",includeInEmergency:false,note:""};
  const [form,setForm]=useState(empty);
  const save=()=>{
    if(!form.name) return showToast('이름을 입력하세요.', 'warn');
    update(d=>{
      const row={...form,current:n(form.current),previous:n(form.previous),id:form.id||uid()};
      const assets=form.id?d.assets.map(a=>a.id===form.id?row:a):[...d.assets,row];
      return {...d,assets};
    });
    setForm(empty);
  };
  const net=data.assets.filter(a=>a.kind==="자산").reduce((s,a)=>s+n(a.current),0)-data.assets.filter(a=>a.kind==="부채").reduce((s,a)=>s+n(a.current),0);
  return (
    <div className="stack">
      <div className="card">
        <h3>자산·부채 입력</h3>
        <div className="form-grid">
          <Field label="구분"><select value={form.kind} onChange={e=>setForm({...form,kind:e.target.value})}><option>자산</option><option>부채</option></select></Field>
          <Field label="카테고리"><input value={form.category} onChange={e=>setForm({...form,category:e.target.value})}/></Field>
          <Field label="이름"><input value={form.name} onChange={e=>setForm({...form,name:e.target.value})}/></Field>
          <Field label="현재 잔고"><input value={form.current} onChange={e=>setForm({...form,current:e.target.value})}/></Field>
          <Field label="전월 잔고"><input value={form.previous} onChange={e=>setForm({...form,previous:e.target.value})}/></Field>
          <Field label="비상금 포함">
            <select value={String(form.includeInEmergency)} onChange={e=>setForm({...form,includeInEmergency:e.target.value==="true"})}>
              <option value="false">아니오</option><option value="true">예</option>
            </select>
          </Field>
          <Field label="비고"><input value={form.note} onChange={e=>setForm({...form,note:e.target.value})}/></Field>
        </div>
        <div className="form-actions">
          <button className="btn btn-primary" onClick={save}>저장</button>
          <button className="btn btn-ghost" onClick={()=>setForm(empty)}>초기화</button>
          <span style={{fontSize:13,color:"var(--text3)"}}>순자산: <strong style={{color:"var(--text)"}}>{fmt(net)}원</strong></span>
        </div>
      </div>
      <div className="card">
        <h3>자산·부채 목록</h3>
        <div className="table-wrap">
          <table>
            <thead><tr><th>구분</th><th>카테고리</th><th>이름</th><th className="td-right">현재</th><th className="td-right">전월</th><th className="td-right">증감</th><th>비상금</th><th>작업</th></tr></thead>
            <tbody>
              {data.assets.map(a=>(
                <tr key={a.id}>
                  <td><span className={`badge ${a.kind==="자산"?"badge-accent":"badge-red"}`}>{a.kind}</span></td>
                  <td>{a.category}</td><td className="td-name">{a.name}</td>
                  <td className="td-right td-mono">{fmt(a.current)}</td>
                  <td className="td-right td-mono">{fmt(a.previous)}</td>
                  <td className={`td-right td-mono ${n(a.current)-n(a.previous)>=0?"text-green":"text-red"}`}>{fmt(n(a.current)-n(a.previous))}</td>
                  <td>{a.includeInEmergency?<span className="badge badge-green">예</span>:"-"}</td>
                  <td><div className="row"><button className="btn btn-sm btn-ghost" onClick={()=>setForm({...a})}>수정</button><button className="btn btn-sm btn-danger" onClick={()=>update(d=>({...d,assets:d.assets.filter(x=>x.id!==a.id)}))}>삭제</button></div></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

export { AssetsTab };
