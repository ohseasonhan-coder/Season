// FORCE_TOP_LOGIN_SCROLL_V4_MODULAR: App shell only; feature exports are grouped in src/modules
import React, { Suspense, lazy, useEffect, useMemo, useRef, useState } from "react";
import {
  supabase,
  todayISO,
  thisMonthISO,
  n,
  fmt,
  monthOf,
  STOCK_MASTER,
  migrateData,
  loadData,
  saveData,
  OB_KEY,
  OnboardingWizard,
  AuthBar,
  ToastProvider,
  PrivacyModal,
  normalizeCurrency,
  buildCalculationAudit,
  Step2MddRiskPanel,
  STYLES,
} from "./modules/index.js";
import { pull as pullCloud, push as pushCloud, makeBaseStore } from "./cloudSync.js";
import AutomationRunner from "./AutomationRunner.jsx";
import ReviewInbox from "./ReviewInbox.jsx";
import ForecastCard from "./ForecastCard.jsx";
import RecurringCard from "./RecurringCard.jsx";
import CardBillCard from "./CardBillCard.jsx";
import { useHousehold } from "./useHousehold.js";
import JoinBanner from "./JoinBanner.jsx";
import { normalizeInviteCode } from "./household.js";
import { TAB_INFO, GROUPS, ALL_TABS, groupOf, pageTitle, lastTabOf, rememberTab } from "./navigation.js";
import HomeTab from "./HomeTab.jsx";
import SetupChecklist, { useSetupStatus } from "./SetupChecklist.jsx";
import { snoozeUntil } from "./setupChecklist.js";
import { calcDashboard, calcBudgetAnalysis, calcMonthlySeries, calcFinancialAnalysis, calcTaxAnalysis, calcEventAnalysis, calcFutureSim } from "./finance.js";

// 재무분석 탭은 차트 라이브러리(recharts)를 쓰는 유일한 화면 → 열 때만 불러옴
// 앱을 연 채로 새 배포가 나가면 예전 탭 파일이 사라져 불러오기에 실패함
// → 이때 한 번만 새로고침해 새 버전을 받음 (무한 새로고침 방지)
const lazyWithReload = (load) => lazy(() =>
  load().catch((err) => {
    const KEY = "season-chunk-reload";
    let already = false;
    try { already = sessionStorage.getItem(KEY) === "1"; sessionStorage.setItem(KEY, "1"); } catch {}
    if (!already) { window.location.reload(); return new Promise(() => {}); }
    throw err;
  }).then((mod) => { try { sessionStorage.removeItem("season-chunk-reload"); } catch {} return mod; })
);
const AnalysisTab = lazyWithReload(() => import("./tabs/AnalysisTab.jsx"));
const SharedBook = lazyWithReload(() => import("./SharedBook.jsx"));
// 대시보드(첫 화면) 외의 탭은 처음 열 때 불러옴 → 첫 화면 로딩이 가벼워짐
const TransactionsTab = lazyWithReload(() => import("./tabs/TransactionsTab.jsx").then((m) => ({ default: m.TransactionsTab })));
const AssetsTab = lazyWithReload(() => import("./tabs/AssetsTab.jsx").then((m) => ({ default: m.AssetsTab })));
const PortfolioTab = lazyWithReload(() => import("./tabs/PortfolioTab.jsx").then((m) => ({ default: m.PortfolioTab })));
const BudgetTab = lazyWithReload(() => import("./tabs/BudgetTab.jsx").then((m) => ({ default: m.BudgetTab })));
const TaxTab = lazyWithReload(() => import("./tabs/TaxTab.jsx").then((m) => ({ default: m.TaxTab })));
const PlanningTab = lazyWithReload(() => import("./tabs/PlanningTab.jsx").then((m) => ({ default: m.PlanningTab })));
const AutomationSystemTab = lazyWithReload(() => import("./tabs/AutomationSystemTab.jsx").then((m) => ({ default: m.AutomationSystemTab })));
const CFOCenterTab = lazyWithReload(() => import("./tabs/CFOCenterTab.jsx").then((m) => ({ default: m.CFOCenterTab })));
const GoalFundingTab = lazyWithReload(() => import("./tabs/GoalFundingTab.jsx").then((m) => ({ default: m.GoalFundingTab })));
const DecisionCenterTab = lazyWithReload(() => import("./tabs/DecisionCenterTab.jsx").then((m) => ({ default: m.DecisionCenterTab })));
const MonthlyReportTab = lazyWithReload(() => import("./tabs/MonthlyReportTab.jsx").then((m) => ({ default: m.MonthlyReportTab })));
const SimulationTab = lazyWithReload(() => import("./tabs/SimulationTab.jsx").then((m) => ({ default: m.SimulationTab })));
const SettingsTab = lazyWithReload(() => import("./tabs/SettingsTab.jsx").then((m) => ({ default: m.SettingsTab })));
const AccountsTab = lazyWithReload(() => import("./tabs/AccountsTab.jsx").then((m) => ({ default: m.AccountsTab })));
const DataTab = lazyWithReload(() => import("./tabs/DataTab.jsx").then((m) => ({ default: m.DataTab })));
// 홈의 '자세한 분석'과 빠른 입력 창은 누를 때만 불러옴 (첫 화면 용량 절감) — 앱이 한가할 때 미리 받아 둠
const loadDashboardModule = () => import("./tabs/DashboardTab.jsx");
const DashboardTab = lazyWithReload(() => loadDashboardModule().then((m) => ({ default: m.DashboardTab })));
const QuickAddModal = lazyWithReload(() => import("./tabs/QuickAddModal.jsx"));
const HouseholdSettings = lazyWithReload(() => import("./HouseholdSettings.jsx"));
const AutomationSettings = lazyWithReload(() => import("./AutomationSettings.jsx"));
const ProfessionalTab = lazyWithReload(() => import("./tabs/ProfessionalTab.jsx").then((m) => ({ default: m.ProfessionalTab })));
const TabLoading = () => (
  <div style={{padding:"48px 0",textAlign:"center",color:"var(--text3)",fontSize:13}}>화면을 불러오는 중...</div>
);

// ─── FAB 힌트 말풍선 (첫 방문 1회만) ────────────────────────────────────────
function FabTooltipHint() {
  const KEY = "season-fab-hint-shown";
  const [visible, setVisible] = React.useState(() => !localStorage.getItem(KEY));
  React.useEffect(() => {
    if (!visible) return;
    const t = setTimeout(() => { localStorage.setItem(KEY, "1"); setVisible(false); }, 6000);
    return () => clearTimeout(t);
  }, [visible]);
  if (!visible) return null;
  return (
    <div className="fab-hint" onClick={() => { localStorage.setItem(KEY, "1"); setVisible(false); }}>
      <div className="fab-hint-text">👆 여기서 거래를 바로 입력해요!</div>
      <div className="fab-hint-arrow"/>
    </div>
  );
}

function CommandPalette({ onNavigate, onClose, onQuickAdd }) {
  const [query, setQuery] = React.useState("");
  const [sel, setSel] = React.useState(0);
  const inputRef = React.useRef(null);
  React.useEffect(() => { setTimeout(() => inputRef.current?.focus(), 50); }, []);

  const ITEMS = [
    { id:"__quickadd__", icon:"✍️", label:"거래 빠른 입력", desc:"간편 거래 입력 창 열기", action:()=>{onClose();onQuickAdd();} },
    ...ALL_TABS.map(id=>({ id, icon:TAB_INFO[id].icon, label:TAB_INFO[id].label, desc:`${groupOf(id).label} · ${TAB_INFO[id].desc}` })),
  ];

  const q = query.trim().toLowerCase();
  const filtered = q ? ITEMS.filter(i => i.label.includes(q) || i.desc.includes(q)) : ITEMS;

  React.useEffect(() => { setSel(0); }, [query]);

  const pick = (item) => { if (item.action) item.action(); else { onNavigate(item.id); onClose(); } };

  const handleKey = (e) => {
    if (e.key === "Escape") { onClose(); return; }
    if (e.key === "ArrowDown") { e.preventDefault(); setSel(s => Math.min(s+1, filtered.length-1)); return; }
    if (e.key === "ArrowUp")   { e.preventDefault(); setSel(s => Math.max(s-1, 0)); return; }
    if (e.key === "Enter" && filtered[sel]) pick(filtered[sel]);
  };

  return (
    <div className="cmd-overlay" onClick={onClose}>
      <div className="cmd-box" onClick={e=>e.stopPropagation()} onKeyDown={handleKey}>
        <div className="cmd-search-row">
          <span className="cmd-search-icon">🔍</span>
          <input ref={inputRef} className="cmd-input" placeholder="탭 이름이나 기능을 검색하세요..." value={query} onChange={e=>setQuery(e.target.value)}/>
          <kbd className="cmd-esc" onClick={onClose}>esc</kbd>
        </div>
        <div className="cmd-list">
          {filtered.length===0 && <div className="cmd-empty">검색 결과가 없습니다</div>}
          {filtered.map((item,i)=>(
            <button key={item.id} className={`cmd-item ${i===sel?"sel":""}`} onClick={()=>pick(item)} onMouseEnter={()=>setSel(i)}>
              <span className="cmd-item-icon">{item.icon}</span>
              <span className="cmd-item-label">{item.label}</span>
              <span className="cmd-item-desc">{item.desc}</span>
              {i===sel && <kbd className="cmd-enter">↵</kbd>}
            </button>
          ))}
        </div>
        <div className="cmd-footer">
          <span><kbd>↑↓</kbd> 이동</span>
          <span><kbd>↵</kbd> 선택</span>
          <span><kbd>Esc</kbd> 닫기</span>
          <span className="cmd-footer-tip">⌘K / Ctrl+K 로 언제든 열기</span>
        </div>
      </div>
    </div>
  );
}

// ─── App ──────────────────────────────────────────────────────────────────────
export default function App() {
  const [data,setData]=useState(loadData);
  const [tab,setTabRaw]=useState("dashboard");
  const setTab=(t)=>{ if(!TAB_INFO[t]) t="dashboard"; rememberTab(t); setTabRaw(t); };
  const [quickAddType,setQuickAddType]=useState("지출");
  const openQuickAdd=(type="지출")=>{ setQuickAddType(type); setShowQuickAdd(true); };
  const [sidebarOpen,setSidebarOpen]=useState(true);

  // ── 온보딩: localStorage 플래그로 최초 1회만 표시
  const [showOnboarding,setShowOnboarding]=useState(()=>!localStorage.getItem(OB_KEY));
  const [showQuickAdd, setShowQuickAdd] = useState(false);
  const [showPrivacy, setShowPrivacy] = useState(false);
  const [showCmd, setShowCmd] = useState(false);

  // ── Ctrl+K / ⌘K 커맨드 팔레트 단축키
  useEffect(()=>{
    const handler=(e)=>{
      if((e.ctrlKey||e.metaKey)&&e.key==="k"){
        e.preventDefault();
        setShowCmd(v=>!v);
      }
    };
    window.addEventListener("keydown",handler);
    return ()=>window.removeEventListener("keydown",handler);
  },[]);

  // ── 월간 리포트 배너 탭 이동 이벤트
  useEffect(()=>{
    const handler=(e)=>setTab(e.detail);
    window.addEventListener("season-settab",handler);
    return ()=>window.removeEventListener("season-settab",handler);
  },[]);

  // ── 다크/라이트 테마
  // 다크 → 라이트 → 자동(휴대폰·PC 설정 따라감) 순서로 전환
  const [theme,setTheme]=useState(()=>localStorage.getItem("season-theme")||"dark");
  const [systemDark,setSystemDark]=useState(()=>{try{return window.matchMedia("(prefers-color-scheme: dark)").matches;}catch{return true;}});
  useEffect(()=>{
    let mq; try{mq=window.matchMedia("(prefers-color-scheme: dark)");}catch{return;}
    const on=(e)=>setSystemDark(e.matches);
    mq.addEventListener?.("change",on);
    return ()=>mq.removeEventListener?.("change",on);
  },[]);
  const appliedTheme=theme==="auto"?(systemDark?"dark":"light"):theme;
  useEffect(()=>{
    document.documentElement.setAttribute("data-theme",appliedTheme);
    localStorage.setItem("season-theme",theme);
  },[theme,appliedTheme]);
  const toggleTheme=()=>setTheme(t=>t==="dark"?"light":t==="light"?"auto":"dark");
  const themeIcon=theme==="auto"?"🌓":theme==="dark"?"🌙":"☀️";
  const themeLabel=theme==="auto"?"테마: 자동 (기기 설정) · 누르면 다크":theme==="dark"?"테마: 다크 · 누르면 라이트":"테마: 라이트 · 누르면 자동";

  const [session,setSession]=useState(null);
  const [authLoading,setAuthLoading]=useState(true);
  const [syncState,setSyncState]=useState("");
  const [cloudReady,setCloudReady]=useState(false);
  const [showFab,setShowFab]=useState(false);
  const [showMobileMore,setShowMobileMore]=useState(false);

  // ── 가족과 함께 보기: 내 가계부 / 함께 보는 가계부 전환, 초대 링크(?join=코드) ──
  const household=useHousehold(session);
  const [bookView,setBookView]=useState(()=>{try{return localStorage.getItem("season-book-view")||"me";}catch{return "me";}});
  useEffect(()=>{try{localStorage.setItem("season-book-view",bookView);}catch{}},[bookView]);
  const sharedMembership=bookView!=="me"?household.joined.find(j=>j.owner_id===bookView):null;
  const bookSwitcher=(extra={})=>household.joined.length>0?(
    <select className="book-switcher" aria-label="보는 가계부" value={sharedMembership?bookView:"me"} onChange={e=>setBookView(e.target.value)}
      style={{width:"auto",padding:"4px 8px",fontSize:13,fontWeight:600,...extra}}>
      <option value="me">📒 내 가계부</option>
      {household.joined.map(j=><option key={j.owner_id} value={j.owner_id}>👪 {j.owner_label||"대표"}님 가계부</option>)}
    </select>):null;
  // 메뉴를 누르면 내 가계부 화면으로 (처음 열 때는 마지막에 보던 가계부 유지)
  const tabMountedRef=useRef(false);
  useEffect(()=>{ if(!tabMountedRef.current){tabMountedRef.current=true;return;} setBookView("me"); },[tab]);
  useEffect(()=>{ if(bookView!=="me"&&household.loaded&&!household.joined.some(j=>j.owner_id===bookView)) setBookView("me"); },[bookView,household.joined,household.loaded]);
  const [pendingJoin,setPendingJoin]=useState(()=>{
    try{
      const q=new URLSearchParams(window.location.search).get("join");
      if(q){ localStorage.setItem("season-pending-join",q); const u=new URL(window.location.href); u.searchParams.delete("join"); window.history.replaceState(null,"",u.toString()); }
      return normalizeInviteCode(q||localStorage.getItem("season-pending-join")||"");
    }catch{return "";}
  });
  const clearPendingJoin=()=>{setPendingJoin("");try{localStorage.removeItem("season-pending-join");}catch{}};

  useEffect(()=>{ saveData(data); },[data]);

  // 첫 화면이 뜬 뒤 한가할 때 빠른 입력·분석 화면을 미리 받아 둠 → 버튼을 누르면 바로 열림
  useEffect(()=>{
    const idle=window.requestIdleCallback||((fn)=>setTimeout(fn,2500));
    const id=idle(()=>{import("./tabs/QuickAddModal.jsx").catch(()=>{});loadDashboardModule().catch(()=>{});});
    return()=>{try{(window.cancelIdleCallback||clearTimeout)(id);}catch{}};
  },[]);

  // ── 시작 체크리스트: 버튼을 누르면 해당 화면으로 이동하고 그 칸까지 스크롤
  const setupStatus=useSetupStatus(session);
  const [scrollTarget,setScrollTarget]=useState("");
  useEffect(()=>{
    if(!scrollTarget)return;
    let tries=0;
    const t=setInterval(()=>{
      const el=document.getElementById(scrollTarget);
      if(el||++tries>30){clearInterval(t);setScrollTarget("");}
      if(el){el.scrollIntoView({behavior:"smooth",block:"start"});el.classList.add("setup-highlight");setTimeout(()=>el.classList.remove("setup-highlight"),2400);}
    },100);
    return()=>clearInterval(t);
  },[scrollTarget,tab]);
  const openLogin=()=>{
    window.scrollTo({top:0,behavior:"smooth"});
    if(window.matchMedia?.("(max-width: 768px)").matches){document.getElementById("__authbar_mobile_state")?.click();return;}
    setTimeout(()=>document.querySelector(".auth-input")?.focus(),300);
  };
  const markSetup=(patch)=>update(d=>({...d,settings:{...d.settings,setup:{...(d.settings?.setup||{}),...patch}}}));
  const handleSetupAction=(step)=>{
    const a=step?.action||"";
    if(a==="quickAdd")return openQuickAdd("지출");
    if(a==="login")return openLogin();
    if(a.startsWith("tab:")){
      const [t,anchor]=a.slice(4).split("#");
      setTab(t);
      if(anchor)setScrollTarget(`setup-${anchor}`);
      else window.scrollTo({top:0});
    }
  };
  // 예산 화면을 한 번 열어 보면 '예산 확인' 완료
  useEffect(()=>{ if(tab==="budget"&&!data.settings?.setup?.budget) markSetup({budget:true}); },[tab]);

  useEffect(()=>{
    if(!supabase){setAuthLoading(false);return;}
    supabase.auth.getSession().then(({data:{session:s}})=>{setSession(s);setAuthLoading(false);});
    const {data:{subscription}}=supabase.auth.onAuthStateChange((_,s)=>setSession(s));
    return()=>subscription.unsubscribe();
  },[]);

  // ── 클라우드 동기화 (거래 단위, src/cloudSync.js)
  //   conflictData: {status:"choose"|"profile_conflict", options, commit, ...} — 선택 전에는 자동 저장 중지
  const [conflictData,setConflictData]=useState(null);
  const [syncNotice,setSyncNotice]=useState(null);   // 불러오기로 새로 들어온 문자 거래 안내 (AutomationRunner가 토스트로 표시)
  const baseStore=useMemo(()=>makeBaseStore(typeof window!=="undefined"?window.localStorage:null),[]);
  const dataRef=useRef(data); dataRef.current=data;
  const pushingRef=useRef(false), pushAgainRef=useRef(false);
  const conflictRef=useRef(null); conflictRef.current=conflictData;

  const loadCloudData=async()=>{
    if(!supabase||!session?.user)return;
    setCloudReady(false);
    setSyncState("불러오는 중...");
    try{
      const r=await pullCloud({supabase,userId:session.user.id,localData:dataRef.current,baseStore,migrate:migrateData});
      if(r.status==="choose"||r.status==="profile_conflict"){
        setConflictData(r);
        setSyncState(r.status==="choose"?"선택 필요":"설정 충돌");
        return;                                  // 선택할 때까지 자동 저장 안 함
      }
      if(r.status==="merged"){
        const before=new Set((dataRef.current.transactions||[]).map(t=>String(t.id)));
        const fromSms=(r.data.transactions||[]).filter(t=>t.smsImported&&!before.has(String(t.id)));
        if(fromSms.length) setSyncNotice({at:Date.now(),items:fromSms});
        setData(r.data);
      }
      const s=r.stats;
      setSyncState(r.status==="new"?"새 계정 — 이 기기 데이터 업로드":
        r.legacyMigration?"거래내역 새 저장 방식으로 이전 중":
        s&&(s.fromServer||s.removedByServer)?`불러오기 완료 (다른 기기 변경 ${s.fromServer+s.removedByServer}건 반영)`:"불러오기 완료");
      setCloudReady(true);
      setTimeout(()=>saveCloudData(false),0);   // 병합 결과 중 이 기기에만 있던 변경을 바로 업로드
    }catch(e){
      setSyncState("불러오기 실패");
      console.warn("[sync] pull 실패:",e);
    }
  };

  const resolveConflict=(choice)=>{
    if(!conflictData)return;
    conflictData.commit();
    setData(conflictData.options[choice]);
    setSyncState(choice==="server"?"서버 데이터 사용":choice==="merged"?"이 기기 거래와 합침":"이 기기 데이터 유지");
    setConflictData(null);
    setCloudReady(true);
  };

  const saveCloudData=async(manual=true)=>{
    if(!supabase||!session?.user)return;
    if(conflictRef.current){setSyncState("먼저 동기화 방법을 선택해주세요");return;}   // 선택 전 저장 금지('저장' 버튼 포함)
    if(pushingRef.current){pushAgainRef.current=true;return;}   // 저장 중이면 끝난 뒤 한 번 더
    pushingRef.current=true;
    setSyncState("저장 중...");
    try{
      const r=await pushCloud({supabase,userId:session.user.id,data:dataRef.current,baseStore,manual});
      if(r.needsPull){pushingRef.current=false;return loadCloudData();}
      if(!r.ok){setSyncState("저장 실패");console.warn("[sync] push 실패:",r.message);}
      else if(r.heldDeletes){setSyncState(r.message);}
      else setSyncState(manual?"수동 저장 완료":(r.upserted||r.deleted||r.profileSaved)?"자동 저장 완료":"동기화됨");
    }catch(e){
      setSyncState("저장 실패");
      console.warn("[sync] push 오류:",e);
    }finally{
      pushingRef.current=false;
      if(pushAgainRef.current){pushAgainRef.current=false;setTimeout(()=>saveCloudData(false),0);}
    }
  };
  useEffect(()=>{if(session?.user)loadCloudData();else{setCloudReady(false);setConflictData(null);}},[session?.user?.id]);
  // 앱으로 돌아오면 서버 쪽 변경(단축어로 들어온 문자 거래, 서버가 만든 고정거래 등)을 다시 불러옴 (1분에 최대 1번)
  const loadRef=useRef(null); loadRef.current=loadCloudData;
  const lastPullRef=useRef(0);
  const readyRef=useRef(false); readyRef.current=!!(session?.user&&cloudReady&&!conflictData);
  useEffect(()=>{
    const onVisible=()=>{
      if(document.visibilityState!=="visible"||!readyRef.current||pushingRef.current)return;
      if(Date.now()-lastPullRef.current<60000)return;
      lastPullRef.current=Date.now();
      loadRef.current?.();
    };
    document.addEventListener("visibilitychange",onVisible);
    return()=>document.removeEventListener("visibilitychange",onVisible);
  },[]);
  useEffect(()=>{
    if(!supabase||!session?.user||!cloudReady||conflictData)return;
    const t=setTimeout(()=>saveCloudData(false),900);
    return()=>clearTimeout(t);
  },[data,session?.user?.id,cloudReady,conflictData]);

  const update=(fn)=>setData(prev=>migrateData(fn(prev)));

  // ── 온보딩 완료 핸들러
  const handleOnboardingComplete=({ newSettings={}, newAssets=[], userName="" }={})=>{
    if(Object.keys(newSettings).length > 0 || newAssets.length > 0 || userName) {
      update(d=>({
        ...d,
        settings: { ...d.settings, ...newSettings, ...(userName ? { userName } : {}) },
        assets: newAssets.length > 0
          ? [...d.assets.filter(a=>a.note!=="온보딩 입력"), ...newAssets]
          : d.assets,
      }));
    }
    setShowOnboarding(false);
    setTab("dashboard");
  };
  const accountOptions=useMemo(()=>data.accounts.filter(a=>a.active),[data.accounts]);
  const accountNamesIn=useMemo(()=>accountOptions.filter(a=>a.type!=="카드").map(a=>a.name),[accountOptions]);
  const accountNamesOut=useMemo(()=>accountOptions.map(a=>a.name),[accountOptions]);

  const dashboard=useMemo(()=>calcDashboard(data,thisMonthISO()),[data.transactions,data.assets,data.portfolio,data.settings]);

  const validations=useMemo(()=>{
    const accountNames = data.accounts.map(a=>String(a.name||"").trim()).filter(Boolean);
    const duplicateAccountNames = accountNames.length - new Set(accountNames).size;
    const assetNames = data.assets.map(a=>String(a.name||"").trim()).filter(Boolean);
    const duplicateAssetNames = assetNames.length - new Set(assetNames).size;
    const validAccounts = new Set(accountNames);
    const today = todayISO();
    const targetWeightSum = (data.settings?.investmentTargets||[]).reduce((sum,t)=>sum+n(t.targetWeight),0);
    const legacyWeightSum = n(data.settings?.targetNasdaqWeight)+n(data.settings?.targetNasdaqHWeight)+n(data.settings?.targetDividendWeight);
    const fx = n(data.settings?.fxUsdKrw);
    const usdHoldings = data.portfolio.filter(p=>normalizeCurrency(p.currency)==="USD" || STOCK_MASTER.find(s=>s.name===p.name||s.symbol===p.symbol)?.currency==="USD");
    const badReturnSettings = [data.settings?.annualReturnNasdaq,data.settings?.annualReturnDividend,data.settings?.postRetirementReturn]
      .filter(v=>n(v)<-0.8 || n(v)>1).length;
    return [
      {item:"거래내역 필수값 누락",count:data.transactions.filter(t=>t.type&&(!t.cat1||!t.cat2)).length,where:"거래내역",desc:"구분 선택 시 대분류/소분류 필수"},
      {item:"거래 금액 오류",count:data.transactions.filter(t=>t.amount!==""&&n(t.amount)<=0).length,where:"거래내역",desc:"금액은 0보다 커야 합니다"},
      {item:"거래 날짜 오류",count:data.transactions.filter(t=>!t.date || String(t.date).length<10 || String(t.date)>today).length,where:"거래내역",desc:"날짜 누락 또는 미래일자는 확인이 필요합니다"},
      {item:"수입 계좌 누락",count:data.transactions.filter(t=>t.type==="수입"&&!t.inAccount).length,where:"거래내역",desc:"수입은 입금계좌가 필요합니다"},
      {item:"지출 계좌 누락",count:data.transactions.filter(t=>t.type==="지출"&&!t.outAccount).length,where:"거래내역",desc:"지출은 출금계좌가 필요합니다"},
      {item:"존재하지 않는 계좌 참조",count:data.transactions.filter(t=>(t.inAccount&&!validAccounts.has(t.inAccount))||(t.outAccount&&!validAccounts.has(t.outAccount))).length,where:"거래내역",desc:"거래내역 계좌명이 계좌관리 목록에 없습니다"},
      {item:"자산이동 계좌 누락",count:data.transactions.filter(t=>t.type==="자산이동"&&(!t.inAccount||!t.outAccount)).length,where:"거래내역",desc:"자산이동은 입출금 계좌 모두 필요"},
      {item:"동일 계좌 이체",count:data.transactions.filter(t=>t.type==="자산이동"&&t.inAccount&&t.outAccount&&t.inAccount===t.outAccount).length,where:"거래내역",desc:"입금계좌와 출금계좌가 같으면 이동거래가 성립하지 않습니다"},
      {item:"계좌명 중복",count:duplicateAccountNames,where:"계좌관리",desc:"같은 계좌명이 있으면 거래 연결이 틀어질 수 있습니다"},
      {item:"자산/부채 이름 중복",count:duplicateAssetNames,where:"자산·부채",desc:"같은 이름의 항목이 중복되었습니다"},
      {item:"자산/부채 금액 오류",count:data.assets.filter(a=>n(a.current)<0||n(a.previous)<0).length,where:"자산·부채",desc:"자산·부채 현재/전월 금액은 음수일 수 없습니다"},
      {item:"포트폴리오 수량 오류",count:data.portfolio.filter(p=>n(p.qty)<0||n(p.avgPrice)<0||n(p.currentPrice)<0).length,where:"포트폴리오",desc:"수량·평균단가·현재가는 음수일 수 없습니다"},
      {item:"포트폴리오 현재가 미입력",count:data.portfolio.filter(p=>n(p.qty)>0&&n(p.currentPrice||0)<=0).length,where:"포트폴리오",desc:"보유 수량 있으면 현재가 필요"},
      {item:"USD 환율 누락",count:usdHoldings.length>0&&fx<=0?usdHoldings.length:0,where:"시장데이터",desc:"해외자산 원화평가를 위해 USD/KRW 환율이 필요합니다"},
      {item:"투자 목표 비중 100% 초과",count:targetWeightSum>1.000001?1:0,where:"설정",desc:`목표 비중 합계 ${(targetWeightSum*100).toFixed(1)}%입니다. 100% 이하로 조정하는 것을 권장합니다`},
      {item:"기본 목표 비중 100% 초과",count:legacyWeightSum>1.000001?1:0,where:"설정",desc:`나스닥/배당 기본 비중 합계 ${(legacyWeightSum*100).toFixed(1)}%입니다`},
      {item:"기대수익률 입력 범위 오류",count:badReturnSettings,where:"설정",desc:"연 수익률은 -80%~100% 범위에서 점검하세요. 화면 입력은 % 기준입니다"},
      {item:"예산 금액 오류",count:data.budgets.filter(b=>n(b.budget)<0||n(b.targetWeight)<0||n(b.targetWeight)>1).length,where:"예산",desc:"예산은 0 이상, 목표비중은 0~100%여야 합니다"},
      {item:"목표 이벤트 금액 오류",count:data.events.filter(e=>n(e.amountNeeded)<0||n(e.currentPrepared)<0||n(e.currentPrepared)>n(e.amountNeeded)&&n(e.amountNeeded)>0).length,where:"목표",desc:"목표금액·준비금액의 음수 또는 초과값을 확인하세요"},
    ];
  },[data.transactions,data.accounts,data.assets,data.portfolio,data.budgets,data.events,data.settings]);

  const budgetAnalysis=useMemo(()=>calcBudgetAnalysis(data,thisMonthISO()),[data.transactions,data.budgets]);

  // (예산 초과 알림은 서버가 휴대폰 알림으로 보냄 — 화면을 열자마자 권한을 묻던 방식은 없앰)

  const monthlySeries=useMemo(()=>calcMonthlySeries(data.transactions),[data.transactions]);

  // ── 이상 지출 탐지: 전달 대비 카테고리별 150% 이상 급증 감지
  const anomalyAlerts=useMemo(()=>{
    if(monthlySeries.length<2)return[];
    const months=[...new Set(data.transactions.map(t=>monthOf(t.date)).filter(Boolean))].sort();
    if(months.length<2)return[];
    const cur=months[months.length-1];
    const prev=months[months.length-2];
    const catMap=(month)=>{
      const m={};
      data.transactions.filter(t=>monthOf(t.date)===month&&t.type==="지출").forEach(t=>{
        m[t.cat1]=(m[t.cat1]||0)+n(t.amount);
      });
      return m;
    };
    const curCats=catMap(cur);
    const prevCats=catMap(prev);
    const alerts=[];
    Object.entries(curCats).forEach(([cat,curAmt])=>{
      const prevAmt=prevCats[cat]||0;
      if(prevAmt<=0||curAmt<=0)return;
      const ratio=curAmt/prevAmt;
      if(ratio>=1.5&&curAmt>=50000){
        alerts.push({
          cat,curAmt,prevAmt,ratio,
          level:ratio>=2?"danger":"warn",
          msg:`${cat} 지출이 전달보다 ${Math.round((ratio-1)*100)}% 증가했습니다 (${fmt(prevAmt)}→${fmt(curAmt)})`,
        });
      }
    });
    return alerts.sort((a,b)=>b.ratio-a.ratio);
  },[data.transactions,monthlySeries]);

  const financialAnalysis=useMemo(()=>calcFinancialAnalysis(data),[data.portfolio,data.settings]);

  const taxAnalysis=useMemo(()=>calcTaxAnalysis(data),[data.portfolio,data.settings]);

  const eventAnalysis=useMemo(()=>calcEventAnalysis(data),[data.events,data.settings.currentAge]);

  const futureSim=useMemo(()=>calcFutureSim(data.settings),[data.settings]);

  const dashboardDetail=useMemo(()=>{
    const emergencyFund=data.assets.filter(a=>a.kind==="자산"&&a.includeInEmergency).reduce((s,a)=>s+n(a.current),0);
    const liquidAssets=data.assets.filter(a=>a.kind==="자산"&&["현금성","은행예금"].includes(a.category)).reduce((s,a)=>s+n(a.current),0);
    const last6=monthlySeries.slice(-6);
    const avgIncome=last6.length?last6.reduce((s,r)=>s+r.income,0)/last6.length:0;
    const avgExpense=last6.length?last6.reduce((s,r)=>s+r.expense,0)/last6.length:0;
    const avgNet=last6.length?last6.reduce((s,r)=>s+r.net,0)/last6.length:0;
    const accountBalances=data.accounts.filter(a=>a.active).map(a=>({...a,balance:data.assets.find(x=>x.name===a.name)?n(data.assets.find(x=>x.name===a.name).current):0}));
    const assetCategoryBreakdown={};data.assets.filter(a=>a.kind==="자산").forEach(a=>{const c=a.category||"기타";assetCategoryBreakdown[c]=(assetCategoryBreakdown[c]||0)+n(a.current);});
    const over=budgetAnalysis.filter(b=>b.status==="초과").length,warn=budgetAnalysis.filter(b=>b.status==="주의").length;
    const recentTx=[...data.transactions].sort((a,b)=>String(b.date).localeCompare(String(a.date))).slice(0,8);
    const topExpenseCats=Object.entries(data.transactions.filter(t=>monthOf(t.date)===thisMonthISO()&&t.type==="지출").reduce((m,t)=>{m[t.cat1||"기타"]=(m[t.cat1||"기타"]||0)+n(t.amount);return m;},{})).map(([cat1,amount])=>({cat1,amount})).sort((a,b)=>b.amount-a.amount);
    const totalValidationIssues=validations.reduce((s,v)=>s+n(v.count),0);
    const retirementRow=futureSim.length?futureSim[futureSim.length-1]:null;
    return{emergencyFund,liquidAssets,avgIncome,avgExpense,avgNet,accountBalances,assetCategoryBreakdown,budgetSummary:{over,warn},topExpenseCats,recentTx,totalValidationIssues,retirementRow};
  },[data.transactions,data.assets,data.accounts,data.portfolio,monthlySeries,budgetAnalysis,validations,futureSim]);

  const dashboardChartData=useMemo(()=>{
    const assetBuckets=new Map();
    data.assets.filter(a=>a.kind==="자산").forEach(a=>{const l=a.category||"기타자산";assetBuckets.set(l,(assetBuckets.get(l)||0)+n(a.current));});
    if(financialAnalysis.total>0)assetBuckets.set("투자포트폴리오",(assetBuckets.get("투자포트폴리오")||0)+financialAnalysis.total);
    const assetSegments=[...assetBuckets.entries()].map(([label,value])=>({label,value})).sort((a,b)=>b.value-a.value).slice(0,6);
    const totalEventTarget=eventAnalysis.reduce((s,e)=>s+n(e.amountNeeded),0);
    const totalEventPrepared=eventAnalysis.reduce((s,e)=>s+n(e.currentPrepared),0);
    return{monthlyTrend:monthlySeries,assetSegments,retirementTarget:n(data.settings.retirementTargetAmount),retirementProjected:dashboardDetail.retirementRow?.total||0,totalEventTarget,totalEventPrepared};
  },[data.assets,data.settings.retirementTargetAmount,monthlySeries,financialAnalysis.total,eventAnalysis,dashboardDetail.retirementRow]);

  const calculationAudit=useMemo(()=>buildCalculationAudit({data,dashboard,financialAnalysis,monthlySeries,budgetAnalysis,taxAnalysis,futureSim}),[data,dashboard,financialAnalysis,monthlySeries,budgetAnalysis,taxAnalysis,futureSim]);

  const totalIssues=validations.reduce((s,v)=>s+n(v.count),0);
  const curGroup=groupOf(tab);

  // ── authLoading guard: Supabase 세션 확인 전에는 빈 화면 대신 스피너
  if(authLoading){
    return(
      <div style={{minHeight:"100dvh",display:"flex",flexDirection:"column",alignItems:"center",justifyContent:"center",background:"var(--bg)",gap:16}}>
        <style>{STYLES}</style>
        <div style={{width:48,height:48,borderRadius:"50%",border:"4px solid var(--border)",borderTopColor:"var(--accent)",animation:"spin 0.8s linear infinite"}}/>
        <div style={{fontSize:14,color:"var(--text3)"}}>앱을 불러오는 중...</div>
        <style>{`@keyframes spin{to{transform:rotate(360deg)}}`}</style>
      </div>
    );
  }

  return (
    <ToastProvider>
      {/* 앱을 열 때 자동 작업: 로그인 상태면 클라우드 불러오기가 끝난 뒤 실행 */}
      <AutomationRunner data={data} update={update} notice={syncNotice} ready={!authLoading && !showOnboarding && (!supabase || !session?.user || (cloudReady && !conflictData))}/>
    <div className="app scroll-safe-root" data-scroll-fix="MOBILE_SCROLL_FORCE_FIX_V5">
      <script dangerouslySetInnerHTML={{__html:`(function(){try{var t=localStorage.getItem('season-theme')||'dark';if(t==='auto'){t=window.matchMedia&&window.matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light';}document.documentElement.setAttribute('data-theme',t);}catch(e){}})()`}}/>
      <style>{STYLES}</style>

      {/* ── 온보딩 위자드 (최초 방문 시만) ── */}
      {showOnboarding && (
        <OnboardingWizard onComplete={handleOnboardingComplete}/>
      )}

      {/* ── 클라우드 동기화 충돌 다이얼로그 ── */}
      {conflictData&&(()=>{
        const isChoose=conflictData.status==="choose";
        const fmtT=(t)=>t?String(t).slice(0,16).replace("T"," "):"시간 알 수 없음";
        const btn={padding:"12px",borderRadius:12,fontSize:13,fontWeight:700,cursor:"pointer"};
        return(
        <div role="dialog" aria-modal="true" aria-labelledby="sync-dialog-title" style={{position:"fixed",inset:0,zIndex:99990,background:"rgba(0,0,0,.65)",display:"flex",alignItems:"center",justifyContent:"center",padding:20}}>
          <div style={{background:"var(--surface)",border:"1px solid var(--border)",borderRadius:20,padding:28,maxWidth:460,width:"100%",boxShadow:"0 24px 80px rgba(0,0,0,.4)"}}>
            {isChoose?(<>
              <div id="sync-dialog-title" style={{fontSize:20,fontWeight:800,marginBottom:8}}>이 기기와 서버의 가계부가 달라요</div>
              <p style={{fontSize:13,color:"var(--text2)",lineHeight:1.6,marginBottom:14}}>
                이 계정으로 이 기기에서 처음 동기화합니다.
                {conflictData.localOnlyCount>0&&<> 이 기기에만 있는 거래가 <b>{conflictData.localOnlyCount}건</b> 있어요.</>}
                {conflictData.profileDiffers&&<> 계좌·예산·자산·설정도 서버와 달라요.</>}
                <br/>다른 계정으로 쓰던 기기라면 <b>서버 데이터만 사용</b>을 고르세요.
              </p>
              {conflictData.profileDiffers&&(
                <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:10,marginBottom:14}}>
                  <div style={{padding:"10px 12px",borderRadius:12,border:"1px solid var(--border)",background:"var(--surface2)"}}>
                    <div style={{fontSize:11,fontWeight:700,color:"var(--text3)",marginBottom:4}}>📱 이 기기 마지막 저장</div>
                    <div style={{fontSize:12,color:"var(--text2)"}}>{fmtT(conflictData.localUpdatedAt)}</div>
                  </div>
                  <div style={{padding:"10px 12px",borderRadius:12,border:"1px solid var(--border)",background:"var(--surface2)"}}>
                    <div style={{fontSize:11,fontWeight:700,color:"var(--text3)",marginBottom:4}}>☁️ 서버 마지막 저장</div>
                    <div style={{fontSize:12,color:"var(--text2)"}}>{fmtT(conflictData.remoteUpdatedAt)}</div>
                  </div>
                </div>
              )}
              <div style={{display:"grid",gap:8}}>
                {conflictData.profileDiffers&&(
                  <button onClick={()=>resolveConflict("local")} style={{...btn,border:"none",background:"var(--accent-strong,#4f5fe6)",color:"#fff",textAlign:"left"}}>📱 이 기기 그대로 쓰기<span style={{display:"block",fontSize:11,fontWeight:500,opacity:.9}}>이 기기의 계좌·예산·설정 + 양쪽 거래 모두 → 서버에 올림</span></button>
                )}
                {conflictData.localOnlyCount>0&&(
                  <button onClick={()=>resolveConflict("merged")} style={{...btn,border:conflictData.profileDiffers?"1px solid var(--border)":"none",background:conflictData.profileDiffers?"var(--surface2)":"var(--accent-strong,#4f5fe6)",color:conflictData.profileDiffers?"var(--text)":"#fff",textAlign:"left"}}>➕ 서버 설정 + 거래 {conflictData.localOnlyCount}건 합치기</button>
                )}
                <button onClick={()=>resolveConflict("server")} style={{...btn,border:"1px solid var(--border)",background:"var(--surface2)",color:"var(--text)",textAlign:"left"}}>☁️ 서버 데이터만 사용</button>
              </div>
              <p style={{fontSize:11,color:"var(--text3)",marginTop:12,textAlign:"center"}}>고르기 전에는 서버에 아무것도 저장하지 않아요. 걱정되면 먼저 설정 → 백업·데이터에서 내보내기 하세요.</p>
            </>):(<>
              <div id="sync-dialog-title" style={{fontSize:20,fontWeight:800,marginBottom:8}}>설정이 두 기기에서 다르게 바뀌었어요</div>
              <p style={{fontSize:13,color:"var(--text2)",lineHeight:1.6,marginBottom:20}}>
                계좌·자산·포트폴리오·설정 등을 이 기기와 다른 기기에서 각각 고쳤습니다. 어느 쪽을 쓸까요?<br/>
                <b>거래내역은 양쪽 모두 자동으로 합쳐졌습니다.</b>
              </p>
              <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:10,marginBottom:16}}>
                <div style={{padding:"12px 14px",borderRadius:12,border:"1px solid var(--border)",background:"var(--surface2)"}}>
                  <div style={{fontSize:11,fontWeight:700,color:"var(--text3)",marginBottom:4}}>📱 이 기기</div>
                  <div style={{fontSize:12,color:"var(--text2)"}}>{fmtT(conflictData.localUpdatedAt)}</div>
                </div>
                <div style={{padding:"12px 14px",borderRadius:12,border:"1px solid var(--border)",background:"var(--surface2)"}}>
                  <div style={{fontSize:11,fontWeight:700,color:"var(--text3)",marginBottom:4}}>☁️ 다른 기기(서버)</div>
                  <div style={{fontSize:12,color:"var(--text2)"}}>{fmtT(conflictData.remoteUpdatedAt)}</div>
                </div>
              </div>
              <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:10}}>
                <button onClick={()=>resolveConflict("local")} style={{...btn,border:"1px solid var(--border)",background:"var(--surface2)",color:"var(--text)"}}>📱 이 기기 설정 유지</button>
                <button onClick={()=>resolveConflict("server")} style={{...btn,border:"none",background:"var(--accent)",color:"#fff"}}>☁️ 서버 설정 사용</button>
              </div>
            </>)}
          </div>
        </div>);
      })()}

      {/* ── 모바일 전용 헤더 ── */}
      <header className="mobile-header">
        <div className="mobile-header-left">
          <div className="mobile-header-logo">S</div>
          <span className="mobile-header-title">{sharedMembership?"함께 보는 가계부":pageTitle(tab)}</span>
        </div>
        <div className="mobile-header-right">
          {bookSwitcher({maxWidth:140,fontSize:12,padding:"3px 6px"})}
          {dashboard.net!==0&&(
            <span className={`mobile-header-badge ${dashboard.net>=0?"surplus":"deficit"}`}>
              {dashboard.net>=0?"▲":"▼"} {fmt(Math.abs(dashboard.net)/10000)}만
            </span>
          )}
          <button className={`mobile-header-sync ${!session?.user?"offline":""}`} onClick={()=>{const el=document.getElementById("__authbar_mobile_state");if(el)el.click();}}>
            ☁️ <span>{session?.user?"연결됨":"로그인"}</span>
          </button>
          <button className="mobile-header-theme" onClick={toggleTheme} aria-label={themeLabel} title={themeLabel}>
            {themeIcon}
          </button>
        </div>
      </header>

      {/* ── 모바일 하단 탭바: 홈 / 가계부 / 자산 / 분석 / 더보기(자동화·설정) ── */}
      <nav className="mobile-tabbar" aria-label="주 메뉴">
        <div className="mobile-tabbar-inner">
          {[...GROUPS.slice(0,4),{id:"__more__",icon:"☰",short:"더보기",label:"더보기"}].map(g=>{
            const active=g.id==="__more__"?["auto","settings"].includes(curGroup.id):curGroup.id===g.id;
            return (
              <button key={g.id} type="button" className={`mobile-tab-btn ${active?"active":""}`} aria-label={g.label} aria-current={active&&g.id!=="__more__"?"page":undefined}
                onClick={g.id==="__more__"?()=>setShowMobileMore(true):()=>setTab(curGroup.id===g.id?g.tabs[0]:lastTabOf(g))}>
                <div className="mobile-tab-icon-wrap"><span className="mobile-tab-icon" aria-hidden="true">{g.icon}</span></div>
                <span className="mobile-tab-label">{g.short}</span>
                {g.id==="__more__"&&totalIssues>0&&<span className="mobile-tab-dot"/>}
              </button>
            );
          })}
        </div>
      </nav>

      {/* ── 모바일 더보기 시트: 모든 화면을 묶음별로 ── */}
      {showMobileMore&&(
        <>
          <div className="mobile-more-sheet-overlay" onClick={()=>setShowMobileMore(false)}/>
          <div className="mobile-more-sheet" role="dialog" aria-modal="true" aria-label="전체 메뉴">
            <div className="mobile-more-handle"/>
            {[...GROUPS.slice(4),...GROUPS.slice(1,4)].map(group=>(
              <div key={group.id} style={{marginBottom:14}}>
                <div className="mobile-more-section">{group.label}</div>
                <div className="mobile-more-grid">
                  {group.tabs.map(id=>(
                    <button key={id} type="button" className={`mobile-more-item ${tab===id?"active":""}`} onClick={()=>{setTab(id);setShowMobileMore(false);}} aria-label={TAB_INFO[id].label} aria-current={tab===id?"page":undefined}>
                      <div className="mobile-more-icon" aria-hidden="true">{TAB_INFO[id].icon}</div>
                      <span>{TAB_INFO[id].label}</span>
                      {id==="data"&&totalIssues>0&&<span style={{fontSize:9,color:"var(--red)",fontWeight:900}}>●</span>}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </>
      )}

      <div className="shell">
        {/* Sidebar */}
        <nav aria-label="메뉴" className={`sidebar ${sidebarOpen ? "" : "collapsed"}`}>
          <div className="sidebar-logo">
            <div className="logo-mark">S</div>
            <div className="logo-copy">
              <div className="logo-text">Season Finance</div>
              <div className="logo-sub">통합 자산관리</div>
            </div>
          </div>
          <button className="sidebar-toggle" type="button" onClick={() => setSidebarOpen((v) => !v)} aria-label={sidebarOpen ? "사이드바 접기" : "사이드바 펼치기"}>
            <span className="toggle-glyph">{sidebarOpen ? "⟨" : "⟩"}</span>
          </button>
          {GROUPS.map(g=>{
            const active=curGroup.id===g.id;
            return (
              <button key={g.id} type="button" className={`nav-item ${active?"active":""}`} data-tip={g.label} title={sidebarOpen ? "" : g.label} onClick={()=>setTab(active?g.tabs[0]:lastTabOf(g))} aria-label={g.label} aria-current={active?"page":undefined}>
                <span className="nav-icon" aria-hidden="true">{g.icon}</span>
                <span className="nav-label">{g.label}</span>
                {g.id==="settings"&&totalIssues>0&&<span className="nav-dot"/>}
              </button>
            );
          })}
        </nav>

        {/* Main */}
        <div className={`main ${sidebarOpen ? "" : "expanded"}`}>
          <AuthBar session={session} syncState={syncState} onLoadCloud={loadCloudData} onSaveCloud={()=>saveCloudData(true)}/>
          <div className="topbar">
            <div className="topbar-title">{sharedMembership?"함께 보는 가계부":pageTitle(tab)}</div>
            <div className="topbar-right">
              {bookSwitcher()}
              <button className="topbar-search-btn" onClick={()=>setShowCmd(true)} title="검색 (Ctrl+K)">
                🔍 <span className="topbar-search-label">검색</span>
                <kbd className="topbar-kbd">⌘K</kbd>
              </button>
              <span style={{fontSize:12,color:"var(--text3)"}}>{thisMonthISO()}</span>
              {dashboard.net!==0&&(
                <span className={`badge ${dashboard.net>=0?"badge-green":"badge-red"}`}>
                  이번달 {dashboard.net>=0?"흑자":"적자"} {fmt(Math.abs(dashboard.net))}원
                </span>
              )}
              <button
                className="theme-toggle"
                onClick={toggleTheme}
                title={themeLabel}
                aria-label={themeLabel}
              >
                {themeIcon}
              </button>
            </div>
          </div>

          <div className="page">
            <JoinBanner code={pendingJoin} session={session} onClose={clearPendingJoin} onJoined={(r)=>{clearPendingJoin();if(r?.owner_id)setBookView(r.owner_id);}}/>
            {!sharedMembership&&curGroup.tabs.length>1&&(
              <div className="subtabs" role="tablist" aria-label={`${curGroup.label} 화면`}>
                {curGroup.tabs.map(id=>(
                  <button key={id} type="button" role="tab" className={`subtab ${tab===id?"active":""}`} aria-selected={tab===id} aria-label={TAB_INFO[id].label} onClick={()=>setTab(id)}>
                    <span aria-hidden="true">{TAB_INFO[id].icon}</span> {TAB_INFO[id].label}
                  </button>
                ))}
              </div>
            )}
            <Suspense fallback={<TabLoading/>}>
            {sharedMembership?<SharedBook key={sharedMembership.owner_id} session={session} membership={sharedMembership} onBack={()=>setBookView("me")}/>:<>
            {tab==="dashboard"&&<HomeTab data={data} session={session} setupStatus={setupStatus} onSetupAction={handleSetupAction}
              onSnoozeSetup={()=>markSetup({snoozedUntil:snoozeUntil()})} onQuickAdd={openQuickAdd} onNavigate={setTab}
              renderTop={()=><>
                <ReviewInbox data={data} update={update}/>
                <CardBillCard data={data} update={update}/>
                <ForecastCard data={data}/>
                <RecurringCard data={data} update={update}/>
              </>}
              renderDetail={()=><DashboardTab data={data} update={update} dashboard={dashboard} dashboardDetail={dashboardDetail} dashboardChartData={dashboardChartData} financialAnalysis={financialAnalysis} budgetAnalysis={budgetAnalysis} monthlySeries={monthlySeries} eventAnalysis={eventAnalysis} taxAnalysis={taxAnalysis} futureSim={futureSim} anomalyAlerts={anomalyAlerts}/>}/>}
            {tab==="goals"&&<GoalFundingTab data={data} update={update} dashboard={dashboard} dashboardDetail={dashboardDetail} futureSim={futureSim}/>}
            {tab==="cfo"&&<CFOCenterTab data={data} dashboard={dashboard} dashboardDetail={dashboardDetail} financialAnalysis={financialAnalysis} budgetAnalysis={budgetAnalysis} taxAnalysis={taxAnalysis} futureSim={futureSim}/>}
            {tab==="automation"&&<AutomationSystemTab data={data} update={update} dashboard={dashboard} dashboardDetail={dashboardDetail} financialAnalysis={financialAnalysis} budgetAnalysis={budgetAnalysis} taxAnalysis={taxAnalysis} futureSim={futureSim}/>}
            {tab==="transactions"&&<TransactionsTab data={data} update={update} accountNamesIn={accountNamesIn} accountNamesOut={accountNamesOut}/>}
            {tab==="assets"&&<AssetsTab data={data} update={update}/>}
            {tab==="portfolio"&&<PortfolioTab data={data} update={update} accountOptions={accountOptions} financialAnalysis={financialAnalysis}/>}
            {tab==="budget"&&<BudgetTab data={data} update={update} budgetAnalysis={budgetAnalysis}/>}
            {tab==="planning"&&<PlanningTab data={data} update={update} eventAnalysis={eventAnalysis} dashboard={dashboard}/>}
            {tab==="professional"&&<ProfessionalTab data={data} dashboard={dashboard} dashboardDetail={dashboardDetail} monthlySeries={monthlySeries}/>}
            {tab==="risk"&&<Step2MddRiskPanel data={data} financialAnalysis={financialAnalysis}/>}
            {tab==="analysis"&&<Suspense fallback={<TabLoading/>}><AnalysisTab data={data} monthlySeries={monthlySeries} budgetAnalysis={budgetAnalysis} financialAnalysis={financialAnalysis} dashboardDetail={dashboardDetail}/></Suspense>}
            {tab==="tax"&&<TaxTab data={data} update={update} taxAnalysis={taxAnalysis} futureSim={futureSim}/>}
            {tab==="simulation"&&<SimulationTab data={data} futureSim={futureSim}/>}
            {tab==="monthlyReport"&&<MonthlyReportTab data={data} monthlySeries={monthlySeries} budgetAnalysis={budgetAnalysis} financialAnalysis={financialAnalysis} dashboard={dashboard} dashboardDetail={dashboardDetail} taxAnalysis={taxAnalysis}/>}
            {tab==="decision"&&<DecisionCenterTab data={data} dashboard={dashboard} dashboardDetail={dashboardDetail} financialAnalysis={financialAnalysis} budgetAnalysis={budgetAnalysis} taxAnalysis={taxAnalysis} futureSim={futureSim}/>}
            {tab==="autoSettings"&&<AutomationSettings data={data} update={update} session={session}/>}
            {tab==="settings"&&<><SetupChecklist variant="settings" data={data} session={session} status={setupStatus} onAction={handleSetupAction}/><SettingsTab data={data} update={update}/><HouseholdSettings session={session} pendingJoin={pendingJoin} onJoined={(r)=>{clearPendingJoin();if(r?.owner_id)setBookView(r.owner_id);}}/></>}
            {tab==="accounts"&&<AccountsTab data={data} update={update}/>}
            {tab==="data"&&<DataTab data={data} update={update} validations={validations} calculationAudit={calculationAudit}/>}
            </>}
            </Suspense>
          <div className="legal-footer">
            이 서비스는 <strong>투자자문업 미등록 개인 재무 현황 계산기</strong>입니다. 제공되는 모든 수치·분석·제안은 사용자가 직접 입력한 데이터를 기반으로 한 참고용이며, 투자 결정의 근거로 사용하지 마세요.
            실제 투자·세무 결정은 공인 금융전문가 또는 세무사와 상담하시기 바랍니다.
            &nbsp;|&nbsp;
            <button
              onClick={() => setShowPrivacy(true)}
              style={{background:"none",border:"none",color:"var(--accent)",cursor:"pointer",fontSize:"inherit",padding:0,textDecoration:"underline"}}
            >
              개인정보처리방침
            </button>
          </div>
          </div>
        </div>
      </div>


      {showPrivacy&&<PrivacyModal onClose={()=>setShowPrivacy(false)}/>}
      {showCmd&&<CommandPalette onNavigate={setTab} onClose={()=>setShowCmd(false)} onQuickAdd={()=>openQuickAdd("지출")}/>}
      {/* FAB 간편입력 */}
      {!showOnboarding && (
        <>
          <FabTooltipHint />
          <button
            className={showQuickAdd ? 'fab fab-open' : 'fab'}
            onClick={() => showQuickAdd ? setShowQuickAdd(false) : openQuickAdd("지출")}
            aria-label='간편 거래 입력'
            title='간편 거래 입력'
          >
            +
          </button>
          {showQuickAdd && (
            <Suspense fallback={null}>
            <QuickAddModal
              key={quickAddType}
              initialType={quickAddType}
              data={data}
              update={update}
              accountNamesIn={accountNamesIn}
              accountNamesOut={accountNamesOut}
              onClose={() => setShowQuickAdd(false)}
            />
            </Suspense>
          )}
        </>
      )}
    </div>
    </ToastProvider>
  );
}



/* FORCE_TOP_LOGIN_SCROLL_V3 */
