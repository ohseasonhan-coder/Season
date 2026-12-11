// seasonCore: shared constants, utilities, storage, charts, tabs, and UI helpers
import React, { useEffect, useMemo, useRef, useState } from "react";
import { createClient } from "@supabase/supabase-js";
import { STYLES } from "./styles/appStyles.js";
import { initialLastAutoMonth } from "./fixedAuto.js";
import { normalizeCurrency, getFxUsdKrw, getFxRate, priceToKRW, investedToKRW, getIsaUsedThisYear, calcTaxOptimization, calcCFOScoreFromMetrics, calcRetirementWithdrawal } from "./finance.js";
import {
  KOREAN_FINANCIAL_INSTITUTIONS,
  CARD_INSTITUTION_HINTS,
  SMS_CATEGORY_RULE_STORAGE_KEY,
  SMS_PATTERN_RULE_STORAGE_KEY,
  loadUserSmsCategoryRules,
  loadUserSmsPatternRules,
  normalizeSmsLine,
  detectSmsInstitution,
  parseSmsDate,
  extractSmsAmount,
  detectSmsType,
  extractSmsContent,
  findMatchedAccount,
  applyUserSmsPatternRules,
  parseSmsText,
  guessCategory,
  guessSubcategory,
  parseSmsMessages,
  parsePaymentSms,
} from "./smsParser.js";

// ─── Constants ──────────────────────────────────────────────────────────────
const STORAGE_KEY = "asset-app-final-complete-v1";
const LEGACY_STORAGE_KEYS = ["asset-app-sidebar-premium-season-fixed","asset-app-sidebar-premium-season-stock-server","asset-app-excel-parity-v1"];
const STORAGE_BACKUP_PREFIX = `${STORAGE_KEY}:backup:`;
const STORAGE_TEMP_KEY = `${STORAGE_KEY}:temp`;
const MAX_BACKUPS = 10;
const MARKET_CACHE_KEY = `${STORAGE_KEY}:market-cache`;
const MAX_MARKET_CACHE_AGE_DAYS = 14;
const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL;
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY;
const CLOUD_TABLE = "asset_app_profiles";
const AUTH_ID_DOMAIN = "season.local";
const supabase = SUPABASE_URL && SUPABASE_ANON_KEY ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY) : null;
const normalizeLoginId = (value) => String(value ?? "").trim().toLowerCase().replace(/\s+/g, "");
const isValidLoginId = (value) => /^[a-z0-9._-]{3,32}$/.test(normalizeLoginId(value));
const loginIdToAuthEmail = (value) => `${normalizeLoginId(value)}@${AUTH_ID_DOMAIN}`;
const displayAccountName = (user) => {
  const metaId = user?.user_metadata?.login_id || user?.user_metadata?.account_id;
  const email = user?.email || "";
  if (metaId) return metaId;
  if (email.endsWith(`@${AUTH_ID_DOMAIN}`)) return email.replace(`@${AUTH_ID_DOMAIN}`, "");
  return email || "계정";
};

// ─── Utils ───────────────────────────────────────────────────────────────────
// 기기 현지 날짜 (UTC 기준이면 한국 오전 9시 전에는 하루 전 날짜가 됨)
const localISODate = (d = new Date()) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0,10);
const todayISO = () => localISODate();
const thisMonthISO = () => localISODate().slice(0,7);
const uid = () => Math.random().toString(36).slice(2) + Date.now().toString(36);
const n = (v) => { const x = Number(String(v ?? "").replace(/,/g,"").trim()); return Number.isFinite(x) ? x : 0; };
const fmt = (v) => new Intl.NumberFormat("ko-KR").format(Math.round(n(v)));
const fmtPct = (v, d=1) => `${n(v).toFixed(d)}%`;

const clamp = (x,a,b) => Math.max(a,Math.min(b,x));
const monthOf = (d) => String(d || "").slice(0,7);

// ─── Default Data ─────────────────────────────────────────────────────────────
const DEFAULT_CATEGORIES = {
  수입: { 근로소득:["월급","상여금","수당","기타"], 금융소득:["이자","배당","매매차익","환급"], 기타수입:["용돈","중고판매","기타"] },
  지출: { 식비:["외식","식재료","배달","커피/간식"], 주거:["관리비","전기/가스","통신비","인터넷"], 교통:["주유","대중교통","택시","주차"], 생활:["생필품","의류","미용","의료"], 보험세금:["보험료","세금","국민연금","기타"], 가족:["육아","부모님","선물","경조사"], 취미여행:["여행","구독","문화","운동"], 기타지출:["기타"] },
  자산이동: { 계좌이체:["내계좌간이체"], 투자:["주식매수","주식매도","ETF매수","ETF매도"], 대출:["대출실행","대출상환"] },
};
const DEFAULT_SETTINGS = {
  currentAge:36, retireAge:55, lifeExpectancy:100, currentNetWorthOverride:"",
  monthlySalary1:0, monthlySalary2:0, monthlyInvestDefault:2000000,
  annualReturnNasdaq:0.12, annualReturnDividend:0.08, annualRaise:0.03, annualInflation:0.025,
  isaAnnualLimit:20000000, isaCycleYears:5, isaStartYear:2026, isaStartMonth:2, isaPensionTransferDeduction:3000000, isaPensionTransferRatio:1,
  annualPensionContribution:0, pensionAnnualTaxCreditLimit:9000000, pensionTaxCreditRate:0.165,
  annualIsaContributionCurrent:0, annualTaxableIncomeEstimate:0, annualTaxOptimizingCash:0, expectedTaxableProfitRate:0.08,
  isaTaxFreeLimit:2000000, isaTaxRate:0.099, taxableDividendTaxRate:0.154, cashTaxRate:0.154,
  targetNasdaqWeight:0.45, targetNasdaqHWeight:0.45, targetDividendWeight:0.10,
  monthlyInvestStage1:2000000, monthlyInvestStage2:2500000, monthlyInvestStage3:5000000,
  stage1Years:2, stage2Years:4, stage3Years:10,
  includeEmergencyFundInNetWorth:true, spouseEnabled:true, childrenCount:0, dependentsCount:0,
  rebalanceBandPct:5, takeProfitPct:20, dipBuy3PctAmount:1000000, dipBuy5PctAmount:1000000, dipBuy10PctAmount:1000000,
  retirementTargetAmount:2000000000,
  retirementMonthlyExpense:5000000,
  retirementTravelBucket:500000000,
  retirementTravelYears:5,
  additionalPensionEnabled:false,
  additionalPensionName:"추가 연금",
  additionalPensionMonthly:0,
  additionalPensionAnnualIncrease:0,
  postRetirementReturn:0.07,
  compareRetireAge:60,
  fxUsdKrw:0,
  fxAsOf:"",
  fxJpyKrw:0,
  fxEurKrw:0,
  fxCnyKrw:0,
  marketDataLastUpdated:"",
  marketDataMode:"auto",
  autoUpdateMarketDataOnStart:true,
  autoGenerateFixed:true,
  autoTaxUpdateEnabled:true,
  taxUpdateLastChecked:"",
  taxUpdateSummary:"",
  taxUpdateStatus:"not_checked",
  taxUpdateSource:"",
  autoTriggerEnabled:true,
  autoRebalanceTriggerEnabled:true,
  autoBuyTriggerEnabled:true,
  triggerMonthlyInvestAmount:2000000,
  triggerCashAvailable:0,
  investmentTargets:[
    { id:"target-nasdaq", name:"나스닥", expectedReturn:0.12, targetWeight:0.90, memo:"TIGER 나스닥100 / H 포함" },
    { id:"target-dividend", name:"배당", expectedReturn:0.08, targetWeight:0.10, memo:"배당 ETF" },
    { id:"target-cash", name:"현금", expectedReturn:0.03, targetWeight:0.00, memo:"KOFR·파킹통장 등" },
    { id:"target-other", name:"기타", expectedReturn:0.06, targetWeight:0.00, memo:"개별주·기타 ETF" },
  ],
};
const DEFAULT_BUDGETS = [
  { id:uid(), cat1:"식비", budget:800000, targetWeight:0.15 },
  { id:uid(), cat1:"주거", budget:400000, targetWeight:0.10 },
  { id:uid(), cat1:"교통", budget:250000, targetWeight:0.05 },
  { id:uid(), cat1:"생활", budget:300000, targetWeight:0.06 },
  { id:uid(), cat1:"보험세금", budget:500000, targetWeight:0.10 },
  { id:uid(), cat1:"가족", budget:250000, targetWeight:0.05 },
  { id:uid(), cat1:"취미여행", budget:400000, targetWeight:0.08 },
  { id:uid(), cat1:"기타지출", budget:200000, targetWeight:0.04 },
];
// 새 사용자에게 남의 목표(출산·육아 등)가 보이지 않도록 비워 둠 — 목표는 '계획·분석 → 큰 지출 계획'에서 직접 추가
const DEFAULT_EVENTS = [];
const DEFAULT_ACCOUNTS = [
  { id:uid(), name:"우리은행(급여)", type:"은행", institution:"우리은행", currency:"KRW", owner:"본인", active:true, defaultIn:true, note:"" },
  { id:uid(), name:"카카오뱅크", type:"은행", institution:"카카오뱅크", currency:"KRW", owner:"본인", active:true, defaultIn:false, note:"" },
  { id:uid(), name:"ISA", type:"증권", institution:"증권사", currency:"KRW", owner:"본인", active:true, defaultIn:false, note:"" },
  { id:uid(), name:"연금저축", type:"연금", institution:"증권사", currency:"KRW", owner:"본인", active:true, defaultIn:false, note:"" },
  { id:uid(), name:"IRP", type:"연금", institution:"증권사", currency:"KRW", owner:"본인", active:true, defaultIn:false, note:"" },
  { id:uid(), name:"신용카드", type:"카드", institution:"카드사", currency:"KRW", owner:"본인", active:true, defaultIn:false, note:"" },
];
const DEFAULT_ASSETS = [
  { id:uid(), kind:"자산", category:"현금성", name:"현금", current:0, previous:0, includeInEmergency:true, note:"" },
  { id:uid(), kind:"자산", category:"은행예금", name:"우리은행(급여)", current:0, previous:0, includeInEmergency:false, note:"" },
  { id:uid(), kind:"자산", category:"은행예금", name:"카카오뱅크", current:0, previous:0, includeInEmergency:true, note:"" },
  { id:uid(), kind:"부채", category:"카드", name:"신용카드", current:0, previous:0, includeInEmergency:false, note:"" },
];
const DEFAULT_PORTFOLIO = [
  { id:uid(), account:"ISA", name:"TIGER 나스닥100", qty:0, avgPrice:0, currentPrice:0, targetAmount:0, riskSigma:0.22, assetClass:"나스닥", memo:"" },
  { id:uid(), account:"ISA", name:"TIGER 나스닥100(H)", qty:0, avgPrice:0, currentPrice:0, targetAmount:0, riskSigma:0.22, assetClass:"나스닥", memo:"" },
  { id:uid(), account:"ISA", name:"TIGER 배당다우존스", qty:0, avgPrice:0, currentPrice:0, targetAmount:0, riskSigma:0.15, assetClass:"배당", memo:"" },
];

// ─── Data Normalization ──────────────────────────────────────────────────────
function normalizeSalaryLabel(v) { return v === "월급(승훈)" || v === "월급(정원)" || v === "월급" ? "월급" : v; }
function normalizeCategories(c) {
  const merged = { ...DEFAULT_CATEGORIES, ...(c || {}) };
  const labor = Array.isArray((merged.수입||{}).근로소득) ? merged.수입.근로소득 : [];
  merged.수입 = { ...merged.수입, 근로소득: [...new Set(labor.map(normalizeSalaryLabel))] };
  return merged;
}
function emptyData() {
  return { version:10, categories:DEFAULT_CATEGORIES, transactions:[], accounts:DEFAULT_ACCOUNTS, assets:DEFAULT_ASSETS, portfolio:DEFAULT_PORTFOLIO, budgets:DEFAULT_BUDGETS, events:DEFAULT_EVENTS, settings:DEFAULT_SETTINGS, lastSavedAt:null };
}
function migrateData(d) {
  const x = { ...emptyData(), ...d };
  x.categories = normalizeCategories(d.categories);
  // 거래 id 보장: 클라우드에 거래 1건 = 1행으로 저장하므로 id가 없거나 겹치면 새로 부여
  // (이미 고유한 id는 그대로 유지 → 반복 실행해도 값이 바뀌지 않음)
  const seenTxIds = new Set();
  x.transactions = Array.isArray(d.transactions) ? d.transactions.filter(Boolean).map((t) => {
    let id = t.id != null && String(t.id).trim() ? String(t.id).slice(0, 100) : "";
    if (!id || seenTxIds.has(id)) id = uid();
    seenTxIds.add(id);
    return { ...t, id, cat2: normalizeSalaryLabel(t.cat2) };
  }) : [];
  x.accounts = Array.isArray(d.accounts) && d.accounts.length ? d.accounts : DEFAULT_ACCOUNTS;
  x.assets = Array.isArray(d.assets) ? d.assets.map((r) => ({ includeInEmergency:false, category:r.kind==="부채"?"부채":"기타", ...r })) : DEFAULT_ASSETS;
  x.portfolio = Array.isArray(d.portfolio) ? d.portfolio.map((p) => ({ riskSigma:0.22, assetClass:"기타", ...p })) : DEFAULT_PORTFOLIO;
  x.budgets = Array.isArray(d.budgets) && d.budgets.length ? d.budgets : DEFAULT_BUDGETS;
  x.events = Array.isArray(d.events) ? d.events : DEFAULT_EVENTS;
  x.settings = { ...DEFAULT_SETTINGS, ...(d.settings||{}) };
  // 추가 연금 필드 보정: 과거 버전의 보훈연금 필드가 있으면 새 필드로 안전하게 이전
  if (d.settings) {
    if (x.settings.additionalPensionMonthly === undefined || x.settings.additionalPensionMonthly === null) {
      x.settings.additionalPensionMonthly = n(d.settings.veteransPensionMonthly);
    }
    if (x.settings.additionalPensionAnnualIncrease === undefined || x.settings.additionalPensionAnnualIncrease === null) {
      x.settings.additionalPensionAnnualIncrease = n(d.settings.veteransPensionAnnualIncrease);
    }
    if (!x.settings.additionalPensionName) x.settings.additionalPensionName = "추가 연금";
    if (x.settings.additionalPensionEnabled === undefined || x.settings.additionalPensionEnabled === null) {
      x.settings.additionalPensionEnabled = n(x.settings.additionalPensionMonthly) > 0;
    }
  }
  const legacyTargets = [
    { id:"target-nasdaq", name:"나스닥", expectedReturn:n(x.settings.annualReturnNasdaq || 0.12), targetWeight:n(x.settings.targetNasdaqWeight)+n(x.settings.targetNasdaqHWeight), memo:"기존 나스닥 목표비중에서 자동 전환" },
    { id:"target-dividend", name:"배당", expectedReturn:n(x.settings.annualReturnDividend || 0.08), targetWeight:n(x.settings.targetDividendWeight), memo:"기존 배당 목표비중에서 자동 전환" },
  ];
  x.settings.investmentTargets = Array.isArray(x.settings.investmentTargets) && x.settings.investmentTargets.length
    ? x.settings.investmentTargets.map((t,i)=>({ id:t.id||uid(), name:t.name||`전략${i+1}`, expectedReturn:n(t.expectedReturn), targetWeight:n(t.targetWeight), memo:t.memo||"" }))
    : legacyTargets;
  x.settings.autoTriggerEnabled = x.settings.autoTriggerEnabled !== false;
  x.settings.autoRebalanceTriggerEnabled = x.settings.autoRebalanceTriggerEnabled !== false;
  x.settings.autoBuyTriggerEnabled = x.settings.autoBuyTriggerEnabled !== false;
  x.settings.triggerMonthlyInvestAmount = n(x.settings.triggerMonthlyInvestAmount || x.settings.monthlyInvestDefault || x.settings.monthlyInvestStage1 || 0);
  x.settings.triggerCashAvailable = n(x.settings.triggerCashAvailable || 0);
  x.settings.fxUsdKrw = n(x.settings.fxUsdKrw || 0);
  x.settings.fxJpyKrw = n(x.settings.fxJpyKrw || 0);
  x.settings.fxEurKrw = n(x.settings.fxEurKrw || 0);
  x.settings.fxCnyKrw = n(x.settings.fxCnyKrw || 0);
  x.settings.fxAsOf = x.settings.fxAsOf || "";
  x.settings.marketDataLastUpdated = x.settings.marketDataLastUpdated || "";
  x.settings.marketDataMode = x.settings.marketDataMode || "auto";
  x.settings.autoUpdateMarketDataOnStart = x.settings.autoUpdateMarketDataOnStart !== false;
  x.settings.autoGenerateFixed = x.settings.autoGenerateFixed !== false;
  x.settings.autoTaxUpdateEnabled = x.settings.autoTaxUpdateEnabled !== false;
  x.settings.taxUpdateLastChecked = x.settings.taxUpdateLastChecked || "";
  x.settings.taxUpdateSummary = x.settings.taxUpdateSummary || "";
  x.settings.taxUpdateStatus = x.settings.taxUpdateStatus || "not_checked";
  x.settings.taxUpdateSource = x.settings.taxUpdateSource || "";
  return x;
}
function safeParseJSON(raw) {
  try {
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function isValidAppData(data) {
  if (!data || typeof data !== "object") return false;
  if (!Array.isArray(data.transactions)) return false;
  if (!Array.isArray(data.accounts)) return false;
  if (!Array.isArray(data.assets)) return false;
  if (!Array.isArray(data.portfolio)) return false;
  if (!Array.isArray(data.budgets)) return false;
  if (!Array.isArray(data.events)) return false;
  if (!data.settings || typeof data.settings !== "object") return false;
  return true;
}

function cleanupOldBackups() {
  try {
    const backupKeys = Object.keys(localStorage)
      .filter((key) => key.startsWith(STORAGE_BACKUP_PREFIX))
      .sort()
      .reverse();

    backupKeys.slice(MAX_BACKUPS).forEach((key) => {
      localStorage.removeItem(key);
    });
  } catch (error) {
    console.warn("백업 정리 실패:", error);
  }
}

function createStorageBackup() {
  try {
    const currentRaw = localStorage.getItem(STORAGE_KEY);
    if (!currentRaw) return;

    const currentParsed = safeParseJSON(currentRaw);
    if (!currentParsed) return;

    const backupKey = `${STORAGE_BACKUP_PREFIX}${new Date().toISOString()}`;
    localStorage.setItem(backupKey, currentRaw);
    cleanupOldBackups();
  } catch (error) {
    console.warn("자동 백업 생성 실패:", error);
  }
}

function restoreLatestValidBackup() {
  try {
    const backupKeys = Object.keys(localStorage)
      .filter((key) => key.startsWith(STORAGE_BACKUP_PREFIX))
      .sort()
      .reverse();

    for (const key of backupKeys) {
      const parsed = safeParseJSON(localStorage.getItem(key));
      if (!parsed) continue;

      const restored = migrateData({ ...emptyData(), ...parsed });
      if (isValidAppData(restored)) {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(restored));
        console.warn("최신 정상 백업으로 복구 완료:", key);
        return restored;
      }
    }
  } catch (error) {
    console.error("백업 복구 실패:", error);
  }

  return emptyData();
}

function loadData() {
  try {
    for (const key of [STORAGE_KEY, ...LEGACY_STORAGE_KEYS]) {
      const raw = localStorage.getItem(key);
      if (!raw) continue;

      const parsed = safeParseJSON(raw);
      if (!parsed) {
        console.warn("저장 데이터 손상 감지:", key);
        return restoreLatestValidBackup();
      }

      const migrated = migrateData({ ...emptyData(), ...parsed });
      if (!isValidAppData(migrated)) {
        console.warn("저장 데이터 구조 오류 감지:", key);
        return restoreLatestValidBackup();
      }

      return migrated;
    }

    return emptyData();
  } catch (error) {
    console.error("데이터 불러오기 실패:", error);
    return restoreLatestValidBackup();
  }
}

function saveData(d) {
  try {
    const nextData = migrateData({
      ...emptyData(),
      ...d,
      lastSavedAt: new Date().toISOString(),
    });

    if (!isValidAppData(nextData)) {
      throw new Error("저장 데이터 구조가 올바르지 않습니다.");
    }

    createStorageBackup();

    const serialized = JSON.stringify(nextData);

    try {
      localStorage.setItem(STORAGE_TEMP_KEY, serialized);
      localStorage.setItem(STORAGE_KEY, serialized);
      localStorage.removeItem(STORAGE_TEMP_KEY);
    } catch (storageErr) {
      localStorage.removeItem(STORAGE_TEMP_KEY);
      const isQuota =
        storageErr instanceof DOMException &&
        (storageErr.name === "QuotaExceededError" ||
          storageErr.name === "NS_ERROR_DOM_QUOTA_REACHED" ||
          storageErr.code === 22);
      const sizeKB = Math.round(new Blob([serialized]).size / 1024);
      const errMsg = isQuota
        ? `저장 공간 부족 (현재 데이터 ${sizeKB}KB). 오래된 백업을 삭제하거나 데이터 관리 탭에서 내보내기 후 정리하세요.`
        : storageErr.message || "저장 실패";
      // 앱 상단에 경고 배너 표시
      const bannerId = "__storage_quota_warning";
      if (!document.getElementById(bannerId)) {
        const banner = document.createElement("div");
        banner.id = bannerId;
        banner.style.cssText =
          "position:fixed;top:0;left:0;right:0;z-index:99999;background:#ff5c72;color:#fff;font-size:13px;font-weight:700;padding:10px 20px;text-align:center;";
        banner.innerHTML = `⚠️ ${errMsg} <button onclick="this.parentElement.remove()" style="margin-left:12px;background:rgba(255,255,255,.25);border:none;color:#fff;padding:2px 10px;border-radius:6px;cursor:pointer;font-weight:700">닫기</button>`;
        document.body.prepend(banner);
        setTimeout(() => banner?.remove(), 12000);
      }
      throw new Error(errMsg);
    }

    console.info("데이터 저장 완료:", nextData.lastSavedAt);
    return { ok: true, savedAt: nextData.lastSavedAt };
  } catch (error) {
    console.error("데이터 저장 실패:", error);
    try { localStorage.removeItem(STORAGE_TEMP_KEY); } catch {}
    return {
      ok: false,
      error: error.message || "알 수 없는 저장 오류",
    };
  }
}



// ─── Styles ──────────────────────────────────────────────────────────────────
const OB_KEY = "season-onboarding-done-v1";
const OB_DISCLAIMER_KEY = "season-disclaimer-agreed-v1";

function OnboardingWizard({ onComplete }) {
  // step 0 = 면책동의, 1 = 기본정보, 2 = 투자성향, 3 = 자산입력
  const [step, setStep] = useState(0);

  /* 면책 동의 */
  const [disclaimerAgreed, setDisclaimerAgreed] = useState(false);

  /* Step 1 */
  const [name,         setName]         = useState("");
  const [age,          setAge]          = useState("36");
  const [retireAge,    setRetireAge]    = useState("55");
  const [salary,       setSalary]       = useState("");
  const [spouseOn,     setSpouseOn]     = useState(false);
  const [spouseSal,    setSpouseSal]    = useState("");

  /* Step 2 */
  const [investStyle,  setInvestStyle]  = useState("");
  const [monthlyInv,   setMonthlyInv]   = useState("200");
  const [retireTarget, setRetireTarget] = useState("20");
  const [emergFund,    setEmergFund]    = useState("");

  /* Step 3 */
  const [bankBal,      setBankBal]      = useState("");
  const [isaBal,       setIsaBal]       = useState("");
  const [pensionBal,   setPensionBal]   = useState("");
  const [hasLoan,      setHasLoan]      = useState(false);
  const [loanBal,      setLoanBal]      = useState("");

  const toNum = v => { const x = Number(String(v).replace(/,/g, "")); return isFinite(x) ? x : 0; };

  /* 완료: settings + assets 빌드 후 콜백 */
  const handleComplete = () => {
    const styleMap = {
      "안정형": { nasdaq:0.25, nasdaqH:0.15, dividend:0.60 },
      "균형형": { nasdaq:0.45, nasdaqH:0.45, dividend:0.10 },
      "성장형": { nasdaq:0.60, nasdaqH:0.35, dividend:0.05 },
    };
    const w = styleMap[investStyle] || styleMap["균형형"];
    const mi = toNum(monthlyInv) * 10000;

    const newSettings = {
      currentAge:              toNum(age) || 36,
      retireAge:               toNum(retireAge) || 55,
      monthlySalary1:          toNum(salary) * 10000,
      monthlySalary2:          spouseOn ? toNum(spouseSal) * 10000 : 0,
      spouseEnabled:           spouseOn,
      monthlyInvestDefault:    mi,
      monthlyInvestStage1:     mi,
      monthlyInvestStage2:     Math.round(mi * 1.25),
      monthlyInvestStage3:     Math.round(mi * 2.5),
      triggerMonthlyInvestAmount: mi,
      retirementTargetAmount:  toNum(retireTarget) * 100000000,
      targetNasdaqWeight:      w.nasdaq,
      targetNasdaqHWeight:     w.nasdaqH,
      targetDividendWeight:    w.dividend,
      investmentTargets: [
        { id:"target-nasdaq",   name:"나스닥",   expectedReturn:0.12, targetWeight:w.nasdaq,   memo:"TIGER 나스닥100 포함" },
        { id:"target-nasdaqH",  name:"나스닥(H)", expectedReturn:0.11, targetWeight:w.nasdaqH,  memo:"TIGER 나스닥100(H)" },
        { id:"target-dividend", name:"배당",     expectedReturn:0.08, targetWeight:w.dividend, memo:"배당 ETF" },
      ],
    };

    const newAssets = [];
    if (toNum(bankBal) > 0)    newAssets.push({ id:uid(), kind:"자산", category:"은행예금", name:"은행 잔고",   current:toNum(bankBal)*10000,    previous:0, includeInEmergency:true,  note:"온보딩 입력" });
    if (toNum(isaBal) > 0)     newAssets.push({ id:uid(), kind:"자산", category:"ISA",      name:"ISA 계좌",    current:toNum(isaBal)*10000,     previous:0, includeInEmergency:false, note:"온보딩 입력" });
    if (toNum(pensionBal) > 0) newAssets.push({ id:uid(), kind:"자산", category:"연금",     name:"연금저축/IRP", current:toNum(pensionBal)*10000, previous:0, includeInEmergency:false, note:"온보딩 입력" });
    if (hasLoan && toNum(loanBal) > 0)
                               newAssets.push({ id:uid(), kind:"부채", category:"대출",     name:"대출",         current:toNum(loanBal)*10000,    previous:0, includeInEmergency:false, note:"온보딩 입력" });

    localStorage.setItem(OB_KEY, "1");
    localStorage.setItem(OB_DISCLAIMER_KEY, "1");
    onComplete({ newSettings, newAssets, userName: name.trim() });
  };

  /* 빠른 시작 (동의만 하고 바로 진입) */
  const handleQuickStart = () => {
    localStorage.setItem(OB_KEY, "1");
    localStorage.setItem(OB_DISCLAIMER_KEY, "1");
    onComplete({});
  };

  /* 유효성 */
  const ok1 = toNum(age) >= 18 && toNum(retireAge) > toNum(age);
  const ok2 = !!investStyle;

  /* 진행률 */
  const TOTAL_STEPS = 3; // step 1~3
  const pct = step === 0 ? 0 : Math.round(((step - 1) / TOTAL_STEPS) * 100);

  /* 스텝 진행 바 (step 1~3) */
  const Stepper = () => (
    <div className="ob-stepper-wrap">
      <div className="ob-progress-bar">
        <div className="ob-progress-fill" style={{width: `${pct}%`}}/>
      </div>
      <div className="ob-stepper">
        {[1,2,3].map((s,i) => (
          <React.Fragment key={s}>
            {i > 0 && <div className={`ob-st-line ${step > s ? "done" : step >= s ? "active" : ""}`}/>}
            <div className={`ob-st-dot ${step > s ? "done" : step === s ? "active" : ""}`}>
              {step > s ? "✓" : s}
            </div>
          </React.Fragment>
        ))}
      </div>
      <div className="ob-progress-label">{pct}% 완료</div>
    </div>
  );

  /* 태그 버튼 */
  const Tag = ({ val, sel, onClick, children }) => (
    <button type="button" className={`ob-tag ${sel ? "sel" : ""}`} onClick={onClick}>{children}</button>
  );

  /* 순자산 미리보기 */
  const netPreview = (toNum(bankBal) + toNum(isaBal) + toNum(pensionBal) - (hasLoan ? toNum(loanBal) : 0)) * 10000;
  const showPreview = (toNum(bankBal) + toNum(isaBal) + toNum(pensionBal)) > 0;

  return (
    <div className="ob-overlay">
      <div className="ob-card">

        {/* 로고 */}
        <div className="ob-logo-row">
          <div className="ob-logo-mark">S</div>
          <span className="ob-logo-name">Season Finance</span>
        </div>

        {step > 0 && <Stepper/>}

        {/* ──────── STEP 0: 면책 동의 (단독 화면) ──────── */}
        {step === 0 && (
          <>
            <div className="ob-h" style={{fontSize:20}}>시작하기 전에<br/>꼭 확인해주세요 📋</div>
            <div className="ob-sub">Season Finance를 안전하게 사용하기 위한 안내입니다.</div>

            <div className="ob-disclaimer-box">
              <div className="ob-disclaimer-icon">⚠️</div>
              <div className="ob-disclaimer-title">투자자문업 미등록 서비스 안내</div>
              <p className="ob-disclaimer-body">
                이 앱은 <strong>개인 재무 현황 계산기</strong>로,
                투자자문업에 등록되지 않은 서비스입니다.<br/><br/>
                제공되는 모든 수치·분석·제안은 사용자가 직접 입력한 데이터를 기반으로 한
                <strong> 참고용</strong>이며, 실제 투자·세무 결정의 근거로 사용하지 마세요.<br/><br/>
                실제 투자·세금 결정은 반드시 공인 금융전문가 또는 세무사와 상담하시기 바랍니다.
              </p>
              <label className="ob-disclaimer-check">
                <input
                  type="checkbox"
                  checked={disclaimerAgreed}
                  onChange={e => setDisclaimerAgreed(e.target.checked)}
                  style={{ width: 16, height: 16, accentColor: "var(--accent)", flexShrink: 0 }}
                />
                <span>위 내용을 이해했으며, 이 앱이 <strong>참고용 계산기</strong>임에 동의합니다.</span>
              </label>
            </div>

            <div className="ob-footer" style={{flexDirection:"column", gap:10}}>
              <button
                className="ob-btn primary"
                style={{width:"100%", justifyContent:"center"}}
                onClick={() => setStep(1)}
                disabled={!disclaimerAgreed}
              >
                맞춤 설정 시작하기 →
              </button>
              <button
                className="ob-btn ghost ob-quickstart-btn"
                onClick={handleQuickStart}
                disabled={!disclaimerAgreed}
              >
                ⚡ 기본값으로 빠르게 시작
                <span className="ob-quickstart-sub">나중에 설정에서 변경 가능해요</span>
              </button>
            </div>
          </>
        )}

        {/* ──────── STEP 1: 기본 정보 ──────── */}
        {step === 1 && (
          <>
            <div className="ob-eyebrow">Step 1 · 기본 정보</div>
            <div className="ob-h">안녕하세요 👋<br/>기본 정보를 알려주세요</div>
            <div className="ob-sub">맞춤 재무 계산에 사용돼요. 언제든 설정에서 변경할 수 있어요.</div>

            <div className="ob-fstack">
              <div className="ob-f">
                <label>이름 (선택)</label>
                <input placeholder="홍길동" value={name} onChange={e=>setName(e.target.value)} maxLength={20}/>
                <span className="ob-hint">대시보드에 표시됩니다</span>
              </div>

              <div className="ob-row2">
                <div className="ob-f">
                  <label>현재 나이 (만)</label>
                  <input type="number" placeholder="36" value={age} onChange={e=>setAge(e.target.value)} min={18} max={80}/>
                </div>
                <div className="ob-f">
                  <label>목표 은퇴 나이</label>
                  <input type="number" placeholder="55" value={retireAge} onChange={e=>setRetireAge(e.target.value)} min={30} max={80}/>
                  {!ok1 && toNum(age)>0 && <span className="ob-hint" style={{color:"var(--red)"}}>은퇴 나이 &gt; 현재 나이여야 해요</span>}
                </div>
              </div>

              <div className="ob-f">
                <label>월 세후 수입 (만원)</label>
                <input type="number" placeholder="400" value={salary} onChange={e=>setSalary(e.target.value)} min={0}/>
                <span className="ob-hint">세후 실수령액 · 배우자 수입은 아래에 따로 입력</span>
              </div>

              <div className="ob-f">
                <label>배우자 수입 포함</label>
                <div className="ob-tags">
                  <Tag sel={!spouseOn} onClick={()=>setSpouseOn(false)}>해당 없음</Tag>
                  <Tag sel={spouseOn}  onClick={()=>setSpouseOn(true)}>포함할게요</Tag>
                </div>
              </div>
              {spouseOn && (
                <div className="ob-f">
                  <label>배우자 월 수입 (만원)</label>
                  <input type="number" placeholder="350" value={spouseSal} onChange={e=>setSpouseSal(e.target.value)} min={0}/>
                </div>
              )}
            </div>

            <div className="ob-footer">
              <button className="ob-btn ghost" onClick={()=>setStep(0)}>← 이전</button>
              <button className="ob-btn primary" onClick={()=>setStep(2)} disabled={!ok1}>
                다음 →
              </button>
            </div>
          </>
        )}

        {/* ──────── STEP 2: 투자 성향 & 목표 ──────── */}
        {step === 2 && (
          <>
            <div className="ob-eyebrow">Step 2 · 투자 목표</div>
            <div className="ob-h">투자 성향과<br/>목표를 알려주세요</div>
            <div className="ob-sub">시뮬레이션과 목표비중 계산에 바로 반영됩니다.</div>

            <div className="ob-fstack">
              <div className="ob-f">
                <label>투자 성향</label>
                <div className="ob-style-cards">
                  {[
                    ["안정형",  "🛡️", "배당 위주", "나스닥 25% / 배당 60%"],
                    ["균형형",  "⚖️", "나스닥+배당", "나스닥 45% / 배당 10%"],
                    ["성장형",  "🚀", "나스닥 집중", "나스닥 60% / 배당 5%"],
                  ].map(([v, icon, sub, detail]) => (
                    <button
                      key={v}
                      type="button"
                      className={`ob-style-card ${investStyle===v ? "sel" : ""}`}
                      onClick={()=>setInvestStyle(v)}
                    >
                      <span className="ob-style-icon">{icon}</span>
                      <span className="ob-style-name">{v}</span>
                      <span className="ob-style-sub">{sub}</span>
                      <span className="ob-style-detail">{detail}</span>
                    </button>
                  ))}
                </div>
                {!ok2 && <span className="ob-hint" style={{color:"var(--amber)"}}>투자 성향을 하나 선택해주세요</span>}
              </div>

              <div className="ob-row2">
                <div className="ob-f">
                  <label>월 투자금 (만원)</label>
                  <input type="number" placeholder="200" value={monthlyInv} onChange={e=>setMonthlyInv(e.target.value)} min={0}/>
                  <span className="ob-hint">현재 여력 기준 · 나중에 조정 가능</span>
                </div>
                <div className="ob-f">
                  <label>은퇴 목표자산 (억원)</label>
                  <input type="number" placeholder="20" value={retireTarget} onChange={e=>setRetireTarget(e.target.value)} min={1}/>
                  <span className="ob-hint">예: 20억 → 20 입력</span>
                </div>
              </div>

              <div className="ob-f">
                <label>현재 비상금 (만원)</label>
                <input type="number" placeholder="1000" value={emergFund} onChange={e=>setEmergFund(e.target.value)} min={0}/>
                <span className="ob-hint">파킹통장·CMA 등 즉시 인출 가능한 금액. 월 지출 3~6개월치가 권장이에요.</span>
              </div>
            </div>

            <div className="ob-footer">
              <button className="ob-btn ghost" onClick={()=>setStep(1)}>← 이전</button>
              <button className="ob-btn primary" onClick={()=>setStep(3)} disabled={!ok2}>
                다음 →
              </button>
            </div>
          </>
        )}

        {/* ──────── STEP 3: 첫 자산 입력 ──────── */}
        {step === 3 && (
          <>
            <div className="ob-eyebrow">Step 3 · 자산 입력</div>
            <div className="ob-h">주요 자산을<br/>입력해주세요</div>
            <div className="ob-sub">대략적인 금액도 괜찮아요. 나중에 자산 탭에서 언제든 수정할 수 있어요.</div>

            <div className="ob-fstack">
              <div className="ob-row2">
                <div className="ob-f">
                  <label>은행 잔고 (만원)</label>
                  <input type="number" placeholder="3000" value={bankBal} onChange={e=>setBankBal(e.target.value)} min={0}/>
                </div>
                <div className="ob-f">
                  <label>ISA 계좌 (만원)</label>
                  <input type="number" placeholder="1500" value={isaBal} onChange={e=>setIsaBal(e.target.value)} min={0}/>
                  <span className="ob-hint">개인종합자산관리계좌</span>
                </div>
              </div>

              <div className="ob-row2">
                <div className="ob-f">
                  <label>연금저축 / IRP (만원)</label>
                  <input type="number" placeholder="800" value={pensionBal} onChange={e=>setPensionBal(e.target.value)} min={0}/>
                </div>
                <div className="ob-f">
                  <label>대출 여부</label>
                  <div className="ob-tags" style={{marginTop:2}}>
                    <Tag sel={!hasLoan} onClick={()=>setHasLoan(false)}>없음</Tag>
                    <Tag sel={hasLoan}  onClick={()=>setHasLoan(true)}>있음</Tag>
                  </div>
                </div>
              </div>

              {hasLoan && (
                <div className="ob-f">
                  <label>대출 잔액 (만원)</label>
                  <input type="number" placeholder="5000" value={loanBal} onChange={e=>setLoanBal(e.target.value)} min={0}/>
                </div>
              )}

              {showPreview && (
                <div className="ob-preview">
                  <div className="ob-preview-label">입력 중인 순자산</div>
                  <div className="ob-preview-val">
                    {new Intl.NumberFormat("ko-KR").format(netPreview)}원
                  </div>
                  <div className="ob-preview-sub">
                    포트폴리오·거래 내역 입력 후 더 정확해집니다
                  </div>
                </div>
              )}
            </div>

            <div className="ob-footer">
              <button className="ob-btn ghost" onClick={()=>setStep(2)}>← 이전</button>
              <button className="ob-btn primary" onClick={handleComplete}>
                🚀 시작하기
              </button>
            </div>
          </>
        )}

      </div>
    </div>
  );
}


function GoalGauge({ value, target, title }) {
  const score = Math.min((Math.max(n(value), 0) / Math.max(n(target), 1)) * 100, 100);
  const color = score >= 70 ? "var(--green)" : score >= 50 ? "var(--accent)" : score >= 35 ? "var(--amber)" : "var(--red)";
  return (
    <div className="goal-gauge-compact">
      <div className="row-between" style={{marginBottom:8}}>
        <span className="kpi-label">{title}</span>
        <strong style={{color, fontSize:14}}>{fmtPct(score,0)}</strong>
      </div>
      <div className="animated-score-track">
        <div className="animated-score-fill" style={{ width: `${score}%`, background: color }} />
      </div>
      <div className="row-between" style={{marginTop:8,fontSize:11,color:"var(--text3)"}}>
        <span>현재 {fmt(value)}</span>
        <span>목표 {fmt(target)}</span>
      </div>
    </div>
  );
}

// ─── 공통: 자연어 인사이트 카드 컴포넌트 ────────────────────────────────────
/**
 * NaturalInsightCard
 * 각 탭 최상단에 배치되는 자연어 요약 카드.
 * tone: "green" | "accent" | "amber" | "red" | "info"
 * actions: [{ label, tag }] — 권장 행동 목록 (선택)
 */
function NaturalInsightCard({ icon, title, message, tone = "accent", actions = [], compact = false }) {
  const bg = {
    green: "rgba(52,213,138,.10)",
    accent: "rgba(108,125,255,.10)",
    amber: "rgba(240,180,41,.10)",
    red: "rgba(255,92,114,.10)",
    info: "rgba(108,125,255,.08)",
  }[tone] || "rgba(108,125,255,.10)";
  const border = {
    green: "rgba(52,213,138,.28)",
    accent: "rgba(108,125,255,.28)",
    amber: "rgba(240,180,41,.28)",
    red: "rgba(255,92,114,.28)",
    info: "rgba(108,125,255,.20)",
  }[tone] || "rgba(108,125,255,.28)";
  const color = {
    green: "var(--green)", accent: "var(--accent)",
    amber: "var(--amber)", red: "var(--red)", info: "var(--accent2)",
  }[tone] || "var(--accent)";

  return (
    <div style={{
      background: bg, border: `1px solid ${border}`,
      borderRadius: "var(--radius-lg)",
      padding: compact ? "14px 16px" : "18px 22px",
      display: "flex", alignItems: "flex-start", gap: 14,
      marginBottom: 4,
    }}>
      {icon && (
        <div style={{
          fontSize: compact ? 20 : 26, flexShrink: 0,
          lineHeight: 1, marginTop: 1,
        }}>{icon}</div>
      )}
      <div style={{ flex: 1, minWidth: 0 }}>
        {title && (
          <div style={{
            fontSize: 11, fontWeight: 700, letterSpacing: ".06em",
            textTransform: "uppercase", color, marginBottom: 5,
          }}>{title}</div>
        )}
        <div style={{
          fontSize: compact ? 13 : 15, fontWeight: 600,
          lineHeight: 1.55, color: "var(--text)", letterSpacing: "-.01em",
        }}>{message}</div>
        {actions.length > 0 && (
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 10 }}>
            {actions.map((a, i) => (
              <span key={i} style={{
                display: "inline-flex", alignItems: "center", gap: 5,
                fontSize: 11, fontWeight: 600, color,
                padding: "4px 11px", borderRadius: 99,
                border: `1px solid ${border}`,
                background: "rgba(255,255,255,.04)",
              }}>
                → {a.label}
                {a.tag && (
                  <span style={{
                    fontSize: 10, padding: "1px 6px", borderRadius: 99,
                    background: color, color: "var(--surface)", opacity: .9,
                  }}>{a.tag}</span>
                )}
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}


// ─── 공통: AI 코칭 패널 ──────────────────────────────────────────────────────
function buildIntegratedCoach({ area="통합 분석", dashboard={}, dashboardDetail={}, financialAnalysis={}, budgetAnalysis=[], taxAnalysis=[], futureSim=[], eventAnalysis=[], monthlySeries=[], data={} }) {
  const income=n(dashboard?.income), expense=n(dashboard?.expense), net=n(dashboard?.net);
  const savingsRate=income>0?net/income*100:0;
  const emergencyFund=n(dashboardDetail?.emergencyFund);
  const emergencyMonths=expense>0?emergencyFund/expense:0;
  const portfolioTotal=n(financialAnalysis?.total);
  const rows=financialAnalysis?.rows||[];
  const invested=rows.reduce((sum,r)=>sum+n(r.invested),0);
  const profit=portfolioTotal-invested;
  const returnRate=invested>0?profit/invested*100:0;
  const concentrated=rows.filter(r=>r.state==="쏠림 경고"||n(r.weight)>0.5);
  const overBudget=(budgetAnalysis||[]).filter(b=>b.status==="초과");
  const warnBudget=(budgetAnalysis||[]).filter(b=>b.status==="주의");
  const taxableTax=(taxAnalysis||[]).filter(t=>t.name==="일반계좌").reduce((sum,t)=>sum+n(t.estimatedTax),0);
  const pensionValue=(taxAnalysis||[]).filter(t=>["연금저축","IRP"].includes(t.name)).reduce((sum,t)=>sum+n(t.value),0);
  const events=eventAnalysis?.length?eventAnalysis:(data?.events||[]).map(e=>{
    const shortage=Math.max(n(e.amountNeeded)-n(e.currentPrepared),0);
    const months=Math.max(n(e.yearsFromNow)*12,1);
    return {...e,shortage,monthlyNeed:shortage/months,progress:n(e.amountNeeded)>0?n(e.currentPrepared)/n(e.amountNeeded)*100:0};
  });
  const urgentGoals=events.filter(e=>n(e.yearsFromNow)<=1 && n(e.shortage)>0);
  const totalGoalNeed=events.reduce((sum,e)=>sum+n(e.monthlyNeed),0);
  const lastFuture=Array.isArray(futureSim)&&futureSim.length?futureSim[futureSim.length-1]:null;
  const retireTarget=n(data?.settings?.retirementTargetAmount);
  const retireAsset=n(lastFuture?.total || dashboardDetail?.retirementRow?.total || 0);
  const retireRate=retireTarget>0?retireAsset/retireTarget*100:0;
  const last6=(monthlySeries||[]).slice(-6);
  const deficitMonths=last6.filter(r=>n(r.net)<0).length;
  const avgNet=last6.length?last6.reduce((sum,r)=>sum+n(r.net),0)/last6.length:net;

  let score=55;
  if(income>0) score+=clamp(savingsRate,-30,60)*0.35;
  score+=clamp(emergencyMonths,0,8)*3.0;
  score+=retireRate>=100?12:retireRate>=70?7:retireRate>=40?3:0;
  score+=returnRate>0?4:returnRate<0?-5:0;
  score-=overBudget.length*5;
  score-=concentrated.length*4;
  score-=urgentGoals.length*5;
  score-=taxableTax>0?3:0;
  score-=deficitMonths>=2?6:0;
  score=clamp(Math.round(score),0,100);

  let tone=score>=80?"green":score>=65?"accent":score>=50?"amber":"red";
  let icon=score>=80?"✅":score>=65?"🧠":score>=50?"⚠️":"🚨";
  const title=`AI ${area} 코칭`;
  let headline=score>=80?`${area} 기준으로 흐름이 안정적이에요.`:score>=65?`${area} 기준으로 방향은 좋지만, 조정하면 더 좋아질 부분이 있어요.`:score>=50?`${area} 기준으로 관리가 필요한 구간이에요.`:`${area} 기준으로 우선순위 재정리가 필요해요.`;

  const signals=[];
  if(income>0) signals.push({label:"저축률",value:fmtPct(savingsRate),tone:savingsRate>=30?"green":savingsRate>=10?"amber":"red"});
  if(expense>0) signals.push({label:"비상금",value:`${emergencyMonths.toFixed(1)}개월`,tone:emergencyMonths>=6?"green":emergencyMonths>=3?"amber":"red"});
  if(portfolioTotal>0) signals.push({label:"투자수익률",value:fmtPct(returnRate),tone:returnRate>=0?"green":"red"});
  if(retireTarget>0) signals.push({label:"은퇴목표",value:fmtPct(retireRate),tone:retireRate>=100?"green":retireRate>=70?"amber":"red"});
  if(events.length) signals.push({label:"목표 월필요액",value:fmt(totalGoalNeed),tone:totalGoalNeed<=Math.max(net,0)?"green":"amber"});
  if(taxAnalysis?.length) signals.push({label:"과세노출",value:fmt(taxableTax),tone:taxableTax>0?"amber":"green"});

  const actions=[];
  if(net<0) actions.push({label:"이번 달 적자 원인을 먼저 분리",tag:"현금흐름"});
  if(deficitMonths>=2) actions.push({label:`최근 6개월 중 적자 ${deficitMonths}개월 추세 점검`,tag:"추세"});
  if(emergencyMonths<3 && expense>0) actions.push({label:"투자 증액보다 비상금 3개월치 확보",tag:"안전"});
  else if(emergencyMonths<6 && expense>0) actions.push({label:"비상금 6개월치까지 단계 보강",tag:"안전"});
  if(overBudget.length) actions.push({label:`${overBudget.slice(0,2).map(b=>b.cat1).join("·")} 예산 초과 조정`,tag:"예산"});
  if(concentrated.length) actions.push({label:"포트폴리오 쏠림 리스크 확인",tag:"리스크"});
  if(taxableTax>0) actions.push({label:"일반계좌 과세 노출을 ISA/연금과 비교",tag:"절세"});
  if(urgentGoals.length) actions.push({label:`${urgentGoals[0].name} 부족분 우선 배정`,tag:"목표"});
  if(retireTarget>0 && retireRate<70) actions.push({label:"월 투자금·수익률·은퇴나이 가정 재점검",tag:"시뮬레이션"});
  if(!actions.length) actions.push({label:"현재 전략 유지, 월 1회 점검만 진행",tag:"유지"});

  const summary=`${headline} 현재 순현금흐름은 ${fmt(net)}원, 최근 평균 현금흐름은 ${fmt(avgNet)}원입니다. 투자자산은 ${fmt(portfolioTotal)}원이고, 목표·세금·리스크까지 함께 보면 다음 행동은 “${actions[0]?.label}”입니다.`;
  return {score,tone,icon,title,summary,signals:signals.slice(0,6),actions:actions.slice(0,5)};
}

function AICoachPanel({ coach }) {
  if(!coach) return null;
  const badgeClass=coach.tone==="green"?"badge-green":coach.tone==="amber"?"badge-amber":coach.tone==="red"?"badge-red":"badge-accent";
  return (
    <div className="card ai-coach-panel" style={{background:"linear-gradient(135deg,var(--surface),rgba(108,125,255,.085))",borderColor:"rgba(108,125,255,.24)"}}>
      <div className="row-between" style={{alignItems:"flex-start",marginBottom:14}}>
        <div className="row" style={{alignItems:"flex-start",gap:12}}>
          <div style={{fontSize:28,lineHeight:1}}>{coach.icon}</div>
          <div>
            <div style={{fontSize:11,fontWeight:800,color:"var(--accent2)",letterSpacing:".08em",textTransform:"uppercase",marginBottom:5}}>재무 현황 요약</div>
            <h3 style={{fontSize:20,marginBottom:6,letterSpacing:"-.03em"}}>{coach.title}</h3>
            <p style={{fontSize:13,color:"var(--text2)",lineHeight:1.6,whiteSpace:"pre-line"}}>{coach.summary}</p>
          </div>
        </div>
        <div style={{textAlign:"right",minWidth:90}}>
          <div style={{fontSize:34,fontWeight:900,letterSpacing:"-.05em",lineHeight:1}}>{coach.score}<span style={{fontSize:13,color:"var(--text3)",marginLeft:2}}>점</span></div>
          <span className={`badge ${badgeClass}`} style={{marginTop:7}}>참고 분석</span>
        </div>
      </div>
      {coach.signals?.length>0&&(
        <div className="g3" style={{marginBottom:12}}>
          {coach.signals.map((s,i)=><div key={i} className="card-sm" style={{padding:12,background:"rgba(255,255,255,.035)"}}><div className="kpi-label" style={{marginBottom:6}}>{s.label}</div><div className={`fw7 ${s.tone==="green"?"text-green":s.tone==="red"?"text-red":"text-accent"}`}>{s.value}</div></div>)}
        </div>
      )}
      {coach.actions?.length>0&&(
        <div className="ai-chip-row">
          {coach.actions.map((a,i)=><span key={i} className="ai-chip">{i+1}. {a.label}{a.tag?` · ${a.tag}`:""}</span>)}
        </div>
      )}
    </div>
  );
}





// ─── 재무분석 자연어 요약 ────────────────────────────────────────────────────
function buildAnalysisNLP(monthlySeries, dashboardDetail) {
  if (!monthlySeries || monthlySeries.length < 2) {
    return { tone: "info", icon: "📊", title: "재무 패턴 분석", message: "2개월 이상의 거래 내역이 쌓이면 수입·지출 패턴을 분석해드릴게요.", actions: [] };
  }

  const last6 = monthlySeries.slice(-6);
  const avgIncome = last6.reduce((s, r) => s + n(r.income), 0) / last6.length;
  const avgExpense = last6.reduce((s, r) => s + n(r.expense), 0) / last6.length;
  const avgNet = last6.reduce((s, r) => s + n(r.net), 0) / last6.length;
  const avgSavingsRate = avgIncome > 0 ? avgNet / avgIncome * 100 : 0;

  const recent = monthlySeries[monthlySeries.length - 1];
  const prev = monthlySeries[monthlySeries.length - 2];
  const expChangePct = n(prev.expense) > 0 ? (n(recent.expense) - n(prev.expense)) / n(prev.expense) * 100 : 0;

  const consistentSurplus = last6.every(r => n(r.net) > 0);
  const hasDeficit = last6.some(r => n(r.net) < 0);
  const deficitMonths = last6.filter(r => n(r.net) < 0).length;

  let tone, icon, message;
  const actions = [];

  if (consistentSurplus && avgSavingsRate >= 25) {
    tone = "green"; icon = "📈";
    message = `최근 ${last6.length}개월 모두 흑자예요. 평균 저축률 ${fmtPct(avgSavingsRate)}, 월평균 ${fmt(avgNet)}원을 저축하고 있어요. 꾸준히 잘 관리되고 있어요.`;
  } else if (consistentSurplus) {
    tone = "accent"; icon = "🙂";
    message = `최근 ${last6.length}개월 연속 흑자예요. 평균 저축률은 ${fmtPct(avgSavingsRate)}이에요. 저축률을 조금 더 높이면 목표에 더 빠르게 다가갈 수 있어요.`;
    if (avgSavingsRate < 20) actions.push({ label: "저축률 20% 목표 설정", tag: "저축" });
  } else if (hasDeficit) {
    tone = deficitMonths >= 3 ? "red" : "amber";
    icon = "⚠️";
    message = `최근 ${last6.length}개월 중 ${deficitMonths}개월이 적자예요. 평균 월 ${fmt(Math.abs(avgNet))}원의 현금이 줄고 있어요. 지출 패턴을 점검해볼 시점이에요.`;
    actions.push({ label: "지출 카테고리 분석", tag: "지출" });
  } else {
    tone = "info"; icon = "📊";
    message = `6개월 평균 수입 ${fmt(avgIncome)}원, 지출 ${fmt(avgExpense)}원, 저축률 ${fmtPct(avgSavingsRate)}예요.`;
  }

  if (Math.abs(expChangePct) > 15) {
    message += expChangePct > 0
      ? ` 지난달보다 지출이 ${fmtPct(expChangePct)} 늘었어요.`
      : ` 지난달보다 지출이 ${fmtPct(Math.abs(expChangePct))} 줄었어요. 잘 하셨어요!`;
  }

  return { tone, icon, title: "6개월 재무 패턴", message, actions };
}

// ─── Auth Panel ───────────────────────────────────────────────────────────────
function AuthBar({ session, syncState, onLoadCloud, onSaveCloud }) {
  const [accountId,setAccountId]=useState("");
  const [pw,setPw]=useState("");
  const [busy,setBusy]=useState(false);
  const [msg,setMsg]=useState("");
  const [msgOk,setMsgOk]=useState(false);
  const [showMobileLogin, setShowMobileLogin]=useState(false);

  const accountLabel = session?.user ? displayAccountName(session.user) : "";

  const runAuth=async(mode)=>{
    if(!supabase){setMsg("Supabase 미설정");setMsgOk(false);return}
    const loginId = normalizeLoginId(accountId);
    if(!loginId||!pw){setMsg("아이디와 비밀번호를 입력해주세요");setMsgOk(false);return}
    if(!isValidLoginId(loginId)){setMsg("아이디는 영문 소문자·숫자·._- 조합 3~32자로 입력해주세요");setMsgOk(false);return}
    if(pw.length<6){setMsg("비밀번호는 6자 이상 입력해주세요");setMsgOk(false);return}
    const authEmail = loginIdToAuthEmail(loginId);
    setBusy(true);setMsg("");
    try{
      if(mode==="signup"){
        const { error: signUpError } = await supabase.auth.signUp({
          email: authEmail,
          password: pw,
          options: { data: { login_id: loginId, account_id: loginId, display_name: loginId } }
        });
        if(signUpError) throw signUpError;
        const { error: signInError } = await supabase.auth.signInWithPassword({ email: authEmail, password: pw });
        if(signInError) {
          setMsg("계정은 생성됐지만 Supabase 이메일 확인 설정이 켜져 있어 바로 로그인할 수 없습니다. Supabase Auth의 Confirm email을 꺼주세요.");
          setMsgOk(false);
          return;
        }
        setMsg("🎉 계정 생성 및 로그인 완료");setMsgOk(true);
      } else {
        const { error } = await supabase.auth.signInWithPassword({ email: authEmail, password: pw });
        if(error) throw error;
        setMsg("✓ 로그인 완료");setMsgOk(true);
      }
      setTimeout(()=>setShowMobileLogin(false),800);
    }catch(e){
      const raw = e.message || "오류가 발생했습니다";
      const friendly = raw.includes("Invalid login credentials") ? "아이디 또는 비밀번호가 맞지 않습니다" : raw;
      setMsg(friendly);setMsgOk(false)
    }finally{setBusy(false)}
  };

  const syncLabel = syncState || "";
  const syncClass = syncLabel.includes("완료")?"":"syncing";

  let pcBar = null;

  if(!supabase) {
    pcBar = (
      <div className="season-login-panel auth-bar-login-required">
        <div className="season-login-panel-logo-row"><div className="season-login-panel-logo">S</div><span className="season-login-panel-brand">계정 동기화</span></div>
        <div className="row" style={{gap:8,flexWrap:"wrap"}}>
          <input className="auth-input" type="text" placeholder="아이디" value={accountId} onChange={e=>setAccountId(e.target.value)} autoComplete="username" inputMode="text" />
          <input className="auth-input" type="password" placeholder="비밀번호" value={pw} onChange={e=>setPw(e.target.value)} autoComplete="current-password" />
          <button className="btn btn-sm btn-primary" onClick={()=>setMsg("Supabase 연결값이 없어 아직 계정 동기화를 시작할 수 없습니다. Vercel 환경변수 VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY를 먼저 등록해주세요.")} type="button">로그인</button>
          <button className="btn btn-sm btn-ghost" onClick={()=>setMsg("Supabase 연결값이 없어 아직 계정 생성이 비활성화되어 있습니다.")} type="button">계정 만들기</button>
          <span style={{fontSize:11,color:"var(--amber)",fontWeight:700}}>⚠ 동기화 설정 필요</span>
          {msg&&<span style={{fontSize:11,color:"var(--amber)"}}>{msg}</span>}
        </div>
      </div>
    );
  } else if(session?.user) {
    pcBar = (
      <div className="season-login-panel">
        <div className="season-login-panel-logo-row"><div className="season-login-panel-logo">S</div><span className="season-login-panel-brand">Season Finance</span></div>
        <div className="row" style={{gap:8}}>
          {syncLabel&&<span className={`auth-bar-sync ${syncClass}`}>⟳ {syncLabel}</span>}
          <span style={{fontSize:11,color:"var(--text3)"}}>👤 {accountLabel}</span>
          <button className="btn btn-sm btn-ghost" onClick={onLoadCloud}>불러오기</button>
          <button className="btn btn-sm btn-ghost" onClick={onSaveCloud}>저장</button>
          <button className="btn btn-sm btn-ghost" onClick={()=>supabase.auth.signOut()}>로그아웃</button>
        </div>
      </div>
    );
  } else {
    pcBar = (
      <div className="season-login-panel">
        <div className="season-login-panel-logo-row"><div className="season-login-panel-logo">S</div><span className="season-login-panel-brand">계정 동기화</span></div>
        <div className="row" style={{gap:8}}>
          <input
            className="auth-input"
            type="text"
            placeholder="아이디"
            value={accountId}
            onChange={e=>setAccountId(e.target.value)}
            autoComplete="username"
            inputMode="text"
          />
          <input
            className="auth-input"
            type="password"
            placeholder="비밀번호"
            value={pw}
            onChange={e=>setPw(e.target.value)}
            onKeyDown={e=>e.key==="Enter"&&runAuth("signin")}
            autoComplete="current-password"
          />
          <button className="btn btn-sm btn-primary" onClick={()=>runAuth("signin")} disabled={busy}>{busy?"처리 중...":"로그인"}</button>
          <button className="btn btn-sm btn-ghost" onClick={()=>runAuth("signup")} disabled={busy}>계정 만들기</button>
          {msg&&<span style={{fontSize:11,color:msgOk?"var(--green)":"var(--red)"}}>{msg}</span>}
        </div>
      </div>
    );
  }

  return (
    <>
      {pcBar}

      {showMobileLogin&&(
        <>
          <div className="mobile-login-modal-overlay" onClick={()=>setShowMobileLogin(false)}/>
          <div className="mobile-login-sheet" onClick={e=>e.stopPropagation()}>
            <div className="mlo-header">
              <div className="mlo-glow"/>
              <div className="mlo-handle"/>
              <div className="mlo-logo-row">
                <div className="mlo-logo-mark">S</div>
                <div><div className="mlo-logo-text">Season CFO</div><div className="mlo-logo-sub">개인 자산관리</div></div>
              </div>
              {!session?.user&&<><div className="mlo-headline">로그인하고<br/>안전하게 동기화</div><div className="mlo-sub">아이디와 비밀번호로 여러 기기에서<br/>자산 데이터를 이어서 관리할 수 있어요.</div>{!supabase&&<div style={{marginTop:12,padding:"10px 12px",borderRadius:14,border:"1px solid rgba(255,190,90,.28)",background:"rgba(255,190,90,.10)",color:"var(--amber)",fontSize:12,fontWeight:800}}>Supabase 환경변수 등록 전이라 로그인은 아직 비활성화 상태입니다.</div>}</>}
              {session?.user&&<><div className="mlo-headline">연결되었어요 ✓</div><div className="mlo-sub">클라우드에 자동으로 동기화 중입니다.</div></>}
            </div>
            <div className="mlo-body">
              {session?.user ? (
                <>
                  <div className="mlo-session-bar">
                    <div className="mlo-session-avatar">{accountLabel[0]?.toUpperCase()||"S"}</div>
                    <div style={{flex:1,minWidth:0}}>
                      <div className="mlo-session-email">{accountLabel}</div>
                      <div className="mlo-session-status">● 연결됨 {syncLabel&&`· ${syncLabel}`}</div>
                    </div>
                  </div>
                  <div className="mlo-action-row">
                    <button className="mlo-action-btn" onClick={()=>{onLoadCloud();setShowMobileLogin(false)}}>📥 불러오기</button>
                    <button className="mlo-action-btn" onClick={()=>{onSaveCloud();setShowMobileLogin(false)}}>☁️ 저장</button>
                    <button className="mlo-action-btn danger" onClick={()=>{supabase.auth.signOut();setShowMobileLogin(false)}}>로그아웃</button>
                  </div>
                </>
              ) : (
                <>
                  <div className="mlo-field">
                    <label>아이디</label>
                    <div className="mlo-input-wrap">
                      <span className="mlo-input-icon">👤</span>
                      <input
                        className="mlo-input"
                        type="text"
                        placeholder="예: season123"
                        value={accountId}
                        onChange={e=>setAccountId(e.target.value)}
                        autoComplete="username"
                        inputMode="text"
                      />
                    </div>
                  </div>
                  <div className="mlo-field">
                    <label>비밀번호</label>
                    <div className="mlo-input-wrap">
                      <span className="mlo-input-icon">🔒</span>
                      <input
                        className="mlo-input"
                        type="password"
                        placeholder="6자 이상"
                        value={pw}
                        onChange={e=>setPw(e.target.value)}
                        onKeyDown={e=>e.key==="Enter"&&runAuth("signin")}
                        autoComplete="current-password"
                      />
                    </div>
                  </div>
                  {msg&&<div className={`mlo-msg ${msgOk?"ok":""}`}>{msg}</div>}
                  <div className="mlo-btn-row">
                    <button className="mlo-btn-primary" onClick={()=>runAuth("signin")} disabled={busy}>{busy?"로그인 중...":"로그인"}</button>
                    <button className="mlo-btn-secondary" onClick={()=>runAuth("signup")} disabled={busy}>{busy?"처리 중...":"계정 만들기"}</button>
                  </div>
                  <div className="mlo-divider">또는</div>
                  <button className="mlo-local-chip" onClick={()=>setShowMobileLogin(false)}>
                    <div className="mlo-local-icon">📱</div>
                    <div><div style={{fontSize:12,fontWeight:700,color:"var(--text2)"}}>로그인 없이 둘러보기</div><div style={{fontSize:11,color:"var(--text3)",marginTop:2}}>이 기기에만 저장됩니다</div></div>
                  </button>
                </>
              )}
            </div>
            <div style={{height:16}}/>
          </div>
        </>
      )}

      {/* 모바일 동기화 버튼은 mobile-header에 주입 (데이터만 노출) */}
      <div id="__authbar_mobile_state" data-session={accountLabel||""} data-sync={syncLabel} data-show-login={String(showMobileLogin)} style={{display:"none"}} onClick={()=>setShowMobileLogin(v=>!v)}/>
    </>
  );
}



// ─── Field ─────────────────────────────────────────────────────────────────

function ValidationMark({ message, tone="danger" }) {
  if(!message) return null;
  return (
    <span
      className={`field-alert-dot ${tone==="warn"?"warn":"danger"}`}
      data-msg={message}
      tabIndex={0}
      aria-label={message}
    >
      !
    </span>
  );
}


function InfoTooltip({ label, message, tone="info" }) {
  if(!message) return null;
  return (
    <span className={`info-tooltip ${tone}`} data-msg={message} tabIndex={0}>
      {label}
    </span>
  );
}

function Field({ label, error, warn, children }) {
  const msg = error || warn;
  const autoId = React.useId();
  // 첫 입력칸에 id를 붙여 라벨과 연결 (화면 읽기 프로그램·라벨 눌러서 포커스)
  let linkedId = null;
  const kids = React.Children.map(children, (child) => {
    if (!linkedId && React.isValidElement(child) && ["input", "select", "textarea"].includes(child.type)) {
      linkedId = child.props.id || autoId;
      return React.cloneElement(child, { id: linkedId, "aria-invalid": error ? true : undefined });
    }
    return child;
  });
  return (
    <div className={`field ${error?"field-has-error":warn?"field-has-warn":""}`}>
      <label className="field-label-with-alert" htmlFor={linkedId || undefined}>
        <span>{label}</span>
        {msg && <ValidationMark message={msg} tone={error?"danger":"warn"}/>}
      </label>
      {kids}
    </div>
  );
}



/* ─── EmptyState: 데이터 없는 탭에 친절한 안내 표시 ─────────────────────────── */
function EmptyState({ icon, title, desc, actions = [] }) {
  return (
    <div className="empty-state-wrap">
      <div className="empty-state-icon">{icon}</div>
      <div className="empty-state-title">{title}</div>
      <div className="empty-state-desc">{desc}</div>
      {actions.length > 0 && (
        <div className="empty-state-actions">
          {actions.map((a, i) => (
            <button key={i} className={`empty-state-btn ${a.primary ? "primary" : "ghost"}`} onClick={a.onClick}>
              {a.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/* ─── FabTooltip: FAB 첫 방문 안내 말풍선 ─────────────────────────────────── */
function FabTooltipHint() {
  const KEY = "season-fab-hint-shown";
  const [visible, setVisible] = useState(() => !localStorage.getItem(KEY));
  useEffect(() => {
    if (!visible) return;
    const t = setTimeout(() => {
      localStorage.setItem(KEY, "1");
      setVisible(false);
    }, 6000);
    return () => clearTimeout(t);
  }, [visible]);
  if (!visible) return null;
  return (
    <div className="fab-hint" onClick={() => { localStorage.setItem(KEY, "1"); setVisible(false); }}>
      <div className="fab-hint-arrow"/>
      <div className="fab-hint-text">👆 여기서 거래를 바로 입력해요!</div>
    </div>
  );
}

function KpiCard({ label, value, unit, tone, accent, tooltip }) {
  const cls=accent?"kpi-card kpi-accent":tone==="green"?"kpi-card kpi-green":tone==="red"?"kpi-card kpi-red":"kpi-card";
  const valColor=tone==="green"?"var(--green)":tone==="red"?"var(--red)":accent?"var(--accent)":"var(--text)";
  return (
    <div className={cls}>
      <div className="kpi-label" style={{display:"flex",alignItems:"center",gap:5}}>
        {label}
        {tooltip && <InfoTooltip label="?" message={tooltip} tone="info"/>}
      </div>
      <div>
        <span className="kpi-value" style={{color:valColor}}>{fmt(value)}</span>
        <span className="kpi-unit">{unit}</span>
      </div>
    </div>
  );
}

// ─── Transactions Tab ─────────────────────────────────────────────────────────
// ─── Toast 알림 시스템 (alert() 대체) ────────────────────────────────────────
const ToastContext = React.createContext(null);
function ToastProvider({ children }) {
  const [toasts, setToasts] = React.useState([]);
  const showToast = React.useCallback((msg, type="info", duration=3200) => {
    const id = Math.random().toString(36).slice(2);
    setToasts(prev => [...prev.slice(-4), { id, msg, type }]);
    setTimeout(() => setToasts(prev => prev.filter(t => t.id !== id)), duration);
  }, []);
  return (
    <ToastContext.Provider value={showToast}>
      {children}
      <div style={{position:"fixed",bottom:96,left:"50%",transform:"translateX(-50%)",zIndex:9999,display:"flex",flexDirection:"column",gap:8,alignItems:"center",pointerEvents:"none"}}>
        {toasts.map(t => (
          <div key={t.id} style={{
            padding:"11px 20px",borderRadius:99,fontSize:13,fontWeight:600,
            background:t.type==="error"?"var(--red)":t.type==="success"?"var(--green)":t.type==="warn"?"var(--amber)":"var(--surface3)",
            color:t.type==="error"||t.type==="success"?"#fff":t.type==="warn"?"#1a1400":"var(--text)",
            boxShadow:"0 4px 20px rgba(0,0,0,.35)",
            animation:"qa-toast-in .25s cubic-bezier(.2,.8,.2,1) forwards",
            whiteSpace:"nowrap",maxWidth:"90vw",overflow:"hidden",textOverflow:"ellipsis",
            pointerEvents:"none",
          }}>
            {t.type==="error"?"⚠ ":t.type==="success"?"✓ ":t.type==="warn"?"💡 ":"ℹ "}{t.msg}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}
function useToast() { return React.useContext(ToastContext); }

// ─── 면책 고지 배너 ───────────────────────────────────────────────────────────
function DisclaimerBanner({ context="general" }) {
  const msgs = {
    investment: "이 앱은 목표비중·수익률 등 사용자가 직접 설정한 값을 기반으로 현황을 계산하는 참고용 도구입니다. 투자 결정 전 반드시 공인 금융전문가와 상담하세요. 실제 매수·매도는 증권사 앱에서 직접 실행하세요.",
    tax: "세금 계산은 일반적인 사례를 바탕으로 한 참고용입니다. 실제 신고·납부 전에는 국세청(hometax.go.kr) 또는 세무사에게 확인하세요.",
    simulation: "시뮬레이션 결과는 사용자가 입력한 가정을 기반으로 한 참고용 추정치입니다. 과거 수익률이 미래를 보장하지 않으며, 실제 결과와 다를 수 있습니다.",
    portfolio: "종목 현황·비중·수익률은 사용자 입력 데이터 기반 참고 계산값입니다. 이 앱은 투자자문업 미등록 계산기이며, 실제 매수·매도는 증권사 앱에서 직접 실행하세요.",
    decision: "제시된 항목은 입력 데이터 기반 참고 정보입니다. 투자 결정은 사용자의 판단과 책임 하에 이루어져야 하며, 이 앱은 투자 조언을 제공하지 않습니다.",
    cfo: "이 앱은 투자자문업 미등록 개인 재무 현황 계산기입니다. 제시된 수치와 항목은 모두 참고용이며 투자 결정의 근거로 사용하지 마세요.",
    general: "이 앱은 개인 재무 현황을 정리하는 참고용 계산기입니다. 금융·세무 조언을 제공하지 않습니다.",
  };
  return (
    <div className="disclaimer-banner">
      <strong>⚠ 참고용</strong>
      <span>{msgs[context] || msgs.general}</span>
    </div>
  );
}

// ─── 전역 법적 푸터 ───────────────────────────────────────────────────────────
function LegalFooter() {
  return (
    <div className="legal-footer">
      이 서비스는 투자자문업 등록을 하지 않은 개인 재무 현황 계산기입니다. 제공되는 모든 수치·분석·제안은 참고용이며, 투자 결정의 근거로 사용하지 마세요.
      실제 투자·세무 결정은 공인 금융전문가 또는 세무사와 상담하시기 바랍니다.
    </div>
  );
}


// ─── 커맨드 팔레트 (Ctrl+K / ⌘K) ─────────────────────────────────────────────
function CommandPalette({ onNavigate, onClose, onQuickAdd }) {
  const [query, setQuery] = useState("");
  const inputRef = useRef(null);

  useEffect(() => { setTimeout(() => inputRef.current?.focus(), 50); }, []);

  const NAV_ITEMS = [
    { id:"dashboard",     icon:"◈",  label:"대시보드",        desc:"순자산·현금흐름 한눈에" },
    { id:"transactions",  icon:"↔",  label:"거래내역",         desc:"수입·지출·이체 기록" },
    { id:"assets",        icon:"🏦", label:"자산·부채",        desc:"은행·부동산·대출 잔고" },
    { id:"portfolio",     icon:"📈", label:"포트폴리오",       desc:"주식·ETF 현재가 관리" },
    { id:"budget",        icon:"💰", label:"가계부",           desc:"카테고리별 예산 현황" },
    { id:"planning",      icon:"🎯", label:"목표·계획",        desc:"목돈 마련·이벤트 준비" },
    { id:"professional",  icon:"🧠", label:"전문진단",         desc:"재무비율·등급 심층 분석" },
    { id:"risk",          icon:"🛡️", label:"리스크 분석",      desc:"MDD·집중도·변동성" },
    { id:"analysis",      icon:"📊", label:"재무분석",         desc:"월별 트렌드·패턴 분석" },
    { id:"tax",           icon:"💸", label:"세금·절세",        desc:"ISA·연금 절세 전략" },
    { id:"simulation",    icon:"🔮", label:"미래 시뮬레이션",  desc:"은퇴·복리 시뮬레이션" },
    { id:"monthlyReport", icon:"🧾", label:"월간 리포트",      desc:"월별 재무 요약 리포트" },
    { id:"decision",      icon:"🧭", label:"의사결정 센터",    desc:"CFO 추천 액션 플랜" },
    { id:"goals",         icon:"🎯", label:"목표 자금관리",    desc:"목표별 진행률·월납입" },
    { id:"cfo",           icon:"🏛️", label:"재무현황 요약",    desc:"CFO 스코어·자동 실행" },
    { id:"automation",    icon:"🤖", label:"자동화 시스템",    desc:"트리거·리밸런싱 자동화" },
    { id:"settings",      icon:"⚙",  label:"설정",             desc:"프로필·수익률·ISA 설정" },
    { id:"accounts",      icon:"🏧", label:"계좌관리",         desc:"연결 계좌 추가·편집" },
    { id:"data",          icon:"💾", label:"데이터·백업",      desc:"백업·복원·내보내기" },
  ];

  const ACTIONS = [
    { id:"__quickadd__", icon:"✍️", label:"거래 빠른 입력", desc:"간편 거래 입력 모달 열기", action: () => { onClose(); onQuickAdd(); } },
  ];

  const q = query.trim().toLowerCase();
  const filtered = q
    ? [...ACTIONS, ...NAV_ITEMS].filter(i => i.label.includes(q) || i.desc.includes(q))
    : [...ACTIONS, ...NAV_ITEMS];

  const [sel, setSel] = useState(0);

  const handleKey = (e) => {
    if (e.key === "Escape") { onClose(); return; }
    if (e.key === "ArrowDown") { e.preventDefault(); setSel(s => Math.min(s+1, filtered.length-1)); return; }
    if (e.key === "ArrowUp")   { e.preventDefault(); setSel(s => Math.max(s-1, 0)); return; }
    if (e.key === "Enter" && filtered[sel]) {
      const item = filtered[sel];
      if (item.action) item.action();
      else { onNavigate(item.id); onClose(); }
    }
  };

  useEffect(() => { setSel(0); }, [query]);

  return (
    <div className="cmd-overlay" onClick={onClose}>
      <div className="cmd-box" onClick={e => e.stopPropagation()} onKeyDown={handleKey}>
        <div className="cmd-search-row">
          <span className="cmd-search-icon">🔍</span>
          <input
            ref={inputRef}
            className="cmd-input"
            placeholder="탭 이름이나 기능을 검색하세요..."
            value={query}
            onChange={e => setQuery(e.target.value)}
          />
          <kbd className="cmd-esc" onClick={onClose}>esc</kbd>
        </div>
        <div className="cmd-list">
          {filtered.length === 0 && <div className="cmd-empty">검색 결과가 없습니다</div>}
          {filtered.map((item, i) => (
            <button
              key={item.id}
              className={`cmd-item ${i === sel ? "sel" : ""}`}
              onClick={() => { if (item.action) item.action(); else { onNavigate(item.id); onClose(); } }}
              onMouseEnter={() => setSel(i)}
            >
              <span className="cmd-item-icon">{item.icon}</span>
              <span className="cmd-item-label">{item.label}</span>
              <span className="cmd-item-desc">{item.desc}</span>
              {i === sel && <kbd className="cmd-enter">↵</kbd>}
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


// ─── 차트 공용 헬퍼 ──────────────────────────────────────────────────────────
const CHART_COLORS=["#6c7dff","#34d58a","#f0b429","#ff5c72","#60c5e8","#a78bfa","#f97316","#14b8a6"];
function ChartTooltip({active,payload,label,unit="원"}){
  if(!active||!payload?.length) return null;
  return <div style={{background:"var(--surface2)",border:"1px solid var(--border2)",borderRadius:10,padding:"10px 14px",fontSize:12}}>
    <div style={{color:"var(--text3)",marginBottom:6}}>{label}</div>
    {payload.map((p,i)=><div key={i} style={{color:p.color,fontVariantNumeric:"tabular-nums",marginBottom:2}}>{p.name}: {typeof p.value==="number"?fmt(p.value):p.value}{unit}</div>)}
  </div>;
}
function ChartTooltipPct({active,payload,label}){
  if(!active||!payload?.length) return null;
  return <div style={{background:"var(--surface2)",border:"1px solid var(--border2)",borderRadius:10,padding:"10px 14px",fontSize:12}}>
    <div style={{color:"var(--text3)",marginBottom:6}}>{label}</div>
    {payload.map((p,i)=><div key={i} style={{color:p.color,fontVariantNumeric:"tabular-nums"}}>{p.name}: {Number(p.value).toFixed(1)}%</div>)}
  </div>;
}


// ─── 투자전략 설정 헬퍼 ──────────────────────────────────────────────────────
function getInvestmentTargets(settings){
  const list = Array.isArray(settings?.investmentTargets) ? settings.investmentTargets : [];
  const normalized = list
    .map((t,i)=>({ id:t.id||`target-${i}`, name:String(t.name||"").trim()||`전략${i+1}`, expectedReturn:n(t.expectedReturn), targetWeight:n(t.targetWeight), memo:t.memo||"" }))
    .filter(t=>t.name);
  if(normalized.length) return normalized;
  return [
    {id:"target-nasdaq",name:"나스닥",expectedReturn:n(settings?.annualReturnNasdaq||0.12),targetWeight:n(settings?.targetNasdaqWeight)+n(settings?.targetNasdaqHWeight),memo:"기존 설정 자동 변환"},
    {id:"target-dividend",name:"배당",expectedReturn:n(settings?.annualReturnDividend||0.08),targetWeight:n(settings?.targetDividendWeight),memo:"기존 설정 자동 변환"},
  ];
}
function getInvestmentTargetMap(settings){
  const map={};
  getInvestmentTargets(settings).forEach(t=>{ map[t.name]=n(t.targetWeight); });
  return map;
}
function getWeightedExpectedReturn(settings){
  const targets=getInvestmentTargets(settings);
  const totalW=targets.reduce((sum,t)=>sum+n(t.targetWeight),0);
  if(totalW<=0) return n(settings?.annualReturnNasdaq||0.1);
  return targets.reduce((sum,t)=>sum+n(t.expectedReturn)*n(t.targetWeight),0)/totalW;
}

function buildServerSymbolFromRow(row){ if(row.symbol) return row.symbol; if((row.market==="KRX"||row.market==="KRX ETF")&&/^\d{6}$/.test(String(row.code||row.ticker||""))) return `${String(row.code||row.ticker).padStart(6,"0")}.KS`; return String(row.ticker||row.code||"").trim().toUpperCase(); }
function loadMarketCache(){ try{ return JSON.parse(localStorage.getItem(MARKET_CACHE_KEY)||'{"quotes":{},"fx":null}'); }catch{ return {quotes:{},fx:null}; } }
function saveMarketCache(cache){ try{ localStorage.setItem(MARKET_CACHE_KEY, JSON.stringify({quotes:{},fx:null,...cache,updatedAt:new Date().toISOString()})); }catch(error){ console.warn("시세 캐시 저장 실패:", error); } }
function isFreshMarketAsOf(asOf, maxDays=MAX_MARKET_CACHE_AGE_DAYS){ const t=new Date(asOf||0).getTime(); return Number.isFinite(t)&&t>0&&Date.now()-t<=maxDays*24*60*60*1000; }
function cacheQuoteKey(row){ return buildServerSymbolFromRow(row) || String(row.name||row.id||"").trim(); }
function getCachedQuote(row){ const cache=loadMarketCache(); const key=cacheQuoteKey(row); const hit=key&&cache.quotes?cache.quotes[key]:null; return hit&&n(hit.currentPrice)>0?hit:null; }
function rememberQuote(row, quote){ if(!quote||n(quote.currentPrice)<=0)return; const cache=loadMarketCache(); const key=cacheQuoteKey({...row,...quote}); if(!key)return; cache.quotes={...(cache.quotes||{}),[key]:{...quote,cachedAt:new Date().toISOString()}}; saveMarketCache(cache); }
async function fetchJsonWithTimeout(url, options={}, timeoutMs=7000){
  const controller=new AbortController(); const timer=setTimeout(()=>controller.abort(), timeoutMs);
  try{ const r=await fetch(url,{...options,signal:controller.signal}); const text=await r.text(); let json={}; try{ json=text?JSON.parse(text):{}; }catch{ json={raw:text}; } if(!r.ok) throw new Error(`HTTP ${r.status}`); return json; }
  finally{ clearTimeout(timer); }
}
async function fetchFxUsdKrw(settings={}){
  // 1차: 내부 API
  const internalEndpoints=["/api/fx?base=USD&quote=KRW","/api/exchange-rate?base=USD&quote=KRW"];
  for(const url of internalEndpoints){
    try{ const j=await fetchJsonWithTimeout(url,{},5000); const rate=n(j.rate||j.usdKrw||j.USDKRW||j.item?.rate); if(rate>900&&rate<2000){ const fx={rate,asOf:j.asOf||j.date||j.item?.asOf||new Date().toISOString(),source:url,stale:false}; const cache=loadMarketCache(); saveMarketCache({...cache,fx}); return fx; } }
    catch(error){ console.warn("환율 내부API 실패:", url, error?.message||error); }
  }
  // 2차: Yahoo Finance (USDKRW=X) - 공개 API
  try{
    const yahooUrl="https://query1.finance.yahoo.com/v8/finance/chart/USDKRW=X?interval=1d&range=1d";
    const r=await fetchJsonWithTimeout(yahooUrl,{},7000);
    const rate=n(r?.chart?.result?.[0]?.meta?.regularMarketPrice);
    if(rate>900&&rate<2000){
      const fx={rate,asOf:new Date().toISOString(),source:"yahoo-finance",stale:false};
      const cache=loadMarketCache(); saveMarketCache({...cache,fx}); return fx;
    }
  }catch(e){ console.warn("환율 Yahoo 실패:", e?.message); }
  // 3차: ExchangeRate-API (무료 공개)
  try{
    const r=await fetchJsonWithTimeout("https://open.er-api.com/v6/latest/USD",{},6000);
    const rate=n(r?.rates?.KRW);
    if(rate>900&&rate<2000){
      const fx={rate,asOf:new Date().toISOString(),source:"exchangerate-api",stale:false};
      const cache=loadMarketCache(); saveMarketCache({...cache,fx}); return fx;
    }
  }catch(e){ console.warn("환율 ExchangeRate-API 실패:", e?.message); }
  // 4차: 캐시 및 수동 설정값 fallback
  const cache=loadMarketCache();
  if(cache.fx&&n(cache.fx.rate)>0) return {...cache.fx,stale:true,source:(cache.fx.source||"cache")+"-stale"};
  if(n(settings.fxUsdKrw)>0) return {rate:n(settings.fxUsdKrw),asOf:settings.fxAsOf||"수동/기존값",source:"settings",stale:true};
  throw new Error("환율 조회 실패 (내부API·Yahoo·ExchangeRate-API 모두 실패)");
}
async function fetchQuoteWithFallback(row, previousRow=null){
  const symbol=buildServerSymbolFromRow(row);
  const isKrx=/^\d{6}\.KS$/.test(symbol)||/^\d{6}$/.test(String(row.code||row.ticker||""));
  const code6=String(row.code||row.ticker||"").replace(".KS","").trim();
  // 1차: 내부 API
  try{
    const j=await fetchJsonWithTimeout(`/api/quote?symbol=${encodeURIComponent(symbol)}&name=${encodeURIComponent(row.name||"")}`,{},5000);
    if(j.ok&&j.item&&n(j.item.currentPrice)>0){
      const quote={currentPrice:n(j.item.currentPrice),quoteAsOf:j.item.asOf||new Date().toISOString(),symbol:j.item.symbol||row.symbol,market:j.item.market||row.market,currency:j.item.currency||row.currency,stale:false,source:"internal"};
      rememberQuote(row,quote); return quote;
    }
  }catch(e){ console.warn("시세 내부API 실패:", symbol, e?.message); }
  // 2차: KRX ETF/주식 - 네이버증권 (jina.ai 프록시)
  if(isKrx && code6){
    try{
      const jinaUrl=`https://r.jina.ai/https://finance.naver.com/item/main.naver?code=${code6}`;
      const r=await fetchJsonWithTimeout(jinaUrl,{},8000);
      // jina는 text 반환이므로 raw 파싱
      const text=typeof r==="string"?r:(r.raw||r.text||JSON.stringify(r));
      const m=text.match(/현재가[^\d]*([\d,]+)/)||text.match(/"regularMarketPrice"\s*:\s*([\d.]+)/);
      if(m){
        const price=Number((m[1]||"").replace(/,/g,""));
        if(price>0){
          const quote={currentPrice:price,quoteAsOf:new Date().toISOString(),symbol:code6+".KS",market:"KRX",currency:"KRW",stale:false,source:"naver-jina"};
          rememberQuote(row,quote); return quote;
        }
      }
    }catch(e){ console.warn("시세 네이버/jina 실패:", code6, e?.message); }
  }
  // 3차: Yahoo Finance (KRX는 .KS, 미국주식은 직접)
  try{
    const yahooSymbol=isKrx?(code6+".KS"):symbol;
    const yahooUrl=`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yahooSymbol)}?interval=1d&range=1d`;
    const r=await fetchJsonWithTimeout(yahooUrl,{},7000);
    const meta=r?.chart?.result?.[0]?.meta;
    if(meta&&n(meta.regularMarketPrice)>0){
      const quote={currentPrice:n(meta.regularMarketPrice),quoteAsOf:new Date(n(meta.regularMarketTime)*1000).toISOString(),symbol:yahooSymbol,market:meta.fullExchangeName||row.market,currency:meta.currency||row.currency||"KRW",stale:false,source:"yahoo"};
      rememberQuote(row,quote); return quote;
    }
  }catch(e){ console.warn("시세 Yahoo 실패:", symbol, e?.message); }
  // 4차: 캐시 및 이전값 fallback
  const cached=getCachedQuote(row);
  if(cached) return {currentPrice:n(cached.currentPrice),quoteAsOf:cached.quoteAsOf||cached.cachedAt,symbol:cached.symbol||row.symbol,market:cached.market||row.market,currency:cached.currency||row.currency,stale:true,source:"cache"};
  if(previousRow&&n(previousRow.currentPrice)>0) return {currentPrice:n(previousRow.currentPrice),quoteAsOf:previousRow.quoteAsOf||"기존값",symbol:previousRow.symbol||row.symbol,market:previousRow.market||row.market,currency:previousRow.currency||row.currency,stale:true,source:"previous"};
  throw new Error("시세 조회 실패 (내부API·네이버·Yahoo 모두 실패)");
}

// ── 시세·환율 갱신 (포트폴리오 탭 버튼과 앱 시작 시 자동 갱신이 함께 사용) ─────
async function fetchPortfolioQuotes(portfolio){
  const list=Array.isArray(portfolio)?portfolio:[];
  if(!list.length) return [];
  const items=list.map(p=>({id:p.id,symbol:buildServerSymbolFromRow(p),name:p.name,code:p.code,ticker:p.ticker}));
  try{
    const j=await fetchJsonWithTimeout("/api/bulk-quotes",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({items})},9000);
    if(!j.ok) throw new Error("bulk invalid");
    return Array.isArray(j.results)?j.results:[];
  }catch(error){
    console.warn("전체 현재가 API 실패, 개별 fallback 실행:", error?.message||error);
    return Promise.all(list.map(async p=>{ try{ const q=await fetchQuoteWithFallback(p,p); return {id:p.id,ok:true,currentPrice:q.currentPrice,asOf:q.quoteAsOf,symbol:q.symbol,currency:q.currency,stale:q.stale,source:q.source}; }catch{ return {id:p.id,ok:false}; } }));
  }
}
function summarizeQuoteResults(portfolio, results){
  let okCount=0, staleCount=0, failCount=0;
  for(const p of (portfolio||[])){ const hit=(results||[]).find(x=>x.id===p.id); if(!hit||!hit.ok||n(hit.currentPrice)<=0){failCount++;continue;} okCount++; if(hit.stale) staleCount++; }
  return {okCount,staleCount,failCount};
}
function applyQuoteResults(d, results){
  return {...d,settings:{...d.settings,marketDataLastUpdated:new Date().toISOString()},portfolio:d.portfolio.map(p=>{
    const hit=(results||[]).find(x=>x.id===p.id);
    if(!hit||!hit.ok||n(hit.currentPrice)<=0) return p;
    const next={...p,currentPrice:n(hit.currentPrice||p.currentPrice),quoteAsOf:hit.asOf||hit.quoteAsOf||p.quoteAsOf,symbol:hit.symbol||p.symbol,currency:hit.currency||p.currency};
    rememberQuote(next,{currentPrice:next.currentPrice,quoteAsOf:next.quoteAsOf,symbol:next.symbol,market:next.market,currency:next.currency});
    return next;
  })};
}
async function fetchAllFx(settings={}){
  const fx=await fetchFxUsdKrw(settings);
  const [jpyRes,eurRes,cnyRes]=await Promise.allSettled([
    fetch("/api/fx?base=JPY&quote=KRW").then(r=>r.json()),
    fetch("/api/fx?base=EUR&quote=KRW").then(r=>r.json()),
    fetch("/api/fx?base=CNY&quote=KRW").then(r=>r.json()),
  ]);
  const pick=r=>r.status==="fulfilled"&&r.value?.ok?n(r.value.rate):0;
  return {fx,fxJpy:pick(jpyRes),fxEur:pick(eurRes),fxCny:pick(cnyRes)};
}
function applyFxResult(d, {fx,fxJpy,fxEur,fxCny}){
  return {...d,settings:{...d.settings,
    fxUsdKrw:fx.rate,fxAsOf:fx.asOf,
    ...(fxJpy>0?{fxJpyKrw:fxJpy}:{}),
    ...(fxEur>0?{fxEurKrw:fxEur}:{}),
    ...(fxCny>0?{fxCnyKrw:fxCny}:{}),
    marketDataLastUpdated:new Date().toISOString(),
  }};
}



function TaxGanttChart({ calendar }) {
  const year = calendar.year;
  const today = new Date();
  const todayMonth = today.getMonth() + 1;
  const todayDay = today.getDate();
  const daysInYear = (y) => ((y % 4 === 0 && y % 100 !== 0) || y % 400 === 0) ? 366 : 365;
  const totalDays = daysInYear(year);

  // 날짜 → 연간 경과일수(1-based)
  const toDayOfYear = (month, day) => {
    const d = new Date(year, month - 1, day);
    const start = new Date(year, 0, 1);
    return Math.floor((d - start) / 86400000) + 1;
  };

  const todayDoy = toDayOfYear(todayMonth, todayDay);

  const TONE_COLOR = {
    amber:  { bar: "rgba(240,180,41,.22)",  border: "rgba(240,180,41,.7)",  text: "var(--amber)" },
    green:  { bar: "rgba(52,213,138,.18)",  border: "rgba(52,213,138,.6)",  text: "var(--green)" },
    info:   { bar: "rgba(108,125,255,.14)", border: "rgba(108,125,255,.5)", text: "var(--accent2)" },
    accent: { bar: "rgba(108,125,255,.18)", border: "rgba(108,125,255,.6)", text: "var(--accent)" },
    red:    { bar: "rgba(255,92,114,.16)",  border: "rgba(255,92,114,.6)",  text: "var(--red)" },
  };

  const TYPE_ICON = { 신고:"📋", 납부:"💳", 절세:"💚", 만기:"🔔", 예정:"📅", 시뮬:"🔮" };

  // 마감일만 있는 이벤트는 기간 3일로 표시
  const rows = calendar.events.map(e => {
    const endDoy = toDayOfYear(e.month, e.day);
    const startDoy = e.hasPeriod
      ? toDayOfYear(e.startMonth, e.startDay)
      : Math.max(endDoy - 2, 1);
    const leftPct = ((startDoy - 1) / totalDays) * 100;
    const widthPct = Math.max(((endDoy - startDoy + 1) / totalDays) * 100, 0.5);
    const c = TONE_COLOR[e.tone] || TONE_COLOR.info;
    const isPast = endDoy < todayDoy;
    const isActive = startDoy <= todayDoy && todayDoy <= endDoy;
    return { ...e, startDoy, endDoy, leftPct, widthPct, c, isPast, isActive };
  }).sort((a, b) => a.startDoy - b.startDoy);

  const todayPct = ((todayDoy - 1) / totalDays) * 100;
  const MONTH_LABELS = ["1월","2월","3월","4월","5월","6월","7월","8월","9월","10월","11월","12월"];

  const [hovered, setHovered] = useState(null);

  return (
    <div className="tax-gantt-wrap">
      <div className="tax-gantt-header">
        <div className="tax-gantt-label-col"/>
        <div className="tax-gantt-track-area">
          {MONTH_LABELS.map((lbl, i) => (
            <div key={i} className="tax-gantt-month-col" style={{left:`${(i/12)*100}%`, width:`${100/12}%`}}>
              <span className="tax-gantt-month-lbl">{lbl}</span>
            </div>
          ))}
          {/* 오늘 선 */}
          <div className="tax-gantt-today-line" style={{left:`${todayPct}%`}}>
            <span className="tax-gantt-today-badge">오늘</span>
          </div>
        </div>
      </div>

      <div className="tax-gantt-rows">
        {rows.map((e, i) => (
          <div
            key={`${e.title}-${i}`}
            className={`tax-gantt-row ${e.isPast ? "past" : ""} ${e.isActive ? "active" : ""}`}
            onMouseEnter={() => setHovered(i)}
            onMouseLeave={() => setHovered(null)}
          >
            <div className="tax-gantt-label-col">
              <span className="tax-gantt-type-icon">{TYPE_ICON[e.type] || "📌"}</span>
              <span className="tax-gantt-title">{e.title}</span>
            </div>
            <div className="tax-gantt-track-area">
              {/* 배경 격자선 */}
              {MONTH_LABELS.map((_,mi) => (
                <div key={mi} className="tax-gantt-grid-line" style={{left:`${(mi/12)*100}%`}}/>
              ))}
              {/* 오늘 선 */}
              <div className="tax-gantt-today-line" style={{left:`${todayPct}%`}}/>
              {/* 바 */}
              <div
                className="tax-gantt-bar"
                style={{
                  left: `${e.leftPct}%`,
                  width: `${e.widthPct}%`,
                  background: e.c.bar,
                  borderColor: e.c.border,
                  opacity: e.isPast ? 0.45 : 1,
                }}
              >
                <span className="tax-gantt-bar-text" style={{color: e.c.text}}>
                  {e.hasPeriod
                    ? `${e.startMonth}/${e.startDay} ~ ${e.month}/${e.day}`
                    : `~${e.month}/${e.day}`}
                </span>
              </div>
              {/* 툴팁 */}
              {hovered === i && (
                <div className="tax-gantt-tooltip">
                  <div className="tax-gantt-tt-title">{TYPE_ICON[e.type]} {e.title}</div>
                  <div className="tax-gantt-tt-period">
                    {e.hasPeriod
                      ? `${year}.${String(e.startMonth).padStart(2,"0")}.${String(e.startDay).padStart(2,"0")} ~ ${year}.${String(e.month).padStart(2,"0")}.${String(e.day).padStart(2,"0")}`
                      : `마감: ${e.date}`}
                  </div>
                  <div className="tax-gantt-tt-desc">{e.desc}</div>
                  {e.isPast && <div className="tax-gantt-tt-past">✓ 기간 종료</div>}
                  {e.isActive && <div className="tax-gantt-tt-active">⚡ 진행 중</div>}
                </div>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}




// ─── Calculation Validation Center ───────────────────────────────────────────
function nearEqual(a,b,tolerance=1){return Math.abs(n(a)-n(b))<=tolerance;}
function calcAuditBadge(errorCount,warnCount){if(errorCount>0)return{cls:"badge-red",text:"확인필요"};if(warnCount>0)return{cls:"badge-amber",text:"주의"};return{cls:"badge-green",text:"정상"};}
function buildCalculationAudit({data,dashboard,financialAnalysis,monthlySeries,budgetAnalysis,taxAnalysis,futureSim}){
  const month=thisMonthISO();
  const tx=(data.transactions||[]).filter(t=>monthOf(t.date)===month);
  const income=tx.filter(t=>t.type==="수입").reduce((s,t)=>s+n(t.amount),0);
  const expense=tx.filter(t=>t.type==="지출").reduce((s,t)=>s+n(t.amount),0);
  const net=income-expense;
  const assets=(data.assets||[]).filter(a=>a.kind==="자산").reduce((s,a)=>s+n(a.current),0);
  const liabs=(data.assets||[]).filter(a=>a.kind==="부채").reduce((s,a)=>s+n(a.current),0);
  const portKRW=(data.portfolio||[]).reduce((s,p)=>s+n(p.qty)*priceToKRW(p,data.settings||{}),0);
  const portDash=n(dashboard?.portValue);
  const netWorthKRW=assets-liabs+portKRW;
  const row=(monthlySeries||[]).find(r=>r.month===month)||{net:0};
  const budgetSpent=(budgetAnalysis||[]).reduce((s,b)=>s+n(b.spent),0);
  const taxValue=(taxAnalysis||[]).reduce((s,r)=>s+n(r.value),0);
  const futureLast=(futureSim||[]).length?futureSim[futureSim.length-1]:null;
  const usdRows=(data.portfolio||[]).filter(p=>normalizeCurrency(p.currency)==="USD"&&n(p.qty)>0);
  const fx=getFxUsdKrw(data.settings||{});
  const checks=[
    {id:"income",area:"월간",title:"수입 합계",expected:income,actual:n(dashboard?.income),formula:"이번 달 수입 거래 합계 = 대시보드 수입",action:"수입 거래의 날짜·금액·구분을 확인",severity:nearEqual(income,dashboard?.income)?"ok":"error"},
    {id:"expense",area:"월간",title:"지출 합계",expected:expense,actual:n(dashboard?.expense),formula:"이번 달 지출 거래 합계 = 대시보드 지출",action:"지출 거래의 날짜·금액·구분을 확인",severity:nearEqual(expense,dashboard?.expense)?"ok":"error"},
    {id:"net",area:"월간",title:"순수입",expected:net,actual:n(dashboard?.net),formula:"수입 - 지출 = 순수입",action:"월 필터와 거래유형을 확인",severity:nearEqual(net,dashboard?.net)?"ok":"error"},
    {id:"series",area:"월간추이",title:"월간 추이 일치",expected:net,actual:n(row.net),formula:"월간추이 순수입 = 거래 기준 순수입",action:"거래 날짜 형식 YYYY-MM-DD 확인",severity:nearEqual(net,row.net)?"ok":"error"},
    {id:"assets",area:"자산",title:"총자산",expected:assets,actual:n(dashboard?.totalAssets),formula:"자산 current 합계 = 총자산",action:"자산/부채 구분값 확인",severity:nearEqual(assets,dashboard?.totalAssets)?"ok":"error"},
    {id:"liabs",area:"부채",title:"총부채",expected:liabs,actual:n(dashboard?.totalLiabs),formula:"부채 current 합계 = 총부채",action:"부채 잔액은 양수 입력 권장",severity:nearEqual(liabs,dashboard?.totalLiabs)?"ok":"error"},
    {id:"portfolio",area:"투자",title:"포트폴리오 원화평가",expected:portKRW,actual:n(financialAnalysis?.total),formula:"수량 × 현재가 × 환율",action:"USD 종목은 환율 입력 확인",severity:nearEqual(portKRW,financialAnalysis?.total)?"ok":"error"},
    {id:"portfolioDash",area:"투자",title:"대시보드 투자금액",expected:portKRW,actual:portDash,formula:"대시보드 투자금액 = 원화 환산 평가액",action:usdRows.length?"대시보드 계산식에 USD 환율 반영 필요":"포트폴리오 계산식 확인",severity:nearEqual(portKRW,portDash)?"ok":(usdRows.length?"warn":"error")},
    {id:"nw",area:"순자산",title:"순자산",expected:netWorthKRW,actual:n(dashboard?.netWorth),formula:"총자산 - 총부채 + 포트폴리오 원화평가",action:usdRows.length?"해외주식 환율 반영 기준 통일":"순자산 계산식 확인",severity:nearEqual(netWorthKRW,dashboard?.netWorth)?"ok":(usdRows.length?"warn":"error")},
    {id:"budget",area:"예산",title:"예산 지출 합계",expected:expense,actual:budgetSpent,formula:"예산 사용액 합계 = 이번 달 지출",action:"예산에 없는 지출 대분류 추가",severity:nearEqual(expense,budgetSpent)?"ok":"warn"},
    {id:"tax",area:"세금",title:"계좌별 세금 평가금액",expected:portKRW,actual:taxValue,formula:"세금 그룹 합계 = 포트폴리오 원화평가",action:"계좌명을 ISA/연금저축/IRP/일반계좌 기준과 맞추기",severity:nearEqual(portKRW,taxValue)?"ok":"error"},
    {id:"sim",area:"시뮬레이션",title:"미래 시뮬레이션 유효성",expected:n((futureLast||{}).total),actual:n((futureLast||{}).total),formula:"은퇴연령 > 현재나이, 결과값 0 이상",action:"현재나이·은퇴나이·월투자금·수익률 확인",severity:n(data.settings?.retireAge)<=n(data.settings?.currentAge)?"warn":(n((futureLast||{}).total)>=0?"ok":"error")},
  ];
  const warnings=[];
  if(usdRows.length>0&&fx<=0)warnings.push({title:"USD 환율 미설정",text:"해외주식이 있지만 환율이 0입니다.",action:"설정에서 USD/KRW 환율 입력"});
  if((data.transactions||[]).some(t=>n(t.amount)<0))warnings.push({title:"음수 거래 감지",text:"음수 금액은 월간 합계를 왜곡할 수 있습니다.",action:"금액은 양수, 유형으로 수입/지출 구분"});
  if((data.assets||[]).some(a=>n(a.current)<0))warnings.push({title:"음수 자산/부채 감지",text:"순자산 계산이 틀어질 수 있습니다.",action:"부채도 양수 잔액으로 입력"});
  const errorCount=checks.filter(c=>c.severity==="error").length;
  const warnCount=checks.filter(c=>c.severity==="warn").length+warnings.length;
  return{checks,warnings,summary:{errorCount,warnCount,okCount:checks.filter(c=>c.severity==="ok").length,total:checks.length,score:clamp(Math.round(100-errorCount*18-warnCount*7),0,100),badge:calcAuditBadge(errorCount,warnCount),numbers:{income,expense,net,assets,liabs,portKRW,netWorthKRW,dashboardNW:n(dashboard?.netWorth)}}};
}


// ─── Step 2 MDD / Risk Tab Integrated ─────────────────────────────────────────
const pct = (v, d = 1) => `${n(v).toFixed(d)}%`;

const DEFAULT_STRESS = [
  {
    key: "dotcom",
    name: "닷컴버블급",
    nasdaq: -0.78,
    dividend: -0.35,
    cash: 0,
    bond: -0.08,
    stock: -0.45,
    etc: -0.25,
    memo: "나스닥·성장주 집중 포트폴리오의 최악 구간 가정",
  },
  {
    key: "gfc",
    name: "금융위기급",
    nasdaq: -0.52,
    dividend: -0.38,
    cash: 0,
    bond: 0.05,
    stock: -0.50,
    etc: -0.30,
    memo: "주식 전반 급락, 현금성 자산 방어 가정",
  },
  {
    key: "covid",
    name: "코로나급 단기급락",
    nasdaq: -0.30,
    dividend: -0.25,
    cash: 0,
    bond: 0.02,
    stock: -0.32,
    etc: -0.20,
    memo: "짧고 강한 급락 후 회복 가능성 가정",
  },
  {
    key: "rate",
    name: "금리충격/성장주 조정",
    nasdaq: -0.35,
    dividend: -0.18,
    cash: 0,
    bond: -0.10,
    stock: -0.25,
    etc: -0.18,
    memo: "고PER 성장주 조정에 더 큰 충격 가정",
  },
];

function classifyAssetClass(row) {
  const raw = `${row.assetClass || ""} ${row.name || ""}`.toLowerCase();

  if (raw.includes("현금") || raw.includes("cash") || raw.includes("kofr") || raw.includes("파킹")) return "cash";
  if (raw.includes("채권") || raw.includes("bond")) return "bond";
  if (raw.includes("배당") || raw.includes("dividend") || raw.includes("dow")) return "dividend";
  if (raw.includes("나스닥") || raw.includes("nasdaq") || raw.includes("qqq")) return "nasdaq";
  if (raw.includes("주식") || raw.includes("stock") || raw.includes("반도체") || raw.includes("ai")) return "stock";
  return "etc";
}

function getValue(row) {
  if (Number.isFinite(Number(row.value))) return n(row.value);
  return n(row.qty) * n(row.currentPrice || row.avgPrice);
}

function normalizeRows(data, financialAnalysis) {
  const sourceRows =
    Array.isArray(financialAnalysis?.rows) && financialAnalysis.rows.length
      ? financialAnalysis.rows
      : Array.isArray(data?.portfolio)
        ? data.portfolio
        : [];

  const rows = sourceRows
    .map((r) => {
      const value = getValue(r);
      const sigma = n(r.riskSigma || r.sigma || 0.22);
      return {
        id: r.id || `${r.name}-${Math.random()}`,
        name: r.name || "미지정",
        assetClass: r.assetClass || classifyAssetClass(r),
        riskKey: classifyAssetClass(r),
        value,
        sigma,
        currentPrice: n(r.currentPrice),
        avgPrice: n(r.avgPrice),
        qty: n(r.qty),
      };
    })
    .filter((r) => r.value > 0);

  const total = rows.reduce((s, r) => s + r.value, 0);

  return rows.map((r) => ({
    ...r,
    weight: total > 0 ? r.value / total : 0,
    loss1y: r.value * r.sigma,
    loss2y: r.value * r.sigma * 2,
  }));
}

function portfolioVolatility(rows) {
  // 단순 상관 가정: 같은 위험자산끼리는 0.65, 현금과 위험자산 0.05, 채권 0.25
  let variance = 0;
  rows.forEach((a, i) => {
    rows.forEach((b, j) => {
      let corr = 0.65;
      if (a.riskKey === "cash" || b.riskKey === "cash") corr = 0.05;
      else if (a.riskKey === "bond" || b.riskKey === "bond") corr = 0.25;
      else if (a.riskKey === b.riskKey) corr = 0.85;
      variance += a.weight * b.weight * a.sigma * b.sigma * corr;
    });
  });
  return Math.sqrt(Math.max(variance, 0));
}

function maxConcentration(rows) {
  if (!rows.length) return { name: "-", weight: 0 };
  return rows.reduce((m, r) => (r.weight > m.weight ? r : m), rows[0]);
}

function stressLoss(rows, scenario) {
  const total = rows.reduce((s, r) => s + r.value, 0);
  const loss = rows.reduce((s, r) => {
    const shock = scenario[r.riskKey] ?? scenario.etc ?? -0.25;
    return s + r.value * shock;
  }, 0);
  return {
    scenario: scenario.name,
    memo: scenario.memo,
    lossAmount: loss,
    lossPct: total > 0 ? loss / total : 0,
    afterAmount: total + loss,
  };
}

function makeRiskGrade({ vol, worstMddPct, concentration }) {
  const score =
    (vol >= 0.25 ? 35 : vol >= 0.18 ? 25 : vol >= 0.12 ? 15 : 8) +
    (Math.abs(worstMddPct) >= 0.5 ? 35 : Math.abs(worstMddPct) >= 0.35 ? 25 : Math.abs(worstMddPct) >= 0.2 ? 15 : 5) +
    (concentration >= 0.75 ? 30 : concentration >= 0.55 ? 22 : concentration >= 0.35 ? 14 : 6);

  if (score >= 75) return { label: "매우 높음", color: "red", score };
  if (score >= 55) return { label: "높음", color: "amber", score };
  if (score >= 35) return { label: "보통", color: "accent", score };
  return { label: "낮음", color: "green", score };
}

function calculateMddRisk({ data, financialAnalysis, scenarios = DEFAULT_STRESS } = {}) {
  const rows = normalizeRows(data, financialAnalysis);
  const total = rows.reduce((s, r) => s + r.value, 0);
  const vol = portfolioVolatility(rows);
  const concentration = maxConcentration(rows);
  const stress = scenarios.map((s) => stressLoss(rows, s)).sort((a, b) => a.lossPct - b.lossPct);
  const worst = stress[0] || { scenario: "-", lossAmount: 0, lossPct: 0, afterAmount: total };
  const grade = makeRiskGrade({ vol, worstMddPct: worst.lossPct, concentration: concentration.weight });

  const alerts = [];
  if (concentration.weight >= 0.7) alerts.push(`단일 종목/전략 비중이 ${pct(concentration.weight * 100)}입니다. 집중 위험이 큽니다.`);
  if (vol >= 0.22) alerts.push(`연 변동성 추정치가 ${pct(vol * 100)}로 높습니다.`);
  if (Math.abs(worst.lossPct) >= 0.45) alerts.push(`최악 시나리오에서 ${pct(Math.abs(worst.lossPct) * 100)} 수준의 손실 가능성을 가정합니다.`);
  if (!rows.length) alerts.push("포트폴리오 평가금액이 없어 리스크를 계산할 수 없습니다.");

  return {
    total,
    rows,
    vol,
    concentration,
    stress,
    worst,
    grade,
    alerts,
  };
}

function Badge({ color, children }) {
  const cls =
    color === "red"
      ? "badge badge-red"
      : color === "amber"
        ? "badge badge-amber"
        : color === "green"
          ? "badge badge-green"
          : "badge badge-accent";
  return <span className={cls}>{children}</span>;
}

function MetricCard({ label, value, sub, tone }) {
  const color =
    tone === "red" ? "var(--red)" :
    tone === "amber" ? "var(--amber)" :
    tone === "green" ? "var(--green)" :
    "var(--accent)";
  return (
    <div className="kpi-card">
      <div className="kpi-label">{label}</div>
      <div className="kpi-value" style={{ color, fontSize: 24 }}>{value}</div>
      {sub && <div className="kpi-sub" style={{ color: "var(--text3)" }}>{sub}</div>}
    </div>
  );
}

function ScenarioEditor({ scenarios, setScenarios }) {
  const update = (idx, key, value) => {
    setScenarios((prev) => prev.map((s, i) => i === idx ? { ...s, [key]: value } : s));
  };

  return (
    <div className="card">
      <div className="card-title">
        <h3>스트레스 시나리오 수동 조정</h3>
        <button className="btn btn-sm btn-ghost" onClick={() => setScenarios(DEFAULT_STRESS)}>
          기본값 복구
        </button>
      </div>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>시나리오</th>
              <th className="td-right">나스닥</th>
              <th className="td-right">배당</th>
              <th className="td-right">주식</th>
              <th className="td-right">채권</th>
              <th className="td-right">현금</th>
              <th>메모</th>
            </tr>
          </thead>
          <tbody>
            {scenarios.map((s, idx) => (
              <tr key={s.key}>
                <td className="td-name">{s.name}</td>
                {["nasdaq", "dividend", "stock", "bond", "cash"].map((key) => (
                  <td key={key} className="td-right">
                    <input
                      className="risk-input"
                      value={s[key]}
                      onChange={(e) => update(idx, key, Number(e.target.value))}
                      placeholder="-0.35"
                    />
                  </td>
                ))}
                <td>
                  <input
                    className="risk-input"
                    value={s.memo}
                    onChange={(e) => update(idx, "memo", e.target.value)}
                    placeholder="메모"
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="small muted" style={{ marginTop: 10 }}>
        입력값은 -0.35 = -35% 충격을 의미합니다. 이 화면의 값은 현재 화면 계산용이며, 저장 기능을 붙이려면 data.settings에 별도 저장키를 연결하면 됩니다.
      </div>
    </div>
  );
}

function Step2MddRiskPanel({ data, financialAnalysis }) {
  const [showEditor, setShowEditor] = useState(false);
  const [scenarios, setScenarios] = useState(DEFAULT_STRESS);

  const risk = useMemo(
    () => calculateMddRisk({ data, financialAnalysis, scenarios }),
    [data, financialAnalysis, scenarios]
  );

  const riskCoach = useMemo(() => buildIntegratedCoach({ area:"리스크 분석", data, financialAnalysis }), [data, financialAnalysis]);
  const worstTone = Math.abs(risk.worst.lossPct) >= 0.45 ? "red" : Math.abs(risk.worst.lossPct) >= 0.3 ? "amber" : "green";
  const volTone = risk.vol >= 0.22 ? "red" : risk.vol >= 0.15 ? "amber" : "green";
  const concTone = risk.concentration.weight >= 0.7 ? "red" : risk.concentration.weight >= 0.5 ? "amber" : "green";

  return (
    <div className="stack">
      <AICoachPanel coach={riskCoach}/>
      <div className="row-between">
        <div>
          <h2 style={{ fontSize: 22, letterSpacing: "-.03em", marginBottom: 6 }}>🛡️ 2단계 리스크 / MDD 분석</h2>
          <div className="muted small">포트폴리오가 급락장에서 얼마나 흔들릴 수 있는지 계산합니다.</div>
        </div>
        <button className="btn btn-ghost" onClick={() => setShowEditor((v) => !v)}>
          {showEditor ? "시나리오 접기" : "시나리오 조정"}
        </button>
      </div>

      <div className="kpi-grid">
        <MetricCard label="리스크 등급" value={risk.grade.label} sub={`점수 ${Math.round(risk.grade.score)}점`} tone={risk.grade.color} />
        <MetricCard label="연 변동성 추정" value={pct(risk.vol * 100)} sub="포트폴리오 σ 기준" tone={volTone} />
        <MetricCard label="최악 시나리오 MDD" value={`-${pct(Math.abs(risk.worst.lossPct) * 100)}`} sub={risk.worst.scenario} tone={worstTone} />
        <MetricCard label="최대 집중 비중" value={pct(risk.concentration.weight * 100)} sub={risk.concentration.name} tone={concTone} />
      </div>

      {risk.alerts.length > 0 && (
        <div className="card">
          <h3>자동 경고</h3>
          <div className="stack">
            {risk.alerts.map((a, i) => (
              <div key={i} className={i === 0 ? "alert alert-warn" : "alert alert-info"}>
                {a}
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="g2">
        <div className="card">
          <h3>스트레스 테스트 결과</h3>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>시나리오</th>
                  <th className="td-right">손실률</th>
                  <th className="td-right">손실금액</th>
                  <th className="td-right">하락 후 평가액</th>
                  <th>판정</th>
                </tr>
              </thead>
              <tbody>
                {risk.stress.map((s) => {
                  const abs = Math.abs(s.lossPct);
                  const tone = abs >= 0.45 ? "red" : abs >= 0.3 ? "amber" : "green";
                  return (
                    <tr key={s.scenario}>
                      <td className="td-name">{s.scenario}</td>
                      <td className="td-right td-mono text-red">-{pct(abs * 100)}</td>
                      <td className="td-right td-mono text-red">{fmt(Math.abs(s.lossAmount))}원</td>
                      <td className="td-right td-mono">{fmt(s.afterAmount)}원</td>
                      <td><Badge color={tone}>{tone === "red" ? "위험" : tone === "amber" ? "주의" : "방어 가능"}</Badge></td>
                    </tr>
                  );
                })}
                {!risk.stress.length && <tr><td colSpan={5}><div className="empty">포트폴리오 데이터가 없습니다.</div></td></tr>}
              </tbody>
            </table>
          </div>
        </div>

        <div className="card">
          <h3>종목별 손실 민감도</h3>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>종목</th>
                  <th>분류</th>
                  <th className="td-right">비중</th>
                  <th className="td-right">-1σ 손실</th>
                  <th className="td-right">-2σ 손실</th>
                </tr>
              </thead>
              <tbody>
                {risk.rows
                  .slice()
                  .sort((a, b) => b.weight - a.weight)
                  .map((r) => (
                    <tr key={r.id}>
                      <td className="td-name">{r.name}</td>
                      <td><span className="badge badge-muted">{r.assetClass || r.riskKey}</span></td>
                      <td className="td-right td-mono">{pct(r.weight * 100)}</td>
                      <td className="td-right td-mono text-red">{fmt(r.loss1y)}원</td>
                      <td className="td-right td-mono text-red">{fmt(r.loss2y)}원</td>
                    </tr>
                  ))}
                {!risk.rows.length && <tr><td colSpan={5}><div className="empty">보유 종목이 없습니다.</div></td></tr>}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {showEditor && <ScenarioEditor scenarios={scenarios} setScenarios={setScenarios} />}

      <div className="card">
        <h3>해석 가이드</h3>
        <div className="g3">
          <div className="alert alert-info">MDD는 실제 미래 예측이 아니라 “이 정도 하락도 감당 가능한가”를 점검하는 방어 지표입니다.</div>
          <div className="alert alert-warn">나스닥 비중이 높으면 장기 기대수익은 커질 수 있지만, 은퇴 직전 급락 리스크도 함께 커집니다.</div>
          <div className="alert alert-ok">목표비중·현금비중·비상금이 함께 관리되면 하락장에서 강제매도 위험을 줄일 수 있습니다.</div>
        </div>
      </div>

      <style>{`
        .risk-input{
          width:100%;
          min-width:72px;
          padding:9px 11px;
          border:1px solid var(--border2);
          border-radius:10px;
          background:var(--surface2);
          color:var(--text);
          font-size:12px;
          outline:none;
          font-family:inherit;
        }
        .risk-input:focus{
          border-color:var(--accent);
          box-shadow:0 0 0 3px var(--accent-bg);
        }
      `}</style>
    </div>
  );
}


// ─── NAV CONFIG ──────────────────────────────────────────────────────────────
const NAV = [
  { section: "메인" },
  { id:"dashboard", icon:"◈", label:"대시보드" },
  { section: "입력" },
  { id:"transactions", icon:"↔", label:"거래내역" },
  { id:"assets", icon:"🏦", label:"자산·부채" },
  { id:"portfolio", icon:"📈", label:"포트폴리오" },
  { id:"budget", icon:"💰", label:"가계부" },
  { id:"planning", icon:"🎯", label:"목표·계획" },
  { section: "분석" },
  { id:"professional", icon:"🧠", label:"전문진단" },
  { id:"risk", icon:"🛡️", label:"리스크" },
  { id:"analysis", icon:"📊", label:"재무분석" },
  { id:"tax", icon:"💸", label:"세금·절세" },
  { id:"simulation", icon:"🔮", label:"미래시뮬레이션" },
  { id:"monthlyReport", icon:"🧾", label:"월간 리포트" },
  { id:"decision", icon:"🧭", label:"의사결정 센터" },
  { id:"goals", icon:"🎯", label:"목표 자금관리" },
  { id:"cfo", icon:"🏛️", label:"재무현황 요약" },
  { id:"automation", icon:"🤖", label:"자동화 시스템" },
  { section: "관리" },
  { id:"settings", icon:"⚙", label:"설정" },
  { id:"accounts", icon:"🏧", label:"계좌관리" },
  { id:"data", icon:"💾", label:"데이터·백업" },
];

const PAGE_TITLES = { dashboard:"대시보드", transactions:"거래내역", assets:"자산·부채", portfolio:"투자 포트폴리오", budget:"가계부", planning:"목표·계획", professional:"전문진단", risk:"리스크 분석", analysis:"재무분석", tax:"세금·절세", simulation:"미래 시뮬레이션", monthlyReport:"월간 리포트", decision:"의사결정 센터", goals:"목표 자금관리", cfo:"재무현황 요약", automation:"자동화 시스템", settings:"설정", accounts:"계좌관리", data:"데이터 관리" };

export {
  fetchPortfolioQuotes,
  summarizeQuoteResults,
  applyQuoteResults,
  fetchAllFx,
  applyFxResult,
  STORAGE_KEY,
  LEGACY_STORAGE_KEYS,
  STORAGE_BACKUP_PREFIX,
  STORAGE_TEMP_KEY,
  MAX_BACKUPS,
  MARKET_CACHE_KEY,
  MAX_MARKET_CACHE_AGE_DAYS,
  SUPABASE_URL,
  SUPABASE_ANON_KEY,
  CLOUD_TABLE,
  AUTH_ID_DOMAIN,
  supabase,
  normalizeLoginId,
  isValidLoginId,
  loginIdToAuthEmail,
  displayAccountName,
  todayISO,
  thisMonthISO,
  uid,
  n,
  fmt,
  fmtPct,
  clamp,
  monthOf,
  DEFAULT_CATEGORIES,
  DEFAULT_SETTINGS,
  DEFAULT_BUDGETS,
  DEFAULT_EVENTS,
  DEFAULT_ACCOUNTS,
  DEFAULT_ASSETS,
  DEFAULT_PORTFOLIO,
  normalizeSalaryLabel,
  normalizeCategories,
  emptyData,
  migrateData,
  safeParseJSON,
  isValidAppData,
  cleanupOldBackups,
  createStorageBackup,
  restoreLatestValidBackup,
  loadData,
  saveData,
  OB_KEY,
  OB_DISCLAIMER_KEY,
  OnboardingWizard,
  GoalGauge,
  NaturalInsightCard,
  buildIntegratedCoach,
  AICoachPanel,
  buildAnalysisNLP,
  AuthBar,
  ValidationMark,
  InfoTooltip,
  Field,
  calcCFOScoreFromMetrics,
  KpiCard,
  ToastContext,
  ToastProvider,
  useToast,
  DisclaimerBanner,
  LegalFooter,
  getIsaUsedThisYear,
  EmptyState,
  CommandPalette,
  KOREAN_FINANCIAL_INSTITUTIONS,
  CARD_INSTITUTION_HINTS,
  SMS_CATEGORY_RULE_STORAGE_KEY,
  SMS_PATTERN_RULE_STORAGE_KEY,
  loadUserSmsCategoryRules,
  loadUserSmsPatternRules,
  normalizeSmsLine,
  detectSmsInstitution,
  parseSmsDate,
  extractSmsAmount,
  detectSmsType,
  extractSmsContent,
  findMatchedAccount,
  applyUserSmsPatternRules,
  parseSmsText,
  guessCategory,
  guessSubcategory,
  CHART_COLORS,
  ChartTooltip,
  ChartTooltipPct,
  getInvestmentTargets,
  getInvestmentTargetMap,
  getWeightedExpectedReturn,
  buildServerSymbolFromRow,
  normalizeCurrency,
  getFxUsdKrw,
  getFxRate,
  priceToKRW,
  investedToKRW,
  loadMarketCache,
  saveMarketCache,
  isFreshMarketAsOf,
  cacheQuoteKey,
  getCachedQuote,
  rememberQuote,
  calcTaxOptimization,
  nearEqual,
  calcAuditBadge,
  buildCalculationAudit,
  pct,
  DEFAULT_STRESS,
  classifyAssetClass,
  getValue,
  normalizeRows,
  portfolioVolatility,
  maxConcentration,
  stressLoss,
  makeRiskGrade,
  calculateMddRisk,
  Badge,
  MetricCard,
  ScenarioEditor,
  Step2MddRiskPanel,
  NAV,
  PAGE_TITLES,
  STYLES,
  fetchQuoteWithFallback,
};
