// CFO 실행 화면 조각 (흐름 띠·결정 대시보드·실행 입력 창·되돌리기) — DashboardTab.jsx에서 분리
import React, { useState, useEffect, useRef, useMemo } from "react";
import { calcCFOScoreFromMetrics, normalizeCurrency, getIsaUsedThisYear } from "../finance.js";
import {
  AICoachPanel,
  GoalGauge,
  KpiCard,
  NaturalInsightCard,
  buildIntegratedCoach,
  clamp,
  fmt,
  fmtPct,
  migrateData,
  monthOf,
  n,
  thisMonthISO,
  todayISO,
  uid,
  useToast,
} from "../seasonCore.jsx";
import { getAccountByKeyword, validateTransactionRows, buildSplitTransactions, QuickAddModal } from "./QuickAddModal.jsx";

import { AnimatedScoreBar } from "./dashboardCharts.jsx";
import { applyCFOActionToData, buildCFOActionPreview, buildCFOExecutionVerification, buildCFOInvestmentAllocation, buildNextCFOFlowAction, defaultCFOActionForm, getCFOActionRuleKey, getCFOExecutionDuplicateInfo } from "./cfoEngine.jsx";

function CFOFlowStrip({ currentAction, nextAction, completedAction }) {
  return (
    <div className="cfo-flow-strip">
      <div className={`cfo-flow-step ${completedAction ? "done" : ""}`}>
        <div className="cfo-flow-no">{completedAction ? "✓" : (currentAction?.flowStepNumber || 1)}</div>
        <div className="cfo-flow-copy">
          <span>{completedAction ? "완료한 행동" : "현재 단계"}</span>
          <strong>{completedAction?.title || currentAction?.title || "현재 행동"}</strong>
          <p>{completedAction ? "입력한 금액 기준으로 반영 완료" : (currentAction?.flowNextLabel || "실행 후 다음 단계로 이동")}</p>
        </div>
      </div>
      <div className="cfo-flow-arrow">→</div>
      <div className="cfo-flow-step">
        <div className="cfo-flow-no">{nextAction?.flowStepNumber || ((currentAction?.flowStepNumber || 1) + 1)}</div>
        <div className="cfo-flow-copy">
          <span>다음 예정 행동</span>
          <strong>{nextAction?.title || "실행 후 자동 계산"}</strong>
          <p>{nextAction?.desc || "이번 실행 결과를 반영한 뒤 다음 행동을 보여줍니다."}</p>
        </div>
      </div>
    </div>
  );
}

function CountUpNumber({ value, duration=650 }) {
  const [display, setDisplay] = useState(0);
  useEffect(()=>{
    const end = Math.round(n(value));
    let frame = 0;
    const frames = Math.max(Math.round(duration / 16), 1);
    const timer = setInterval(()=>{
      frame += 1;
      const progress = 1 - Math.pow(1 - frame / frames, 3);
      setDisplay(Math.round(end * progress));
      if (frame >= frames) {
        setDisplay(end);
        clearInterval(timer);
      }
    }, 16);
    return ()=>clearInterval(timer);
  }, [value, duration]);
  return <>{display}</>;
}

function CFODecisionDashboard({ model, data, onExecuteAction, onUndoAction, undoState, onRollbackHistory }) {
  if (!model) return null;
  const [executedAction, setExecutedAction] = useState(null);
  const [pendingAction, setPendingAction] = useState(null);
  const [showWhy, setShowWhy] = useState(false);
  const [showMoreActions, setShowMoreActions] = useState(false);
  const [flowNextAction, setFlowNextAction] = useState(null);
  const [flowCompletedAction, setFlowCompletedAction] = useState(null);

  const priorityLabel = { high:"최우선", mid:"중요", low:"관리" };
  const baseTopAction = model.actions?.[0];
  const topAction = flowNextAction || baseTopAction;
  const otherActions = (model.actions || []).filter(a => getCFOActionRuleKey(a) !== getCFOActionRuleKey(topAction)).slice(0, 3);
  const cfoHistory = Array.isArray(data?.cfoActionHistory) ? data.cfoActionHistory.slice(0, 8) : [];
  const mainReason = model.scoreLosses?.[0];
  const statusEmoji = model.tone === "green" ? "🟢" : model.tone === "accent" ? "🔵" : model.tone === "amber" ? "🟡" : "🔴";
  const toneClass = model.tone === "green" ? "ok" : model.tone === "accent" ? "info" : model.tone === "amber" ? "warn" : "danger";

  const headline = model.status === "위험"
    ? "지금은 투자보다 재무 안전장치가 먼저입니다"
    : model.status === "주의 필요"
      ? "지금은 현금흐름을 먼저 정리해야 합니다"
      : model.status === "양호"
        ? "좋은 흐름입니다. 낮은 항목만 보강하세요"
        : "현재 재무 구조는 안정권입니다";

  const handleConfirmExecute = (action, form) => {
    if (!action) return;
    const preview = buildCFOActionPreview(model, action, form);
    const currentData = model.sourceData || data;
    const simulatedAfter = applyCFOActionToData(currentData, action, { ...form, forceRun:true, __previewOnly:true });
    const nextAction = buildNextCFOFlowAction(simulatedAfter, action);
    onExecuteAction?.(action, form);
    setExecutedAction({
      id: uid(),
      title: action.title,
      preview,
      nextAction,
      executedAt: new Date().toLocaleString("ko-KR"),
    });
    setFlowCompletedAction(action);
    setFlowNextAction(nextAction);
    setPendingAction(null);
  };

  const topPreview = topAction ? buildCFOActionPreview(model, topAction) : null;
  const previewNextAction = flowNextAction || (topAction ? buildNextCFOFlowAction(model.sourceData || data, null) : null);

  return (
    <section className={`cfo-app-screen ${toneClass}`}>
      <div className="cfo-app-status-card">
        <div className="cfo-app-status-left">
          <span className="cfo-app-kicker">이번 달 재무 현황 참고</span>
          <h2>재무 상태: {model.status} {statusEmoji}</h2>
          <p>{headline}</p>
        </div>

        <div className="cfo-app-score-card">
          <div className="cfo-app-score">
            <CountUpNumber value={model.totalScore} />
            <span>/100</span>
          </div>
          <AnimatedScoreBar value={model.totalScore} />
        </div>
      </div>

      <div className="cfo-app-conclusion">
        <span>핵심 결론</span>
        <strong>{headline}</strong>
        <p>{mainReason ? `${mainReason.label}에서 ${mainReason.lost}점 감점되었습니다. ${mainReason.reason}` : "현재 입력된 데이터 기준으로 큰 감점 요인이 없습니다."}</p>
      </div>

      {topAction ? (
        <div className="cfo-app-action-card">
          <div className="cfo-app-action-main">
            <div className="cfo-app-action-badge">1</div>
            <div className="cfo-app-action-copy">
              <div className="row-between">
                <span className="cfo-app-section-label">이번 달 점검 항목 (참고)</span>
                <span className={`badge ${topAction.priority==="high"?"badge-red":topAction.priority==="mid"?"badge-amber":"badge-accent"}`}>
                  {priorityLabel[topAction.priority] || "관리"}
                </span>
              </div>
              <h3>{topAction.title}</h3>
              <p>{topAction.desc}</p>
            </div>
          </div>

          <CFOFlowStrip currentAction={topAction} nextAction={previewNextAction} completedAction={flowCompletedAction} />

          <div className="cfo-app-preview-strip">
            <div>
              <span>현재</span>
              <strong>{topPreview?.currentScore ?? model.totalScore}</strong>
            </div>
            <em>→</em>
            <div>
              <span>예상</span>
              <strong className="after">{topPreview?.nextScore ?? model.totalScore}</strong>
            </div>
            <div className="cfo-app-preview-note">
              +{topAction.expectedScore || 0}점 개선 예상
            </div>
          </div>

          <button className="cfo-app-primary-btn" onClick={()=>setPendingAction(topAction)}>
            {flowNextAction ? "다음 항목 확인하기" : "입력값 기록하기"}
          </button>
        </div>
      ) : (
        <div className="card empty">추천 행동이 없습니다.</div>
      )}

      {executedAction && (
        <div className="cfo-app-result-card">
          <div className="cfo-app-result-icon">✓</div>
          <div>
            <strong>입력 완료</strong>
            <p>{executedAction.title}</p>
            <span>{executedAction.preview.currentScore} → {executedAction.preview.nextScore} 예상</span>
          </div>
        </div>
      )}

      {executedAction?.nextAction && (
        <div className="cfo-next-action-panel">
          <div>
            <small>NEXT ACTION</small>
            <strong>{executedAction.nextAction.title}</strong>
            <p>{executedAction.nextAction.desc}</p>
          </div>
          <button className="btn btn-success" onClick={()=>setPendingAction(executedAction.nextAction)}>
            확인하기
          </button>
        </div>
      )}

      <div className="cfo-app-accordion">
        <button onClick={()=>setShowWhy(v=>!v)}>
          왜 이걸 추천했나요? <span>{showWhy ? "접기" : "보기"}</span>
        </button>
        {showWhy && (
          <div className="cfo-app-accordion-body">
            <div className="cfo-app-score-grid">
              {(model.scoreItems || []).map((item, idx)=>{
                const rate = item.max > 0 ? item.score / item.max * 100 : 0;
                const color = rate >= 80 ? "var(--green)" : rate >= 55 ? "var(--accent)" : rate >= 35 ? "var(--amber)" : "var(--red)";
                return (
                  <div key={idx} className="cfo-app-score-item">
                    <div className="row-between">
                      <b>{item.label}</b>
                      <span style={{color}}>{item.score}/{item.max}</span>
                    </div>
                    <div className="progress"><div className="progress-fill" style={{width:`${clamp(rate,0,100)}%`,background:color}} /></div>
                    <p>{item.reason}</p>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        <button onClick={()=>setShowMoreActions(v=>!v)}>
          다른 행동 보기 <span>{showMoreActions ? "접기" : "보기"}</span>
        </button>
        {showMoreActions && showMoreActions !== "history" && (
          <div className="cfo-app-accordion-body">
            {otherActions.length ? otherActions.map((a, i)=>(
              <div key={i} className="cfo-app-secondary-action">
                <div>
                  <strong>{a.title}</strong>
                  <p>{a.desc}</p>
                </div>
                <button className="btn btn-ghost btn-sm" onClick={()=>setPendingAction(a)}>실행</button>
              </div>
            )) : <div className="empty">추가 행동이 없습니다.</div>}
          </div>
        )}

        <button onClick={()=>setShowMoreActions(v=>v === "history" ? false : "history")}>
          실행 기록 보기 <span>{showMoreActions === "history" ? "접기" : "보기"}</span>
        </button>
        {showMoreActions === "history" && (
          <div className="cfo-app-accordion-body">
            <CFOExecutionHistoryPanel history={cfoHistory} onRollback={onRollbackHistory} />
          </div>
        )}

      </div>

      {pendingAction && (
        <CFOActionInputModal
          action={pendingAction}
          model={model}
          data={model.sourceData}
          onClose={()=>setPendingAction(null)}
          onConfirm={(form)=>handleConfirmExecute(pendingAction, form)}
        />
      )}

      {undoState?.available && (
        <CFOUndoToast title={undoState.title} onUndo={onUndoAction} />
      )}
    </section>
  );
}

function CFOExecutionHistoryPanel({ history=[], onRollback }) {
  if (!history.length) return <div className="empty">아직 CFO 실행 기록이 없습니다.</div>;
  return (
    <div className="cfo-history-panel">
      <div className="cfo-history-head">
        <strong>최근 CFO 실행 기록</strong>
        <span>개별 실행만 되돌릴 수 있습니다</span>
      </div>
      <div className="cfo-history-list">
        {history.map((h)=>{
          const amount = n(h.actualDepositAmount ?? h.amount);
          const dateLabel = h.executedDate || (h.executedAt ? String(h.executedAt).slice(0,10) : "-");
          return (
            <div className="cfo-history-item" key={h.id || h.executionId || h.executionKey}>
              <div>
                <h4>{h.title || "CFO 실행"}</h4>
                <p>{dateLabel} · {h.fromAccount || "출금계좌"} → {h.toAccount || "반영계좌"}</p>
                <div className="cfo-history-tags">
                  <span className="cfo-history-tag">{h.kind || "action"}</span>
                  <span className="cfo-history-tag">{fmt(amount)}원</span>
                  {h.forcedDuplicate ? <span className="cfo-history-tag">강제 재실행</span> : null}
                  {h.executionMonth ? <span className="cfo-history-tag">{h.executionMonth}</span> : null}
                </div>
              </div>
              <button className="cfo-history-rollback" onClick={()=>onRollback?.(h.id || h.executionId)}>
                이 실행 되돌리기
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function CFOActionInputModal({ action, model, data, onClose, onConfirm }) {
  const [form, setForm] = useState(()=>defaultCFOActionForm({ action, model, data }));
  const preview = buildCFOActionPreview(model, action, form);
  const duplicateInfo = getCFOExecutionDuplicateInfo(data, action, form);
  const verification = buildCFOExecutionVerification(data, action, form);
  const accounts = (data?.accounts || []).filter(a=>a.active);
  const updateForm = (patch) => setForm(prev=>({ ...prev, ...patch }));
  const isCompound = form.kind === "compound";
  const actualTotal = isCompound ? n(form.emergencyAmount) + n(form.isaAmount) : n(form.kind === "investment" ? (form.actualDepositAmount ?? form.amount) : form.amount);
  const amountLabel = form.kind === "budget" ? "절감 목표 금액" : form.kind === "investment" ? "실제 ISA 입금/투자금액" : form.kind === "emergency" ? "비상금 이체 금액" : "실제 실행금액";
  const confirmLabel = isCompound ? "비상금·ISA 분리 반영" : form.kind === "budget" ? "예산에 반영" : form.kind === "investment" ? "자산까지 자동 반영" : form.kind === "emergency" ? "거래내역에 비상금 반영" : "입력 반영";
  const amountError = form.kind !== "memo" && actualTotal <= 0;
  const accountError = isCompound
    ? (!form.fromAccount || (n(form.emergencyAmount) > 0 && !form.emergencyAccount) || (n(form.isaAmount) > 0 && !form.investmentAccount))
    : ["emergency","investment"].includes(form.kind) && (!form.fromAccount || !form.toAccount);

  return (
    <div className="apple-cfo-modal-overlay" role="dialog" aria-modal="true">
      <div className="apple-cfo-modal cfo-input-modal">
        <div className="apple-cfo-modal-handle" />
        <div className="apple-cfo-modal-head">
          <div>
            <span>실행 전 입력</span>
            <h3>{action.title}</h3>
          </div>
          <button className="apple-cfo-close" onClick={onClose}>×</button>
        </div>

        <p className="apple-cfo-modal-desc">{action.desc}</p>

        <div className="cfo-input-preview cfo-input-preview-live">
          <div>
            <small>반영 위치</small>
            <b>{isCompound ? "비상금계좌 + ISA + 포트폴리오" : form.kind === "budget" ? "예산/지출 관리" : form.kind === "investment" ? "거래내역 + 포트폴리오 + 현금자산" : form.kind === "emergency" ? "거래내역 + 비상금 목표" : "CFO 실행 기록"}</b>
          </div>
          <div>
            <small>예상 점수</small>
            <b>{preview.currentScore} → {preview.nextScore}</b>
          </div>
          <div className="cfo-live-wide">
            <small>입력값 반영 결과</small>
            <b>{preview.after}</b>
            <em>{preview.effect}</em>
          </div>
          {isCompound && n(form.isaAmount) > 0 && (
            <div className="cfo-live-wide">
              <small>ISA 투자 배분</small>
              <b>{buildCFOInvestmentAllocation(form.isaAmount).map(a=>`${a.name} ${fmt(a.buyAmount)}원`).join(" / ")}</b>
              <em>출금계좌에서 총 {fmt(n(form.emergencyAmount)+n(form.isaAmount))}원 차감 → 비상금 {fmt(form.emergencyAmount)}원 / ISA {fmt(form.isaAmount)}원 분리 반영</em>
            </div>
          )}
          {form.kind === "investment" && n(form.actualDepositAmount ?? form.amount) > 0 && (
            <div className="cfo-live-wide">
              <small>목표비중 부족분</small>
              <b>{buildCFOInvestmentAllocation(form.actualDepositAmount ?? form.amount).map(a=>`${a.name} ${fmt(a.buyAmount)}원`).join(" / ")}</b>
              <em>현금성 자산 차감 → ISA 계좌금액 증가 → 포트폴리오 수량/평균단가 증가 → 거래내역 2건 기록</em>
            </div>
          )}
        </div>

        <div className="cfo-input-grid">
          <div className="field">
            <label>날짜</label>
            <input type="date" value={form.date} onChange={(e)=>updateForm({date:e.target.value})} />
          </div>

          {isCompound && (
            <>
              <div className="field">
                <label>CFO 추천 총액</label>
                <input type="number" value={form.recommendedAmount ?? actualTotal} onChange={(e)=>updateForm({recommendedAmount:e.target.value})} placeholder="추천 총액" />
                <div className="field-hint">추천값은 참고용입니다. 아래 비상금/ISA 금액이 실제 반영 기준입니다.</div>
              </div>
              <div className={`field ${n(form.emergencyAmount) < 0 ? "field-has-error" : ""}`}>
                <label>비상금 저축금액</label>
                <input type="number" value={form.emergencyAmount} onChange={(e)=>updateForm({emergencyAmount:e.target.value})} placeholder="비상금으로 따로 넣을 금액" />
              </div>
              <div className={`field ${n(form.isaAmount) < 0 ? "field-has-error" : ""}`}>
                <label>ISA 입금/투자금액</label>
                <input type="number" value={form.isaAmount} onChange={(e)=>updateForm({isaAmount:e.target.value, actualDepositAmount:e.target.value})} placeholder="ISA에 따로 넣을 금액" />
              </div>
              <div className={`field ${accountError ? "field-has-error" : ""}`}>
                <label>출금계좌</label>
                <select value={form.fromAccount} onChange={(e)=>updateForm({fromAccount:e.target.value})}>
                  <option value="">선택</option>
                  {accounts.map(a=><option key={a.id} value={a.name}>{a.name}</option>)}
                </select>
              </div>
              <div className={`field ${accountError ? "field-has-error" : ""}`}>
                <label>비상금 입금계좌</label>
                <select value={form.emergencyAccount} onChange={(e)=>updateForm({emergencyAccount:e.target.value})}>
                  <option value="">선택</option>
                  {accounts.map(a=><option key={a.id} value={a.name}>{a.name}</option>)}
                </select>
              </div>
              <div className={`field ${accountError ? "field-has-error" : ""}`}>
                <label>ISA 투자계좌</label>
                <select value={form.investmentAccount} onChange={(e)=>updateForm({investmentAccount:e.target.value, toAccount:e.target.value})}>
                  <option value="">선택</option>
                  {accounts.map(a=><option key={a.id} value={a.name}>{a.name}</option>)}
                </select>
              </div>
            </>
          )}

          {!isCompound && form.kind === "investment" && (
            <>
              <div className="field">
                <label>CFO 추천금액</label>
                <input type="number" value={form.recommendedAmount ?? form.amount} onChange={(e)=>updateForm({recommendedAmount:e.target.value})} placeholder="추천 금액" />
                <div className="field-hint">추천금액도 수정 가능하지만, 실제 반영은 아래 실제 입금/투자금액을 기준으로 처리됩니다.</div>
              </div>
              <div className={`field ${amountError ? "field-has-error" : ""}`}>
                <label>실제 ISA 입금/투자금액</label>
                <input type="number" value={form.actualDepositAmount ?? form.amount} onChange={(e)=>updateForm({actualDepositAmount:e.target.value, amount:e.target.value})} placeholder="실제로 ISA에 넣을 금액을 입력" />
                <div className="field-hint">이 금액을 기준으로 점수·검증·거래내역·ISA 계좌금액·포트폴리오가 다시 계산됩니다.</div>
              </div>
            </>
          )}

          {!isCompound && form.kind !== "investment" && (
            <>
              <div className="field">
                <label>CFO 추천금액</label>
                <input type="number" value={form.recommendedAmount ?? form.amount} onChange={(e)=>updateForm({recommendedAmount:e.target.value})} placeholder="추천 금액" />
                <div className="field-hint">추천금액은 참고용입니다. 실제 반영은 아래 실제 실행금액 기준으로 처리됩니다.</div>
              </div>
              <div className={`field ${amountError ? "field-has-error" : ""}`}>
                <label>{form.kind === "memo" ? "실제 실행금액" : amountLabel}</label>
                <input type="number" value={form.amount} onChange={(e)=>updateForm({amount:e.target.value, actualDepositAmount:e.target.value})} placeholder="실제로 반영할 금액" />
              </div>
            </>
          )}

          {!isCompound && ["emergency","investment"].includes(form.kind) && (
            <>
              <div className={`field ${accountError ? "field-has-error" : ""}`}>
                <label>출금계좌</label>
                <select value={form.fromAccount} onChange={(e)=>updateForm({fromAccount:e.target.value})}>
                  <option value="">선택</option>
                  {accounts.map(a=><option key={a.id} value={a.name}>{a.name}</option>)}
                </select>
              </div>
              <div className={`field ${accountError ? "field-has-error" : ""}`}>
                <label>{form.kind === "investment" ? "투자계좌" : "입금계좌"}</label>
                <select value={form.toAccount} onChange={(e)=>updateForm({toAccount:e.target.value})}>
                  <option value="">선택</option>
                  {accounts.map(a=><option key={a.id} value={a.name}>{a.name}</option>)}
                </select>
              </div>
            </>
          )}

          {form.kind === "budget" && (
            <>
              <div className="field">
                <label>절감 항목</label>
                <select value={form.budgetCategory} onChange={(e)=>updateForm({budgetCategory:e.target.value})}>
                  {(data?.budgets || []).map(b=><option key={b.id} value={b.cat1}>{b.cat1}</option>)}
                </select>
              </div>
              <div className="field">
                <label>적용 방식</label>
                <select value={form.applyScope} onChange={(e)=>updateForm({applyScope:e.target.value})}>
                  <option value="이번 달">이번 달 예산만 줄이기</option>
                  <option value="다음 달부터">다음 달부터 기준 예산 줄이기</option>
                </select>
              </div>
            </>
          )}

          <div className="field cfo-input-full">
            <label>메모</label>
            <input value={form.memo} onChange={(e)=>updateForm({memo:e.target.value})} placeholder="메모 입력" />
          </div>
        </div>

        <div className="cfo-verification-panel">
          <div className="row-between">
            <div>
              <strong>실행 검증</strong>
              <p>버튼을 누르면 아래 항목이 동시에 바뀝니다.</p>
            </div>
            <span className={`badge ${duplicateInfo.isDuplicate ? "badge-amber" : "badge-green"}`}>{duplicateInfo.isDuplicate ? "중복 감지" : "실행 가능"}</span>
          </div>
          <div className="cfo-verification-grid">
            {verification.rows.map((row)=> (
              <div className="cfo-verification-row" key={row.label}>
                <span>{row.label}</span>
                <b>{row.before}</b>
                <em>→</em>
                <b>{row.after}</b>
              </div>
            ))}
          </div>
          {duplicateInfo.isDuplicate && (
            <div className="alert alert-warn" style={{marginTop:12}}>
              {duplicateInfo.message}
              <label className="cfo-force-run">
                <input type="checkbox" checked={!!form.forceRun} onChange={(e)=>updateForm({forceRun:e.target.checked})} />
                그래도 이번 달에 한 번 더 반영하기
              </label>
            </div>
          )}
        </div>

        {(amountError || accountError) && (
          <div className="alert alert-danger" style={{marginTop:12}}>
            금액과 계좌를 확인해야 실행할 수 있습니다.
          </div>
        )}

        <div className="apple-cfo-modal-note">
          {isCompound ? "비상금과 ISA를 각각 입력한 금액으로 분리 반영합니다. 출금계좌에서는 두 금액의 합계가 차감되고, 거래내역은 비상금 저축·ISA 입금·ETF 매수로 나뉘어 기록됩니다." : "입력한 실제 금액으로 거래내역·ISA 계좌금액·포트폴리오·현금성 자산·예산이 동시에 반영됩니다."} 같은 달 동일 실행은 기본 차단되며, 입력 후 <b>되돌리기</b>로 바로 복구할 수 있습니다. <b>이 앱은 실제 증권사 주문·이체를 실행하지 않습니다.</b> 실제 매수·이체는 증권사 앱에서 직접 진행하세요.
        </div>

        <div className="apple-cfo-modal-actions">
          <button className="btn btn-ghost" onClick={onClose}>취소</button>
          <button
            className="apple-cfo-confirm-btn"
            disabled={amountError || accountError || (duplicateInfo.isDuplicate && !form.forceRun)}
            onClick={()=>onConfirm({ ...form, duplicateInfo, verification, amount: actualTotal, actualDepositAmount: isCompound ? n(form.isaAmount) : (form.actualDepositAmount ?? form.amount) })}
            style={{opacity:(amountError || accountError || (duplicateInfo.isDuplicate && !form.forceRun))?0.45:1}}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

function CFOUndoToast({ title, onUndo }) {
  return (
    <div className="apple-cfo-undo-toast">
      <span>입력됨: {title}</span>
      <button onClick={onUndo}>되돌리기</button>
    </div>
  );
}


export { CFOActionInputModal, CFODecisionDashboard, CFOExecutionHistoryPanel, CFOFlowStrip, CFOUndoToast, CountUpNumber };
