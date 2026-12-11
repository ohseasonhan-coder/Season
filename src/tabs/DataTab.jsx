// DataTab — seasonCore.jsx에서 분리 (탭 화면과 이 탭에서만 쓰는 도우미)
import React, { useRef, useState } from "react";
import {
  DEFAULT_CATEGORIES,
  DEFAULT_SETTINGS,
  MAX_BACKUPS,
  OB_KEY,
  STORAGE_BACKUP_PREFIX,
  STORAGE_KEY,
  cleanupOldBackups,
  createStorageBackup,
  emptyData,
  fmt,
  isValidAppData,
  migrateData,
  n,
  safeParseJSON,
  thisMonthISO,
  todayISO,
  useToast,
} from "../seasonCore.jsx";
import { PrivacyModal } from "../PrivacyModal.jsx";
import ServerBackups from "../ServerBackups.jsx";

function estimateJSONSizeBytes(value) {
  try {
    return new Blob([JSON.stringify(value)]).size;
  } catch {
    return 0;
  }
}

function formatBytes(bytes) {
  const size = n(bytes);
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / 1024 / 1024).toFixed(2)} MB`;
}

function getStorageBackupList() {
  try {
    return Object.keys(localStorage)
      .filter((key) => key.startsWith(STORAGE_BACKUP_PREFIX))
      .sort()
      .reverse()
      .map((key) => {
        const raw = localStorage.getItem(key);
        const parsed = safeParseJSON(raw);
        const migrated = parsed ? migrateData({ ...emptyData(), ...parsed }) : null;
        const createdAt = key.replace(STORAGE_BACKUP_PREFIX, "");
        return {
          key,
          createdAt,
          sizeBytes: raw ? new Blob([raw]).size : 0,
          valid: !!migrated && isValidAppData(migrated),
          transactionCount: Array.isArray(migrated?.transactions) ? migrated.transactions.length : 0,
          assetCount: Array.isArray(migrated?.assets) ? migrated.assets.length : 0,
          portfolioCount: Array.isArray(migrated?.portfolio) ? migrated.portfolio.length : 0,
          lastSavedAt: migrated?.lastSavedAt || parsed?.lastSavedAt || "",
        };
      });
  } catch (error) {
    console.warn("백업 목록 조회 실패:", error);
    return [];
  }
}

function createManualStorageBackup(data, label = "manual") {
  try {
    const nextData = migrateData({
      ...emptyData(),
      ...data,
      lastManualBackupAt: new Date().toISOString(),
    });
    if (!isValidAppData(nextData)) throw new Error("백업할 데이터 구조가 올바르지 않습니다.");
    const safeLabel = String(label || "manual").replace(/[^a-zA-Z0-9가-힣_-]/g, "").slice(0, 24) || "manual";
    const backupKey = `${STORAGE_BACKUP_PREFIX}${new Date().toISOString()}:${safeLabel}`;
    localStorage.setItem(backupKey, JSON.stringify(nextData));
    cleanupOldBackups();
    return { ok: true, key: backupKey, data: nextData };
  } catch (error) {
    console.error("수동 백업 생성 실패:", error);
    return { ok: false, error: error.message || "백업 생성 실패" };
  }
}

function restoreStorageBackup(key) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) throw new Error("선택한 백업을 찾을 수 없습니다.");
    const parsed = safeParseJSON(raw);
    if (!parsed) throw new Error("백업 파일이 JSON 형식이 아닙니다.");
    const restored = migrateData({ ...emptyData(), ...parsed, lastRestoredAt: new Date().toISOString() });
    if (!isValidAppData(restored)) throw new Error("백업 데이터 구조가 올바르지 않습니다.");
    createStorageBackup();
    localStorage.setItem(STORAGE_KEY, JSON.stringify(restored));
    return { ok: true, data: restored };
  } catch (error) {
    console.error("백업 복원 실패:", error);
    return { ok: false, error: error.message || "백업 복원 실패" };
  }
}

function deleteStorageBackup(key) {
  try {
    localStorage.removeItem(key);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error.message || "백업 삭제 실패" };
  }
}

function validateImportedAppData(rawText) {
  const parsed = safeParseJSON(rawText);
  if (!parsed) return { ok: false, error: "JSON 형식이 올바르지 않습니다." };
  const migrated = migrateData({ ...emptyData(), ...parsed });
  if (!isValidAppData(migrated)) return { ok: false, error: "앱 데이터 구조가 올바르지 않습니다." };
  return { ok: true, data: migrated };
}

// confirm 대체: Promise 기반 모달
function ConfirmModal({ message, onConfirm, onCancel }) {
  return (
    <>
      <div style={{position:"fixed",inset:0,zIndex:8000,background:"rgba(0,0,0,.55)",backdropFilter:"blur(4px)"}} onClick={onCancel}/>
      <div style={{position:"fixed",top:"50%",left:"50%",transform:"translate(-50%,-50%)",zIndex:8001,background:"var(--surface)",borderRadius:20,padding:"28px 28px 20px",maxWidth:360,width:"90vw",boxShadow:"0 16px 48px rgba(0,0,0,.5)"}}>
        <div style={{fontSize:15,fontWeight:600,color:"var(--text)",marginBottom:20,lineHeight:1.5}}>{message}</div>
        <div style={{display:"flex",gap:10,justifyContent:"flex-end"}}>
          <button className="btn btn-ghost" onClick={onCancel}>취소</button>
          <button className="btn btn-danger" onClick={onConfirm}>확인</button>
        </div>
      </div>
    </>
  );
}

function useConfirm() {
  const [state, setState] = React.useState(null);
  const showConfirm = (message) => new Promise(resolve => {
    setState({ message, resolve });
  });
  const handleConfirm = () => { state?.resolve(true); setState(null); };
  const handleCancel = () => { state?.resolve(false); setState(null); };
  const ConfirmPortal = state ? <ConfirmModal message={state.message} onConfirm={handleConfirm} onCancel={handleCancel}/> : null;
  return { showConfirm, ConfirmPortal };
}

// ─── 개인정보처리방침 모달 ────────────────────────────────────────────────────
function CalculationValidationCenter({audit}){
  const s=audit.summary;const issueRows=audit.checks.filter(c=>c.severity!=="ok");
  return <div className="stack">
    <div className="card calc-audit-hero">
      <div className="row-between" style={{alignItems:"flex-start",flexWrap:"wrap"}}><div><span className="badge badge-accent">3단계 완료형</span><h2 style={{marginTop:10,fontSize:24,letterSpacing:"-.04em"}}>계산값 검증 센터</h2><p style={{marginTop:8,color:"var(--text3)",fontSize:13,lineHeight:1.6}}>대시보드, 월간 추이, 자산·부채, 포트폴리오, 세금, 미래 시뮬레이션의 핵심 계산값을 독립 계산식으로 재검증합니다.</p></div><div className="backup-health-box"><div className="backup-health-value">{s.score}</div><div className="backup-health-label">신뢰 점수</div></div></div>
      <div className="backup-summary-grid"><div className="backup-summary-item"><span>상태</span><strong><span className={`badge ${s.badge.cls}`}>{s.badge.text}</span></strong><small>계산 검증 결과</small></div><div className="backup-summary-item"><span>오류</span><strong>{s.errorCount}건</strong><small>즉시 수정</small></div><div className="backup-summary-item"><span>주의</span><strong>{s.warnCount}건</strong><small>왜곡 가능성</small></div><div className="backup-summary-item"><span>통과</span><strong>{s.okCount}/{s.total}</strong><small>검증 공식</small></div></div>
      {s.errorCount>0&&<div className="alert alert-danger" style={{marginTop:14}}>계산 불일치가 있습니다. 외부 베타 테스트 전 반드시 수정하세요.</div>}{s.errorCount===0&&s.warnCount>0&&<div className="alert alert-warn" style={{marginTop:14}}>큰 오류는 없지만 환율·예산·설정값 검토가 필요합니다.</div>}{s.errorCount===0&&s.warnCount===0&&<div className="alert alert-ok" style={{marginTop:14}}>핵심 계산값이 모두 정상입니다.</div>}
    </div>
    <div className="card"><div className="card-title"><h3>핵심 숫자 대조</h3><span className="badge badge-muted">독립 계산</span></div><div className="table-wrap"><table><thead><tr><th>항목</th><th className="td-right">값</th><th>설명</th></tr></thead><tbody>{[["거래 기준 수입",s.numbers.income,"이번 달 수입 거래 합계"],["거래 기준 지출",s.numbers.expense,"이번 달 지출 거래 합계"],["거래 기준 순수입",s.numbers.net,"수입 - 지출"],["총자산",s.numbers.assets,"자산 항목 합계"],["총부채",s.numbers.liabs,"부채 항목 합계"],["포트폴리오 원화평가",s.numbers.portKRW,"수량 × 현재가 × 환율"],["검증 기준 순자산",s.numbers.netWorthKRW,"총자산 - 총부채 + 포트폴리오"],["대시보드 순자산",s.numbers.dashboardNW,"현재 표시값"]].map(r=><tr key={r[0]}><td className="td-name">{r[0]}</td><td className="td-right td-mono">{fmt(r[1])}원</td><td>{r[2]}</td></tr>)}</tbody></table></div></div>
    <div className="card"><div className="card-title"><h3>계산 검증 상세</h3><span className="badge badge-accent">{audit.checks.length}개 공식</span></div><div className="table-wrap"><table><thead><tr><th>영역</th><th>항목</th><th>상태</th><th className="td-right">기대값</th><th className="td-right">현재값</th><th>공식</th><th>조치</th></tr></thead><tbody>{audit.checks.map(c=><tr key={c.id}><td>{c.area}</td><td className="td-name">{c.title}</td><td>{c.severity==="ok"?<span className="badge badge-green">정상</span>:c.severity==="warn"?<span className="badge badge-amber">주의</span>:<span className="badge badge-red">오류</span>}</td><td className="td-right td-mono">{fmt(c.expected)}원</td><td className="td-right td-mono">{fmt(c.actual)}원</td><td style={{color:"var(--text3)",fontSize:12}}>{c.formula}</td><td style={{color:"var(--text3)",fontSize:12}}>{c.action}</td></tr>)}</tbody></table></div></div>
    <div className="g2"><div className="card"><div className="card-title"><h3>즉시 수정 목록</h3><span className="badge badge-red">우선순위</span></div>{issueRows.length===0&&audit.warnings.length===0?<div className="empty">즉시 수정할 계산 이슈가 없습니다.</div>:<div className="stack">{issueRows.slice(0,6).map(c=><div key={c.id} className={`compact-insight ${c.severity==="error"?"danger":"warn"}`}><span>{c.severity==="error"?"🚨":"⚠️"}</span><div><strong>{c.title}</strong><p>{c.action}</p></div></div>)}{audit.warnings.map((w,i)=><div key={i} className="compact-insight warn"><span>⚠️</span><div><strong>{w.title}</strong><p>{w.text} {w.action}</p></div></div>)}</div>}</div><div className="card"><div className="card-title"><h3>테스트 기준</h3><span className="badge badge-muted">출시 전 하한선</span></div><div className="stack"><div className="stat-row"><span className="stat-label">계산 오류</span><span className="stat-value">0건</span></div><div className="stat-row"><span className="stat-label">주의 이슈</span><span className="stat-value">2건 이하</span></div><div className="stat-row"><span className="stat-label">신뢰 점수</span><span className="stat-value">90점 이상</span></div></div><div className="alert alert-info" style={{marginTop:14}}>이 센터에서 오류 0건이 되어야 외부 베타 테스트를 시작하는 것이 안전합니다.</div></div></div>
  </div>;
}

// ─── Data Tab ─────────────────────────────────────────────────────────────────


// ─── Step 5 Sample Data Verification ────────────────────────────────────────
function buildSampleVerificationData() {
  const m = thisMonthISO();
  const settings = {
    ...DEFAULT_SETTINGS,
    currentAge: 36,
    retireAge: 55,
    monthlySalary1: 4500000,
    monthlySalary2: 0,
    monthlyInvestDefault: 2000000,
    monthlyInvestStage1: 2000000,
    monthlyInvestStage2: 2500000,
    monthlyInvestStage3: 5000000,
    annualReturnNasdaq: 0.10,
    annualReturnDividend: 0.06,
    fxUsdKrw: 1350,
    fxAsOf: todayISO(),
    marketDataLastUpdated: new Date().toISOString(),
    marketDataMode: "auto",
    retirementTargetAmount: 2000000000,
    retirementMonthlyExpense: 5000000,
    investmentTargets: [
      { id: "sample-target-nasdaq", name: "나스닥", expectedReturn: 0.10, targetWeight: 0.90, memo: "샘플 검증용" },
      { id: "sample-target-dividend", name: "배당", expectedReturn: 0.06, targetWeight: 0.10, memo: "샘플 검증용" },
    ],
  };
  const accounts = [
    { id: "sample-acc-salary", name: "우리은행(급여)", type: "은행", institution: "우리은행", currency: "KRW", owner: "본인", active: true, defaultIn: true, note: "샘플" },
    { id: "sample-acc-parking", name: "파킹통장", type: "은행", institution: "토스뱅크", currency: "KRW", owner: "본인", active: true, defaultIn: false, note: "샘플" },
    { id: "sample-acc-isa", name: "ISA", type: "증권", institution: "증권사", currency: "KRW", owner: "본인", active: true, defaultIn: false, note: "샘플" },
    { id: "sample-acc-card", name: "신용카드", type: "카드", institution: "카드사", currency: "KRW", owner: "본인", active: true, defaultIn: false, note: "샘플" },
  ];
  const transactions = [
    { id: "sample-tx-income-1", date: `${m}-05`, type: "수입", cat1: "근로소득", cat2: "월급", amount: 4500000, accountIn: "우리은행(급여)", accountOut: "", memo: "샘플 월급" },
    { id: "sample-tx-income-2", date: `${m}-10`, type: "수입", cat1: "금융소득", cat2: "배당", amount: 50000, accountIn: "ISA", accountOut: "", memo: "샘플 배당" },
    { id: "sample-tx-food", date: `${m}-06`, type: "지출", cat1: "식비", cat2: "외식", amount: 650000, accountIn: "", accountOut: "신용카드", memo: "샘플 식비" },
    { id: "sample-tx-house", date: `${m}-07`, type: "지출", cat1: "주거", cat2: "관리비", amount: 380000, accountIn: "", accountOut: "신용카드", memo: "샘플 주거비" },
    { id: "sample-tx-transport", date: `${m}-08`, type: "지출", cat1: "교통", cat2: "주유", amount: 220000, accountIn: "", accountOut: "신용카드", memo: "샘플 교통비" },
    { id: "sample-tx-life", date: `${m}-09`, type: "지출", cat1: "생활", cat2: "생필품", amount: 300000, accountIn: "", accountOut: "신용카드", memo: "샘플 생활비" },
    { id: "sample-tx-tax", date: `${m}-11`, type: "지출", cat1: "보험세금", cat2: "보험료", amount: 500000, accountIn: "", accountOut: "신용카드", memo: "샘플 보험료" },
    { id: "sample-tx-family", date: `${m}-12`, type: "지출", cat1: "가족", cat2: "선물", amount: 200000, accountIn: "", accountOut: "신용카드", memo: "샘플 가족비" },
    { id: "sample-tx-hobby", date: `${m}-13`, type: "지출", cat1: "취미여행", cat2: "구독", amount: 250000, accountIn: "", accountOut: "신용카드", memo: "샘플 취미비" },
  ];
  const assets = [
    { id: "sample-asset-cash", kind: "자산", category: "현금성", name: "비상금", current: 15000000, previous: 14000000, includeInEmergency: true, note: "샘플" },
    { id: "sample-asset-bank", kind: "자산", category: "은행예금", name: "우리은행(급여)", current: 5500000, previous: 5000000, includeInEmergency: false, note: "샘플" },
    { id: "sample-asset-parking", kind: "자산", category: "은행예금", name: "파킹통장", current: 8500000, previous: 8000000, includeInEmergency: true, note: "샘플" },
    { id: "sample-liab-card", kind: "부채", category: "카드", name: "신용카드", current: 2500000, previous: 2300000, includeInEmergency: false, note: "샘플" },
    { id: "sample-liab-car", kind: "부채", category: "자동차", name: "자동차 할부", current: 28000000, previous: 28600000, includeInEmergency: false, note: "샘플" },
  ];
  const portfolio = [
    { id: "sample-pf-nasdaq", account: "ISA", name: "TIGER 나스닥100", code: "133690", symbol: "133690.KS", currency: "KRW", qty: 120, avgPrice: 118000, currentPrice: 125000, targetAmount: 18000000, riskSigma: 0.22, assetClass: "나스닥", memo: "샘플" },
    { id: "sample-pf-nasdaq-h", account: "ISA", name: "TIGER 나스닥100(H)", code: "448300", symbol: "448300.KS", currency: "KRW", qty: 100, avgPrice: 105000, currentPrice: 108000, targetAmount: 16000000, riskSigma: 0.20, assetClass: "나스닥", memo: "샘플" },
    { id: "sample-pf-div", account: "ISA", name: "TIGER 배당다우존스", code: "458730", symbol: "458730.KS", currency: "KRW", qty: 80, avgPrice: 11600, currentPrice: 12000, targetAmount: 3000000, riskSigma: 0.15, assetClass: "배당", memo: "샘플" },
  ];
  const budgets = [
    { id: "sample-budget-food", cat1: "식비", budget: 800000, targetWeight: 0.15 },
    { id: "sample-budget-house", cat1: "주거", budget: 400000, targetWeight: 0.10 },
    { id: "sample-budget-transport", cat1: "교통", budget: 250000, targetWeight: 0.05 },
    { id: "sample-budget-life", cat1: "생활", budget: 350000, targetWeight: 0.06 },
    { id: "sample-budget-tax", cat1: "보험세금", budget: 500000, targetWeight: 0.10 },
    { id: "sample-budget-family", cat1: "가족", budget: 250000, targetWeight: 0.05 },
    { id: "sample-budget-hobby", cat1: "취미여행", budget: 300000, targetWeight: 0.08 },
  ];
  const events = [
    { id: "sample-event-car", name: "🚗 차량 교체", yearsFromNow: 4, amountNeeded: 25000000, currentPrepared: 8500000, priority: "높음" },
    { id: "sample-event-trip", name: "✈️ 장기 여행", yearsFromNow: 8, amountNeeded: 30000000, currentPrepared: 3000000, priority: "중간" },
  ];
  return migrateData({
    ...emptyData(),
    version: 50,
    categories: DEFAULT_CATEGORIES,
    transactions,
    accounts,
    assets,
    portfolio,
    budgets,
    events,
    settings,
    lastSavedAt: new Date().toISOString(),
    sampleDataAppliedAt: new Date().toISOString(),
  });
}

function buildStep5VerificationRows(validations, calculationAudit) {
  const validationIssueCount = (validations || []).reduce((sum, v) => sum + n(v.count), 0);
  const summary = calculationAudit?.summary || { score: 0, errorCount: 0, warnCount: 0, okCount: 0, total: 0 };
  const rows = [
    { item: "데이터 구조", status: validationIssueCount === 0 ? "정상" : "확인필요", detail: `입력 검증 이슈 ${validationIssueCount}건`, tone: validationIssueCount === 0 ? "green" : "red" },
    { item: "계산 공식", status: summary.errorCount === 0 ? "정상" : "확인필요", detail: `오류 ${summary.errorCount}건 · 주의 ${summary.warnCount}건`, tone: summary.errorCount === 0 ? (summary.warnCount ? "amber" : "green") : "red" },
    { item: "신뢰 점수", status: `${summary.score || 0}점`, detail: `통과 ${summary.okCount || 0}/${summary.total || 0}`, tone: (summary.score || 0) >= 90 ? "green" : (summary.score || 0) >= 75 ? "amber" : "red" },
    { item: "백업 가능성", status: isValidAppData(migrateData({ ...emptyData(), ...(window.__assetAppCurrentData || {}) })) ? "정상" : "확인필요", detail: "현재 데이터 구조 기준", tone: "green" },
  ];
  return rows;
}

function DataTab({ data, update, validations, calculationAudit }) {
  const showToast = useToast();
  const { showConfirm, ConfirmPortal } = useConfirm();
  const [showPrivacyLocal, setShowPrivacyLocal] = React.useState(false);

  const fileRef = useRef();
  const [backupList, setBackupList] = useState(() => getStorageBackupList());
  const [selectedBackupKey, setSelectedBackupKey] = useState("");
  const [statusMessage, setStatusMessage] = useState("");
  const [step5CheckedAt, setStep5CheckedAt] = useState("");
  if (typeof window !== "undefined") window.__assetAppCurrentData = data;

  const applySampleVerificationData = async () => {
    const ok1 = await showConfirm("샘플 데이터로 교체할까요?\n현재 데이터는 자동 백업됩니다.");
    if (!ok1) return;
    const backup = createManualStorageBackup(data, "before-sample-verification");
    if (!backup.ok) return showToast(`백업 실패: ${backup.error}`, 'error');
    update(() => buildSampleVerificationData());
    refreshBackups();
    setStep5CheckedAt(new Date().toISOString());
    setStatusMessage("테스트용 샘플 데이터를 적용했습니다. 대시보드와 계산값 검증 센터에서 숫자를 확인하세요.");
    showToast('샘플 데이터 적용 완료', 'success');
  };

  const runStep5Verification = () => {
    setStep5CheckedAt(new Date().toISOString());
    const errors = n(calculationAudit?.summary?.errorCount);
    const warns = n(calculationAudit?.summary?.warnCount);
    if (errors > 0) setStatusMessage(`전체 검증 결과: 오류 ${errors}건이 있습니다. 계산값 검증 센터의 즉시 수정 목록을 먼저 확인하세요.`);
    else if (warns > 0) setStatusMessage(`전체 검증 결과: 큰 오류는 없지만 주의 ${warns}건이 있습니다. 환율·예산·설정값을 확인하세요.`);
    else setStatusMessage("전체 검증 결과: 핵심 계산값과 데이터 구조가 정상입니다.");
  };

  const refreshBackups = () => {
    const list = getStorageBackupList();
    setBackupList(list);
    if (selectedBackupKey && !list.some((b) => b.key === selectedBackupKey)) setSelectedBackupKey("");
    return list;
  };

  const exportJSON = () => {
    const payload = migrateData({ ...emptyData(), ...data, exportedAt: new Date().toISOString() });
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `asset-backup-${todayISO()}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
    setStatusMessage("현재 데이터를 JSON 파일로 다운로드했습니다.");
  };

  const exportSelectedBackup = (key) => {
    const raw = localStorage.getItem(key);
    if (!raw) return showToast('선택한 백업을 찾을 수 없습니다.', 'error');
    const createdAt = key.replace(STORAGE_BACKUP_PREFIX, "").replace(/[:.]/g, "-");
    const blob = new Blob([raw], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `asset-backup-restore-point-${createdAt}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const createManualBackup = () => {
    const result = createManualStorageBackup(data, "manual");
    if (!result.ok) return showToast(`백업 실패: ${result.error}`, 'error');
    refreshBackups();
    setStatusMessage("수동 복원 지점을 생성했습니다.");
    showToast('수동 백업이 생성되었습니다.', 'success');
  };

  const restoreSelectedBackup = async (key) => {
    const targetKey = key || selectedBackupKey;
    if (!targetKey) return showToast('복원할 백업을 선택하세요.', 'warn');
    if (!(await showConfirm("선택한 시점으로 복원할까요?"))) return;
    const result = restoreStorageBackup(targetKey);
    if (!result.ok) return showToast(`복원 실패: ${result.error}`, 'error');
    update(() => result.data);
    refreshBackups();
    setStatusMessage("선택한 백업으로 복원했습니다.");
    showToast('복원 완료', 'success');
  };

  const deleteSelectedBackup = async (key) => {
    const targetKey = key || selectedBackupKey;
    if (!targetKey) return showToast('삭제할 백업을 선택하세요.', 'warn');
    if (!(await showConfirm("이 백업을 삭제할까요?"))) return;
    const result = deleteStorageBackup(targetKey);
    if (!result.ok) return showToast(`삭제 실패: ${result.error}`, 'error');
    refreshBackups();
    setStatusMessage("선택한 백업을 삭제했습니다.");
  };

  const importJSON = async (file) => {
    const rd = new FileReader();
    rd.onload = async () => {
      const result = validateImportedAppData(rd.result);
      if (!result.ok) return showToast(`복원 실패: ${result.error}`, 'error');
      if (!(await showConfirm("업로드한 파일로 복원할까요?"))) return;
      createManualStorageBackup(data, "before-import");
      update(() => result.data);
      refreshBackups();
      setStatusMessage("외부 JSON 파일로 복원했습니다.");
      showToast('복원 완료', 'success');
    };
    rd.onerror = () => showToast('파일을 읽지 못했습니다.', 'error');
    rd.readAsText(file);
  };

  const step5Rows = buildStep5VerificationRows(validations, calculationAudit);
  const step5IssueCount = step5Rows.filter((r) => r.tone === "red").length;
  const step5WarnCount = step5Rows.filter((r) => r.tone === "amber").length;
  const currentDataSize = estimateJSONSizeBytes(data);
  const validBackupCount = backupList.filter((b) => b.valid).length;
  const selectedBackup = backupList.find((b) => b.key === selectedBackupKey);

  return (
    <div className="stack">
      {showPrivacyLocal&&<PrivacyModal onClose={()=>setShowPrivacyLocal(false)}/>}
      {ConfirmPortal}
      <div style={{display:"flex",justifyContent:"flex-end",marginBottom:4}}>
        <button className="btn btn-sm btn-ghost" onClick={()=>setShowPrivacyLocal(true)}>📋 개인정보처리방침</button>
      </div>
      <ServerBackups update={update} confirm={showConfirm}/>
      <div className="card backup-hero-card">
        <div className="row-between" style={{ alignItems: "flex-start", flexWrap: "wrap" }}>
          <div>
            <span className="badge badge-accent">2단계 완료형</span>
            <h2 style={{ marginTop: 10, fontSize: 24, letterSpacing: "-.04em" }}>백업 / 복원 센터</h2>
            <p style={{ marginTop: 8, color: "var(--text3)", fontSize: 13, lineHeight: 1.6 }}>
              현재 데이터의 복원 지점을 만들고, 저장 데이터 손상·외부 JSON 복원·이전 시점 복구를 한 화면에서 관리합니다.
            </p>
          </div>
          <div className="backup-health-box">
            <div className="backup-health-value">{validBackupCount}</div>
            <div className="backup-health-label">정상 백업</div>
          </div>
        </div>
        <div className="backup-summary-grid">
          <div className="backup-summary-item"><span>현재 데이터</span><strong>{formatBytes(currentDataSize)}</strong><small>저장 크기</small></div>
          <div className="backup-summary-item"><span>전체 백업</span><strong>{backupList.length}개</strong><small>최근 {MAX_BACKUPS}개 유지</small></div>
          <div className="backup-summary-item"><span>마지막 저장</span><strong>{data.lastSavedAt ? new Date(data.lastSavedAt).toLocaleString() : "-"}</strong><small>자동 저장 기준</small></div>
        </div>
        {statusMessage && <div className="alert alert-info" style={{ marginTop: 14 }}>{statusMessage}</div>}
      </div>

      <div className="card backup-hero-card">
        <div className="row-between" style={{ alignItems: "flex-start", flexWrap: "wrap" }}>
          <div>
            <span className="badge badge-green">5단계 완료형</span>
            <h2 style={{ marginTop: 10, fontSize: 24, letterSpacing: "-.04em" }}>테스트용 샘플 데이터 전체 검증</h2>
            <p style={{ marginTop: 8, color: "var(--text3)", fontSize: 13, lineHeight: 1.6 }}>
              실제 사용자 테스트 전에 샘플 데이터로 저장, 복원, 입력 검증, 계산 공식, 대시보드 숫자 흐름을 한 번에 확인합니다.
            </p>
          </div>
          <div className="backup-health-box">
            <div className="backup-health-value">{calculationAudit?.summary?.score || 0}</div>
            <div className="backup-health-label">검증 점수</div>
          </div>
        </div>
        <div className="backup-summary-grid">
          <div className="backup-summary-item"><span>검증 상태</span><strong>{step5IssueCount === 0 ? <span className="badge badge-green">테스트 가능</span> : <span className="badge badge-red">수정 필요</span>}</strong><small>샘플/현재 데이터 기준</small></div>
          <div className="backup-summary-item"><span>오류</span><strong>{step5IssueCount}건</strong><small>출시 전 차단 항목</small></div>
          <div className="backup-summary-item"><span>주의</span><strong>{step5WarnCount}건</strong><small>왜곡 가능성</small></div>
          <div className="backup-summary-item"><span>최근 검증</span><strong>{step5CheckedAt ? new Date(step5CheckedAt).toLocaleString() : "-"}</strong><small>수동 실행 기준</small></div>
        </div>
        <div className="row" style={{ marginTop: 14, flexWrap: "wrap" }}>
          <button className="btn btn-primary" onClick={applySampleVerificationData}>테스트용 샘플 데이터 적용</button>
          <button className="btn btn-ghost" onClick={runStep5Verification}>현재 데이터로 검증 실행</button>
          <button className="btn btn-ghost" onClick={exportJSON}>현재 데이터 백업 다운로드</button>
        </div>
        <div className="table-wrap" style={{ marginTop: 14 }}>
          <table>
            <thead><tr><th>검증 항목</th><th>상태</th><th>상세</th></tr></thead>
            <tbody>
              {step5Rows.map((r) => (
                <tr key={r.item}>
                  <td className="td-name">{r.item}</td>
                  <td><span className={`badge ${r.tone === "green" ? "badge-green" : r.tone === "amber" ? "badge-amber" : "badge-red"}`}>{r.status}</span></td>
                  <td style={{ color: "var(--text3)", fontSize: 12 }}>{r.detail}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="alert alert-warn" style={{ marginTop: 14 }}>
          샘플 데이터 적용 전 현재 데이터는 자동으로 복원 지점에 저장됩니다. 테스트 후 복원 지점 목록에서 이전 데이터로 되돌릴 수 있습니다.
        </div>
      </div>

      <div className="card">
        <h3>자동 입력 점검</h3>
        <div className="table-wrap">
          <table>
            <thead><tr><th>점검 항목</th><th>상태</th><th className="td-right">오류</th><th>확인 위치</th><th>설명</th></tr></thead>
            <tbody>
              {validations.map(v=>(
                <tr key={v.item}>
                  <td className="td-name">{v.item}</td>
                  <td>{v.count===0?<span className="badge badge-green">정상</span>:<span className="badge badge-red">확인필요</span>}</td>
                  <td className="td-right td-mono">{fmt(v.count)}</td>
                  <td style={{color:"var(--text3)"}}>{v.where}</td>
                  <td style={{color:"var(--text3)",fontSize:12}}>{v.desc}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <CalculationValidationCenter audit={calculationAudit}/>

      <div className="g2">
        <div className="card">
          <div className="card-title">
            <h3>현재 데이터 백업</h3>
            <span className="badge badge-muted">수동 복원 지점</span>
          </div>
          <div className="stack">
            <button className="btn btn-primary" onClick={createManualBackup}>현재 상태를 복원 지점으로 저장</button>
            <button className="btn btn-ghost" onClick={exportJSON}>현재 데이터 JSON 다운로드</button>
            <button className="btn btn-ghost" onClick={()=>fileRef.current?.click()}>외부 JSON 파일로 복원</button>
            <input ref={fileRef} type="file" accept=".json,application/json" style={{display:"none"}} onChange={e=>{ const file=e.target.files?.[0]; if(file) importJSON(file); e.target.value=""; }}/>
          </div>
          <div className="alert alert-warn" style={{marginTop:14}}>
            복원 전에는 현재 데이터가 자동으로 별도 백업됩니다. 그래도 중요한 데이터는 JSON 파일로 한 번 더 내려받아 보관하는 것을 권장합니다.
          </div>
        </div>

        <div className="card">
          <div className="card-title">
            <h3>위험 작업</h3>
            <span className="badge badge-red">주의</span>
          </div>
          <div className="stack">
            <button className="btn btn-danger" onClick={async()=>{ if(!(await showConfirm("전체 초기화할까요?\n자동 백업 후 진행됩니다."))) return; createManualStorageBackup(data,"before-clear"); update(()=>emptyData()); refreshBackups(); setStatusMessage("전체 데이터를 초기화했습니다. 초기화 직전 백업이 생성되었습니다."); }}>전체 초기화</button>
            <button className="btn btn-ghost" onClick={()=>{ localStorage.removeItem(OB_KEY); window.location.reload(); }} title="온보딩 위자드를 다시 보여줍니다">🚀 온보딩 다시 보기</button>
            <button className="btn btn-ghost" onClick={refreshBackups}>백업 목록 새로고침</button>
          </div>
          <div style={{marginTop:12,fontSize:12,color:"var(--text3)",lineHeight:1.5}}>
            전체 초기화는 거래내역, 자산, 포트폴리오, 설정값을 모두 기본값으로 되돌립니다. 실행 직전 복원 지점이 자동으로 생성됩니다.
          </div>
        </div>
      </div>

      <div className="card">
        <div className="card-title">
          <h3>복원 지점 목록</h3>
          <div className="row">
            <button className="btn btn-sm btn-ghost" onClick={refreshBackups}>새로고침</button>
            {selectedBackup && <button className="btn btn-sm btn-primary" onClick={()=>restoreSelectedBackup()}>선택 백업 복원</button>}
          </div>
        </div>
        {backupList.length === 0 ? (
          <div className="empty">아직 생성된 백업이 없습니다. 먼저 “현재 상태를 복원 지점으로 저장”을 눌러주세요.</div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr><th>선택</th><th>생성 시각</th><th>상태</th><th className="td-right">크기</th><th className="td-right">거래</th><th className="td-right">자산</th><th className="td-right">투자</th><th>작업</th></tr>
              </thead>
              <tbody>
                {backupList.map((b) => (
                  <tr key={b.key}>
                    <td><input type="radio" name="backupKey" aria-label={`${b.key} 백업 선택`} checked={selectedBackupKey===b.key} onChange={()=>setSelectedBackupKey(b.key)}/></td>
                    <td className="td-name">{b.createdAt ? new Date(b.createdAt.split(":manual")[0].split(":before")[0]).toLocaleString() : "-"}</td>
                    <td>{b.valid ? <span className="badge badge-green">정상</span> : <span className="badge badge-red">손상</span>}</td>
                    <td className="td-right td-mono">{formatBytes(b.sizeBytes)}</td>
                    <td className="td-right td-mono">{fmt(b.transactionCount)}</td>
                    <td className="td-right td-mono">{fmt(b.assetCount)}</td>
                    <td className="td-right td-mono">{fmt(b.portfolioCount)}</td>
                    <td>
                      <div className="row" style={{gap:6, flexWrap:"wrap"}}>
                        <button className="btn btn-sm btn-primary" disabled={!b.valid} onClick={()=>restoreSelectedBackup(b.key)}>복원</button>
                        <button className="btn btn-sm btn-ghost" onClick={()=>exportSelectedBackup(b.key)}>다운로드</button>
                        <button className="btn btn-sm btn-danger" onClick={()=>deleteSelectedBackup(b.key)}>삭제</button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

export { estimateJSONSizeBytes, formatBytes, getStorageBackupList, createManualStorageBackup, restoreStorageBackup, deleteStorageBackup, validateImportedAppData, ConfirmModal, useConfirm, CalculationValidationCenter, buildSampleVerificationData, buildStep5VerificationRows, DataTab };
