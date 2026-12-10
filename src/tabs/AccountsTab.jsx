// AccountsTab — seasonCore.jsx에서 분리 (탭 화면과 이 탭에서만 쓰는 도우미)
import { defaultCycleStart } from "../cardBill.js";
import React, { useState } from "react";
import {
  Field,
  uid,
  useToast,
} from "../seasonCore.jsx";

// ─── Accounts Tab ─────────────────────────────────────────────────────────────
function AccountsTab({ data, update }) {
  const showToast = useToast();

  const empty={id:"",name:"",type:"은행",institution:"",currency:"KRW",owner:"본인",active:true,defaultIn:false,note:""};
  const [form,setForm]=useState(empty);
  const save=()=>{
    if(!form.name) return showToast('계좌명을 입력하세요.', 'warn');
    update(d=>{
      const row={...form,id:form.id||uid()};
      const accounts=form.id?d.accounts.map(a=>a.id===form.id?row:a):[...d.accounts,row];
      return {...d,accounts};
    });
    setForm(empty);
  };
  return (
    <div className="stack">
      <div className="card">
        <h3>계좌 등록</h3>
        <div className="form-grid">
          <Field label="계좌명"><input value={form.name} onChange={e=>setForm({...form,name:e.target.value})}/></Field>
          <Field label="유형">
            <select value={form.type} onChange={e=>setForm({...form,type:e.target.value})}>
              <option>은행</option><option>증권</option><option>연금</option><option>현금</option><option>카드</option><option>대출</option><option>기타</option>
            </select>
          </Field>
          <Field label="기관명"><input value={form.institution} onChange={e=>setForm({...form,institution:e.target.value})}/></Field>
          <Field label="통화"><input value={form.currency} onChange={e=>setForm({...form,currency:e.target.value})}/></Field>
          <Field label="소유자"><input value={form.owner} onChange={e=>setForm({...form,owner:e.target.value})}/></Field>
          <Field label="활성">
            <select value={String(form.active)} onChange={e=>setForm({...form,active:e.target.value==="true"})}>
              <option value="true">활성</option><option value="false">비활성</option>
            </select>
          </Field>
          <Field label="기본 입금계좌">
            <select value={String(form.defaultIn)} onChange={e=>setForm({...form,defaultIn:e.target.value==="true"})}>
              <option value="false">아니오</option><option value="true">예</option>
            </select>
          </Field>
          {form.type==="카드"&&<>
            <Field label="결제일">
              <select value={form.payDay??""} onChange={e=>{const v=e.target.value===""?"":Number(e.target.value);setForm({...form,payDay:v,cycleStart:v?defaultCycleStart(v):undefined});}}>
                <option value="">모름</option><option value={0}>없음(체크카드)</option>
                {Array.from({length:27},(_,i)=>i+1).map(d=><option key={d} value={d}>{d}일</option>)}
              </select>
            </Field>
            {Number(form.payDay)>0&&<Field label="이용기간 시작일">
              <select value={form.cycleStart||defaultCycleStart(form.payDay)} onChange={e=>setForm({...form,cycleStart:Number(e.target.value)})}>
                {Array.from({length:31},(_,i)=>i+1).map(d=><option key={d} value={d}>{d}일</option>)}
              </select>
            </Field>}
          </>}
          <Field label="비고"><input value={form.note} onChange={e=>setForm({...form,note:e.target.value})}/></Field>
        </div>
        <div className="form-actions">
          <button className="btn btn-primary" onClick={save}>저장</button>
          <button className="btn btn-ghost" onClick={()=>setForm(empty)}>초기화</button>
        </div>
      </div>
      <div className="card">
        <h3>계좌 목록</h3>
        <div className="table-wrap">
          <table>
            <thead><tr><th>계좌명</th><th>유형</th><th>기관</th><th>통화</th><th>소유자</th><th>활성</th><th>기본입금</th><th>작업</th></tr></thead>
            <tbody>
              {data.accounts.map(a=>(
                <tr key={a.id}>
                  <td className="td-name">{a.name}</td><td>{a.type}</td><td>{a.institution}</td><td>{a.currency}</td><td>{a.owner}</td>
                  <td>{a.active?<span className="badge badge-green">활성</span>:<span className="badge badge-muted">비활성</span>}</td>
                  <td>{a.defaultIn?<span className="badge badge-accent">예</span>:"-"}</td>
                  <td><div className="row"><button className="btn btn-sm btn-ghost" onClick={()=>setForm({...a})}>수정</button><button className="btn btn-sm btn-danger" onClick={()=>update(d=>({...d,accounts:d.accounts.filter(x=>x.id!==a.id)}))}>삭제</button></div></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

export { AccountsTab };
