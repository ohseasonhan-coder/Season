// TaxTab — seasonCore.jsx에서 분리 (탭 화면과 이 탭에서만 쓰는 도우미)
import React, { useState, useMemo, useEffect } from "react";
import { calcTaxOptimization } from "../finance.js";
import {
  AICoachPanel,
  DisclaimerBanner,
  Field,
  KpiCard,
  NaturalInsightCard,
  buildIntegratedCoach,
  clamp,
  fmt,
  n,
  todayISO,
  useToast,
} from "../seasonCore.jsx";

// ─── 세금/절세 자연어 요약 ───────────────────────────────────────────────────
function buildTaxNLP(opt, taxAnalysis) {
  if (!opt) return { tone: "info", icon: "💡", title: "절세 현황", message: "납입 정보를 입력하면 절세 기회를 분석해드릴게요.", actions: [] };

  const totalBenefit = n(opt.totalImmediateBenefit);
  const pensionGap = n(opt.pensionGap);
  const isaGap = n(opt.isaGap);
  const taxNow = n(opt.taxableTaxNow);

  let tone, icon, message;
  const actions = [];

  if (totalBenefit === 0 && pensionGap === 0 && isaGap === 0) {
    tone = "green"; icon = "🏆";
    message = "절세 한도를 거의 다 활용하고 있어요. ISA와 연금 한도를 최대한 채웠다면 현재 세금 전략은 매우 효율적이에요.";
  } else if (totalBenefit > 500000) {
    tone = "accent"; icon = "💰";
    message = `지금 바로 활용할 수 있는 절세 기회가 약 ${fmt(totalBenefit)}원 있어요.`;
    if (pensionGap > 0) {
      message += ` 연금/IRP에 ${fmt(pensionGap)}원을 더 납입하면 세액공제를 추가로 받을 수 있어요.`;
      actions.push({ label: `연금 ${fmt(pensionGap)}원 추가 납입`, tag: "절세" });
    }
    if (isaGap > 0) {
      message += ` ISA에도 ${fmt(isaGap)}원 여력이 남아있어요.`;
      actions.push({ label: `ISA ${fmt(isaGap)}원 활용`, tag: "절세" });
    }
  } else if (totalBenefit > 0) {
    tone = "amber"; icon = "💡";
    message = `소규모 절세 기회가 ${fmt(totalBenefit)}원 남아있어요.`;
    if (pensionGap > 0) { message += ` 연금 한도를 조금 더 채워보세요.`; actions.push({ label: "연금 한도 점검", tag: "절세" }); }
    if (isaGap > 0) { message += ` ISA 납입 여력도 있어요.`; }
  } else {
    tone = "green"; icon = "✅";
    message = "현재 가용한 절세 전략을 잘 활용하고 있어요.";
  }

  if (taxNow > 100000) {
    message += ` 과세계좌에서 ${fmt(taxNow)}원의 세금 노출이 있어요. 가능하면 절세 계좌로 이동을 검토해보세요.`;
    if (!actions.find(a => a.tag === "절세")) actions.push({ label: "절세계좌 이동 검토", tag: "절세" });
  }

  return { tone, icon, title: "절세 기회 진단", message, actions };
}

// ─── Analysis Tab ─────────────────────────────────────────────────────────────

// ─── Tax / Optimization Tab ───────────────────────────────────────────────


// ─── 세금 캘린더 / 연간 타임라인 ──────────────────────────────────────────────
function taxDeadlineDate(year, month, preferredDay) {
  const last = new Date(year, month, 0).getDate();
  return Math.min(preferredDay, last);
}

function buildTaxCalendar(data, taxAnalysis, futureSim) {
  const s = data.settings || {};
  const now = new Date();
  const year = now.getFullYear();
  const currentMonth = now.getMonth() + 1;
  const groups = Object.fromEntries((taxAnalysis || []).map(g => [g.name, g]));
  const taxableTax = n(groups.일반계좌?.estimatedTax);
  const isaGap = Math.max(n(s.isaAnnualLimit) - n(s.annualIsaContributionCurrent), 0);
  const pensionGap = Math.max(n(s.pensionAnnualTaxCreditLimit) - n(s.annualPensionContribution), 0);
  const isaStartYear = n(s.isaStartYear) || year;
  const isaStartMonth = clamp(n(s.isaStartMonth) || 1, 1, 12);
  const isaCycleYears = Math.max(n(s.isaCycleYears) || 5, 1);
  const isaMaturityYear = isaStartYear + isaCycleYears;
  const isaMaturityMonth = isaStartMonth;
  const finalFuture = Array.isArray(futureSim) && futureSim.length ? futureSim[futureSim.length - 1] : null;
  const target = n(s.retirementTargetAmount);
  const projected = n(finalFuture?.total);
  const mk = (yyyy, month, day, type, title, amount, desc, tone, startMonth, startDay) => ({
    year: yyyy,
    month,
    day: taxDeadlineDate(yyyy, month, day),
    date: `${yyyy}-${String(month).padStart(2,"0")}-${String(taxDeadlineDate(yyyy, month, day)).padStart(2,"0")}`,
    startMonth: startMonth || month,
    startDay: startDay || taxDeadlineDate(yyyy, month, day),
    hasPeriod: !!(startMonth && startMonth !== month || startDay && startDay !== taxDeadlineDate(yyyy, month, day)),
    type,
    title,
    amount,
    desc,
    tone,
    completed:false,
  });
  const hasProperty = n(s.hasProperty) > 0 || (data.assets || []).some(a => a.category === "부동산");
  const hasCar = n(s.hasCar) > 0 || (data.assets || []).some(a => a.category === "자동차" || (a.name || "").includes("차"));
  const isFreelancer = s.isFreelancer || false;
  const hasHealthInsurance = s.employmentType !== "직장인" || true;

  const events = [
    // 1월: 부가가치세 확정신고 (1/1~1/31)
    mk(year, 1, 31, "신고", "부가가치세 확정신고", 0, "사업자(개인·법인) 전년도 2기분 부가가치세 신고·납부", "amber", 1, 1),
    // 1월: 자동차세 연납 (1/1~1/15)
    mk(year, 1, 15, "납부", "자동차세 연납 할인", 0, "1월 연납 신청 시 약 5~7% 할인 혜택 (고지서 또는 위택스)", "green", 1, 1),

    // 2월: 연말정산 서류 제출 (1/15~2/28)
    mk(year, 2, 28, "신고", "연말정산 서류 제출", 0, "근로소득자 연말정산 간소화 서비스 자료 제출 마감", "amber", 1, 15),

    // 3월: 법인세 신고 (3/1~3/31)
    mk(year, 3, 31, "납부", "법인세 신고·납부", 0, "12월 결산 법인 법인세 신고 마감", "info", 3, 1),

    // 4월: 부가가치세 1기 예정신고 (4/1~4/25)
    mk(year, 4, 25, "신고", "부가가치세 1기 예정신고", 0, "사업자 1~3월분 부가가치세 예정신고·납부", "amber", 4, 1),

    // 5월: 종합소득세 (5/1~5/31)
    mk(year, 5, 31, "신고", "종합소득세 확정신고", taxableTax, taxableTax > 0 ? `일반계좌 추정 과세 노출 ${fmt(taxableTax)}원 점검` : "근로 외 소득·금융소득·사업소득 여부 확인 (프리랜서·임대·금융소득 2천만원 초과 시 필수)", "amber", 5, 1),

    // 6월: 자동차세 1기 (6/16~6/30)
    mk(year, 6, 30, "납부", "자동차세 1기", 0, "자동차세 1기분 납부 (1~6월분). 위택스·자동차세 앱 또는 고지서로 납부", "info", 6, 16),

    // 7월: 재산세 1기 (7/16~7/31)
    mk(year, 7, 31, "납부", "재산세 1기", 0, "주택 1기분·건축물분·선박·항공기 등 고지서 확인 후 납부", "info", 7, 16),
    // 7월: 부가가치세 1기 확정신고 (7/1~7/25)
    mk(year, 7, 25, "신고", "부가가치세 1기 확정신고", 0, "사업자 1~6월분 부가가치세 확정신고·납부", "amber", 7, 1),

    // 8월: 건강보험료 정산 (8/1~8/31)
    mk(year, 8, 31, "납부", "건강보험료 정산", 0, "전년도 소득 기준 건강보험료 연간 정산. 직장 가입자도 소득월액 변동 시 추가 납부 발생 가능", "info", 8, 1),

    // 9월: 재산세 2기 (9/16~9/30)
    mk(year, 9, 30, "납부", "재산세 2기", 0, "주택 2기분·토지분 고지서 확인 후 납부", "info", 9, 16),

    // 10월: 부가가치세 2기 예정신고 (10/1~10/25)
    mk(year, 10, 25, "신고", "부가가치세 2기 예정신고", 0, "사업자 7~9월분 부가가치세 예정신고·납부", "amber", 10, 1),

    // 12월: 자동차세 2기 (12/16~12/31)
    mk(year, 12, 31, "납부", "자동차세 2기", 0, "자동차세 2기분 납부 (7~12월분). 위택스·자동차세 앱 또는 고지서로 납부", "info", 12, 16),
    // 12월: 연금/IRP 한도 (12/1~12/20)
    mk(year, 12, 20, "절세", "연금/IRP 한도 마감", pensionGap, pensionGap > 0 ? `세액공제 잔여 한도 ${fmt(pensionGap)}원. 연말정산 전 납입 완료 권장` : "연금 세액공제 한도 사용 완료", pensionGap > 0 ? "green" : "info", 12, 1),
    // 12월: ISA 한도 (12/1~12/31)
    mk(year, 12, 31, "절세", "ISA 연간 한도 점검", isaGap, isaGap > 0 ? `ISA 남은 납입 여력 ${fmt(isaGap)}원` : "ISA 연간 납입 한도 사용 완료", isaGap > 0 ? "green" : "info", 12, 1),
    // 12월: 연말정산 준비 (11/1~12/31)
    mk(year, 12, 31, "신고", "연말정산 준비", 0, "의료비·교육비·기부금 영수증, 주택청약 납입 내역 등 연말정산 서류 미리 준비", "accent", 11, 1),
  ];
  if (isaMaturityYear === year) {
    events.push(mk(year, isaMaturityMonth, 1, "만기", "ISA 만기", 0, "연금 이전·새 ISA 재개설·일반계좌 분리 결정", "red"));
  } else {
    events.push(mk(year, 12, 10, "예정", `ISA 만기 예정 ${isaMaturityYear}.${String(isaMaturityMonth).padStart(2,"0")}`, 0, "올해는 만기 전 준비 단계입니다. 이전 비율과 재개설 계획을 정리하세요.", "accent"));
  }
  if (target > 0 && projected > 0) {
    events.push(mk(year, 12, 15, "시뮬", "은퇴 시뮬 점검", projected - target, projected >= target ? `목표 대비 예상 초과 ${fmt(projected-target)}원` : `목표 대비 예상 부족 ${fmt(target-projected)}원`, projected >= target ? "green" : "amber"));
  }
  const months = Array.from({ length:12 }, (_,i) => ({ month:i+1, label:`${i+1}월`, events:events.filter(e => e.month === i+1).sort((a,b)=>a.day-b.day) }));
  const upcoming = events.filter(e => e.month > currentMonth || (e.month === currentMonth && e.day >= now.getDate())).sort((a,b)=>a.date.localeCompare(b.date)).slice(0,4);
  const next = upcoming[0] || [...events].sort((a,b)=>a.date.localeCompare(b.date))[0];
  const actions = [];
  if (taxableTax > 0) actions.push(`5월 종합소득세 전 일반계좌 손익과 배당 내역을 정리하세요.`);
  if (isaGap > 0) actions.push(`12월 전 ISA 잔여 한도 ${fmt(isaGap)}원을 월별 납입 계획을 직접 판단하세요.`);
  if (pensionGap > 0) actions.push(`연말정산 전 연금/IRP 잔여 한도 ${fmt(pensionGap)}원을 확인하세요.`);
  if (isaMaturityYear <= year + 1) actions.push(`ISA 만기가 가까우면 연금 이전 금액과 새 ISA 재개설 금액을 미리 정하세요.`);
  actions.push(`6월·12월 자동차세 납부 전 현금 여유분을 미리 확인하세요.`);
  actions.push(`1월 자동차세 연납 신청 시 5~7% 할인 혜택을 받을 수 있어요.`);
  return { year, months, events, upcoming, next, actions: actions.slice(0,4), isaMaturityYear, isaMaturityMonth, taxableTax, isaGap, pensionGap };
}

function buildCalendarCells(year, month, events) {
  const first = new Date(year, month - 1, 1);
  const firstDay = first.getDay();
  const start = new Date(year, month - 1, 1 - firstDay);
  const today = todayISO();
  return Array.from({ length:42 }, (_,idx) => {
    const d = new Date(start);
    d.setDate(start.getDate() + idx);
    const yyyy = d.getFullYear();
    const mm = d.getMonth() + 1;
    const dd = d.getDate();
    const iso = `${yyyy}-${String(mm).padStart(2,"0")}-${String(dd).padStart(2,"0")}`;
    return { iso, year:yyyy, month:mm, day:dd, outside:mm !== month, today:iso === today, events:(events || []).filter(e => e.date === iso) };
  });
}

const TAX_UPDATE_SOURCES = [
  { name:"국세청", url:"https://www.nts.go.kr", keywords:["종합소득세","소득세","세법","ISA","연금"] },
  { name:"홈택스", url:"https://www.hometax.go.kr", keywords:["종합소득세","신고","납부","연말정산"] },
  { name:"위택스", url:"https://www.wetax.go.kr", keywords:["재산세","지방세","납부"] },
];

async function fetchTaxUpdateSnapshot() {
  const checkedAt = new Date().toISOString();
  const results = [];
  for (const src of TAX_UPDATE_SOURCES) {
    try {
      const proxyUrl = `https://r.jina.ai/http://${src.url.replace(/^https?:\/\//, "")}`;
      const res = await fetch(proxyUrl, { method:"GET" });
      const text = await res.text();
      const hit = src.keywords.filter(k => text.includes(k));
      results.push({ source:src.name, url:src.url, ok:res.ok, hit, sample:text.slice(0,500) });
    } catch (err) {
      results.push({ source:src.name, url:src.url, ok:false, hit:[], error:String(err?.message || err) });
    }
  }
  const okCount = results.filter(r => r.ok).length;
  const hitTexts = results.flatMap(r => r.hit.map(k => `${r.source}:${k}`));
  return {
    checkedAt,
    status: okCount > 0 ? "checked" : "failed",
    source: results.filter(r=>r.ok).map(r=>r.source).join(", ") || "공식 사이트 직접 확인 필요",
    summary: okCount > 0
      ? `공식 사이트 ${okCount}곳을 조회했습니다. 감지 키워드: ${hitTexts.length ? hitTexts.join(" · ") : "주요 키워드 변화 없음"}`
      : "브라우저 보안/CORS 또는 네트워크 문제로 자동 조회에 실패했습니다. 공식 사이트 버튼으로 직접 확인하세요.",
    results,
  };
}

function formatTaxUpdateDateTime(iso) {
  if (!iso) return "아직 확인 전";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "확인일 정보 없음";
  return d.toLocaleString("ko-KR", {
    year:"numeric",
    month:"2-digit",
    day:"2-digit",
    hour:"2-digit",
    minute:"2-digit",
  });
}

function summarizeTaxUpdateStatus(settings, localMsg) {
  const status = settings?.taxUpdateStatus || "not_checked";
  const raw = localMsg || settings?.taxUpdateSummary || "최신 세법 업데이트를 아직 확인하지 않았습니다.";
  const clean = String(raw).replace(/\s+/g," ").trim();
  let title = "업데이트 대기";
  let tone = "info";
  let icon = "🕘";
  if (status === "checked") { title = "최신 정보 확인 완료"; tone = "green"; icon = "✅"; }
  if (status === "failed") { title = "자동 확인 실패"; tone = "amber"; icon = "⚠️"; }
  if (clean.includes("확인하는 중")) { title = "업데이트 확인 중"; tone = "accent"; icon = "🔎"; }
  const brief = clean.length > 92 ? `${clean.slice(0,92)}…` : clean;
  return { title, tone, icon, brief };
}

function buildTaxActionRecommendations(calendar, settings, monthEvents = []) {
  const now = new Date();
  const currentMonth = now.getMonth() + 1;
  const actions = [];
  const isaGap = n(calendar?.isaGap || 0);
  const pensionGap = n(calendar?.pensionGap || 0);
  const taxableTax = n(calendar?.taxableTax || 0);
  const monthlyIsaNeed = isaGap > 0 ? Math.ceil(isaGap / Math.max(1, 12 - currentMonth + 1)) : 0;
  const monthlyPensionNeed = pensionGap > 0 ? Math.ceil(pensionGap / Math.max(1, 12 - currentMonth + 1)) : 0;
  const add = (type, title, text, timing, tone = "info", amount = 0) => actions.push({ type, title, text, timing, tone, amount });

  if (monthEvents.some(e => e.title.includes("종합소득세"))) {
    add("신고", "종합소득세 신고 준비", `일반계좌 배당·매매손익, 기타소득, 필요경비 자료를 한 번에 모아두세요.${taxableTax > 0 ? ` 현재 과세 노출 추정액은 ${fmt(taxableTax)}원입니다.` : ""}`, "5월 신고 전", taxableTax > 0 ? "amber" : "accent", taxableTax);
  }
  if (monthEvents.some(e => e.title.includes("재산세"))) {
    add("납부", "재산세 납부 자금 분리", "납부월에는 카드 결제·투자금과 섞이지 않게 세금 전용 현금으로 분리해두는 것이 안전합니다.", "해당 월 초", "amber", 0);
  }
  if (isaGap > 0) {
    add("납입", "ISA 잔여 한도 자동 배분", `올해 ISA 잔여 한도 ${fmt(isaGap)}원을 연말까지 맞추려면 월 약 ${fmt(monthlyIsaNeed)}원씩 납입하면 됩니다.`, "매월 급여일 직후", "green", monthlyIsaNeed);
  } else {
    add("유지", "ISA 한도 점검 완료", "올해 ISA 납입 계획은 충분한 편입니다. 새 납입보다 리밸런싱과 현금흐름 안정성을 우선 확인하세요.", "월 1회", "green", 0);
  }
  if (pensionGap > 0) {
    add("절세", "연금/IRP 세액공제 타이밍", `연금·IRP 잔여 세액공제 한도 ${fmt(pensionGap)}원이 남아 있습니다. 연말에 몰아서 넣기보다 월 약 ${fmt(monthlyPensionNeed)}원씩 나누면 현금흐름 부담이 줄어듭니다.`, "매월 또는 11~12월 집중", "accent", monthlyPensionNeed);
  }
  if (calendar?.isaMaturityYear && calendar.isaMaturityYear <= calendar.year + 1) {
    add("만기", "ISA 만기 실행 순서 확정", "ISA 만기 전에는 ① 연금 이전 금액 ② 새 ISA 재개설 금액 ③ 일반계좌 이동 금액을 먼저 정해야 절세 효과가 흔들리지 않습니다.", "만기 3~6개월 전", "red", 0);
  }
  if (monthEvents.length === 0) {
    add("점검", "이번 달 세금 루틴", "큰 신고·납부 일정이 없는 달입니다. 납입한도, 증빙자료, 배당·이자 내역만 가볍게 점검하세요.", "월말 10분", "info", 0);
  }
  return actions.slice(0, 6);
}

function extractTaxPolicySignals(settings) {
  const summary = String(settings?.taxUpdateSummary || "").replace(/\s+/g," ").trim();
  const signals = [];
  const push = (topic, text, tone="info") => signals.push({ topic, text, tone });
  if (!summary) {
    push("업데이트", "아직 최신 정보 확인 전입니다. 접속 시 자동 확인 또는 수동 확인 버튼을 눌러 상태를 갱신하세요.", "amber");
    return signals;
  }
  const has = (words) => words.some(w => summary.includes(w));
  if (has(["ISA", "개인종합자산관리계좌"])) push("ISA", "ISA 관련 안내 신호가 감지되었습니다. 한도·만기·연금이전 전략에 영향이 있는지 확인하세요.", "green");
  if (has(["종합소득세", "소득세", "신고"])) push("종합소득세", "종합소득세·신고 관련 안내 신호가 감지되었습니다. 5월 신고 전 금융소득·기타소득 자료를 정리하세요.", "amber");
  if (has(["연금", "IRP", "연말정산", "세액공제"])) push("연금/IRP", "연금·IRP·세액공제 관련 안내 신호가 감지되었습니다. 잔여 공제한도와 납입 타이밍을 점검하세요.", "accent");
  if (has(["재산세", "지방세", "위택스"])) push("재산세", "지방세·재산세 관련 안내 신호가 감지되었습니다. 7월·9월 납부 현금흐름을 별도로 확보하세요.", "info");
  if (!signals.length && settings?.taxUpdateStatus === "checked") {
    push("변경 신호", "공식 사이트 연결은 확인되었고, 앱 기준 세금 일정에 즉시 반영할 큰 변경 신호는 없습니다.", "green");
  }
  if (settings?.taxUpdateStatus === "failed") {
    push("확인 실패", "자동 조회가 실패했습니다. 신고·납부 전에는 국세청·홈택스·위택스에서 직접 확인이 필요합니다.", "red");
  }
  return signals.slice(0, 4);
}

function buildTaxCfoCoach({ calendar, opt, settings, taxAnalysis, futureSim }) {
  const now = new Date();
  const currentMonth = now.getMonth() + 1;
  const monthsLeft = Math.max(1, 12 - currentMonth + 1);
  const isaGap = n(calendar?.isaGap || 0);
  const pensionGap = n(calendar?.pensionGap || 0);
  const taxableTax = n(opt?.taxableTaxNow || calendar?.taxableTax || 0);
  const totalBenefit = n(opt?.totalImmediateBenefit || 0);
  const nextEvent = calendar?.next;
  const policySignals = extractTaxPolicySignals(settings);
  const monthlyIsa = isaGap > 0 ? Math.ceil(isaGap / monthsLeft) : 0;
  const monthlyPension = pensionGap > 0 ? Math.ceil(pensionGap / monthsLeft) : 0;
  let score = 82;
  if (isaGap > 0) score -= 7;
  if (pensionGap > 0) score -= 9;
  if (taxableTax > 0) score -= 8;
  if (settings?.taxUpdateStatus === "failed") score -= 8;
  if (settings?.taxUpdateStatus === "checked") score += 4;
  score = clamp(score, 35, 98);
  const grade = score >= 88 ? "매우 양호" : score >= 75 ? "양호" : score >= 60 ? "주의" : "점검 필요";
  const tone = score >= 88 ? "green" : score >= 75 ? "accent" : score >= 60 ? "amber" : "red";
  const headline = score >= 88
    ? "세금 루틴은 안정적입니다. 이제 납입 타이밍만 정교하게 관리하면 됩니다."
    : score >= 75
      ? "큰 위험은 낮지만, ISA·연금 잔여 한도와 신고월 현금흐름을 함께 관리해야 합니다."
      : "절세 여력과 신고 리스크가 남아 있습니다. 이번 달부터 자동 납입·자료 정리 루틴을 잡는 것이 좋습니다.";
  const impact = [
    { label:"예상 절세 여력", value:totalBenefit, text: totalBenefit > 0 ? `현재 입력값 기준 즉시 확인 가능한 절세 여력은 약 ${fmt(totalBenefit)}원입니다.` : "현재 입력값 기준 즉시 큰 절세 여력은 제한적입니다.", tone: totalBenefit > 0 ? "green" : "info" },
    { label:"ISA 잔여 한도", value:isaGap, text: isaGap > 0 ? `연말까지 월 약 ${fmt(monthlyIsa)}원씩 납입하면 잔여 한도를 맞출 수 있습니다.` : "올해 ISA 납입 한도는 사용 완료 또는 추가 납입 여력이 낮습니다.", tone: isaGap > 0 ? "green" : "info" },
    { label:"연금/IRP 잔여 한도", value:pensionGap, text: pensionGap > 0 ? `세액공제 한도까지 월 약 ${fmt(monthlyPension)}원씩 나누어 납입하는 전략이 안정적입니다.` : "연금/IRP 세액공제 한도 사용이 충분한 편입니다.", tone: pensionGap > 0 ? "accent" : "green" },
    { label:"과세 노출", value:taxableTax, text: taxableTax > 0 ? `일반계좌 평가이익 기준 추정 과세 노출은 약 ${fmt(taxableTax)}원입니다.` : "일반계좌 기준 큰 과세 노출은 아직 제한적입니다.", tone: taxableTax > 0 ? "amber" : "green" },
  ];
  const actionPlan = [];
  if (nextEvent) actionPlan.push({ step:"1", title:"가장 가까운 세금 일정 먼저 처리", text:`${nextEvent.date} · ${nextEvent.title}을 기준으로 필요한 증빙과 현금을 미리 준비하세요.`, tone:"amber" });
  if (pensionGap > 0) actionPlan.push({ step:"2", title:"연금/IRP 세액공제 납입 루틴", text:`잔여 한도 ${fmt(pensionGap)}원을 ${monthsLeft}개월로 나누면 월 약 ${fmt(monthlyPension)}원입니다. 11~12월 몰입보다 현금흐름이 안정적입니다.`, tone:"accent" });
  if (isaGap > 0) actionPlan.push({ step:"3", title:"ISA 잔여 한도 배분", text:`ISA 납입 잔여 한도 ${fmt(isaGap)}원, 월 참고값 ${fmt(monthlyIsa)}원입니다.`, tone:"green" });
  if (taxableTax > 0) actionPlan.push({ step:"4", title:"일반계좌 과세 노출 관리", text:"배당·매매손익 자료를 월별로 저장하고, 신규 투자금은 ISA·연금계좌와 비교 후 투입하세요.", tone:"amber" });
  if (!actionPlan.length) actionPlan.push({ step:"1", title:"유지 관리", text:"이번 달은 큰 세금 리스크가 낮습니다. 월말에 납입한도와 증빙자료만 10분 점검하세요.", tone:"green" });
  const cashTiming = [
    { title:"급여일 직후", text: isaGap > 0 ? `ISA ${fmt(monthlyIsa)}원 우선 배정` : "ISA 추가 납입보다 리밸런싱 점검", tone:"green" },
    { title:"월말", text: pensionGap > 0 ? `연금/IRP ${fmt(monthlyPension)}원 납입 가능 여부 확인` : "연금/IRP 한도 완료 상태 확인", tone:"accent" },
    { title:"신고·납부월", text: "카드값·투자금과 세금 납부 현금을 분리", tone:"amber" },
  ];
  return { score, grade, tone, headline, impact, policySignals, actionPlan:actionPlan.slice(0,4), cashTiming, monthlyIsa, monthlyPension, monthsLeft };
}

function TaxCfoCoach({ coach, settings }) {
  const badge = (t) => t === "red" ? "badge-red" : t === "amber" ? "badge-amber" : t === "green" ? "badge-green" : t === "accent" ? "badge-accent" : "badge-muted";
  const cls = (t) => t === "red" ? "danger" : t === "amber" ? "warn" : t === "green" ? "green" : "info";
  return (
    <div className="card tax-cfo-coach">
      <div className="cfo-hero" style={{marginBottom:14}}>
        <div>
          <span className={`badge ${badge(coach.tone)}`}>세금 재무 현황 요약 · 재무현황 요약</span>
          <h2>세금 관리 점수 {coach.score}점</h2>
          <p>{coach.headline}</p>
          <div className="ai-chip-row">
            <span className="ai-chip">등급: {coach.grade}</span>
            <span className="ai-chip">남은 납입 관리 기간: {coach.monthsLeft}개월</span>
            <span className="ai-chip">마지막 확인: {formatTaxUpdateDateTime(settings?.taxUpdateLastChecked)}</span>
          </div>
        </div>
        <div className="cfo-score">{coach.score}<span>/100</span></div>
      </div>

      <div className="g4" style={{marginBottom:14}}>
        {coach.impact.map((x) => (
          <div className={`compact-insight ${cls(x.tone)}`} key={x.label}>
            <span>{x.tone === "green" ? "✅" : x.tone === "amber" ? "⚠️" : x.tone === "accent" ? "💡" : "🧾"}</span>
            <div><strong>{x.label}</strong><p>{x.text}</p></div>
          </div>
        ))}
      </div>

      <div className="g2">
        <div className="card-sm">
          <div className="card-title"><h3>변경 신호 요약</h3><span className="badge badge-muted">자동 참고</span></div>
          <div className="stack">
            {coach.policySignals.map((s, idx) => (
              <div className={`compact-insight ${cls(s.tone)}`} key={`${s.topic}-${idx}`}>
                <span>{s.tone === "red" ? "❗" : s.tone === "amber" ? "⚠️" : s.tone === "green" ? "✅" : "🔎"}</span>
                <div><strong>{s.topic}</strong><p>{s.text}</p></div>
              </div>
            ))}
          </div>
          <div className="alert alert-warn" style={{marginTop:12}}>자동 요약은 공식 사이트 연결과 키워드 신호를 바탕으로 만든 참고용입니다. 실제 신고·납부 전에는 원문 공지 확인이 필요합니다.</div>
        </div>
        <div className="card-sm">
          <div className="card-title"><h3>이번 달 실행 순서</h3><span className="badge badge-accent">자동 코칭</span></div>
          <div className="stack">
            {coach.actionPlan.map((a) => (
              <div className={`cfo-step ${cls(a.tone)}`} key={a.step}>
                <div className="cfo-step-no">{a.step}</div>
                <div><strong>{a.title}</strong><p>{a.text}</p></div>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="card-sm" style={{marginTop:14}}>
        <div className="card-title"><h3>납입·절세 타이밍</h3><span className="badge badge-green">현금흐름 연결</span></div>
        <div className="g3">
          {coach.cashTiming.map((x) => (
            <div className={`compact-insight ${cls(x.tone)}`} key={x.title}>
              <span>{x.tone === "green" ? "🌱" : x.tone === "amber" ? "🧾" : "💰"}</span>
              <div><strong>{x.title}</strong><p>{x.text}</p></div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function TaxActionCoach({ actions, settings, onUpdateSettings }) {
  const status = settings?.autoTaxUpdateEnabled !== false;
  const cls = (t) => t === "red" ? "danger" : t === "amber" ? "warn" : t === "green" ? "green" : "info";
  const badge = (t) => t === "red" ? "badge-red" : t === "amber" ? "badge-amber" : t === "green" ? "badge-green" : "badge-accent";
  return (
    <div className="tax-action-coach card">
      <div className="card-title">
        <div>
          <h3>세금 알림 · 자동 행동 추천</h3>
          <p className="small muted" style={{marginTop:4}}>신고 일정, ISA·연금 납입 한도, 만기 일정을 연결해 이번 달 행동을 추천합니다.</p>
        </div>
        <button className={`btn btn-sm ${status ? "btn-success" : "btn-ghost"}`} onClick={() => onUpdateSettings?.({ autoTaxUpdateEnabled: !status })}>
          {status ? "접속 시 자동 확인 ON" : "접속 시 자동 확인 OFF"}
        </button>
      </div>
      <div className="tax-action-grid">
        {(actions || []).map((a, idx) => (
          <div className={`tax-action-item ${cls(a.tone)}`} key={`${a.title}-${idx}`}>
            <div className="tax-action-top">
              <span className={`badge ${badge(a.tone)}`}>{a.type}</span>
              <span className="small muted">{a.timing}</span>
            </div>
            <strong>{a.title}</strong>
            <p>{a.text}</p>
            {n(a.amount) > 0 && <div className="tax-action-amount">권장 기준 금액: {fmt(a.amount)}원</div>}
          </div>
        ))}
      </div>
      <div className="alert alert-info" style={{marginTop:14}}>자동 업데이트는 접속할 때마다 공식 사이트 조회를 시도하고, 실패하면 마지막 확인일과 직접 확인 버튼을 남깁니다. 세법·납부기한은 실제 신고 전 공식 사이트에서 최종 확인하세요.</div>
    </div>
  );
}

function TaxCalendarTimeline({ calendar, settings, onUpdateSettings }) {
  const initial = `${calendar.year}-${String(new Date().getMonth()+1).padStart(2,"0")}`;
  const [monthValue, setMonthValue] = useState(initial);
  const [loading, setLoading] = useState(false);
  const [localMsg, setLocalMsg] = useState("");
  const [y,m] = monthValue.split("-").map(Number);
  const cells = useMemo(() => buildCalendarCells(y || calendar.year, m || 1, calendar.events), [y, m, calendar]);
  const monthEvents = useMemo(() => (calendar.events || []).filter(e => e.year === y && e.month === m).sort((a,b)=>a.day-b.day), [calendar, y, m]);
  const toneClass = (t) => t === "red" ? "badge-red" : t === "amber" ? "badge-amber" : t === "green" ? "badge-green" : t === "accent" ? "badge-accent" : "badge-muted";
  const moveMonth = (delta) => {
    const base = new Date(y || calendar.year, (m || 1) - 1 + delta, 1);
    setMonthValue(`${base.getFullYear()}-${String(base.getMonth()+1).padStart(2,"0")}`);
  };
  const runUpdate = async () => {
    setLoading(true);
    setLocalMsg("최신 세법·신고 일정 정보를 확인하는 중입니다.");
    try {
      const snapshot = await fetchTaxUpdateSnapshot();
      onUpdateSettings?.({
        taxUpdateLastChecked:snapshot.checkedAt,
        taxUpdateStatus:snapshot.status,
        taxUpdateSummary:snapshot.summary,
        taxUpdateSource:snapshot.source,
      });
      setLocalMsg(snapshot.summary);
    } catch (err) {
      const msg = `자동 확인 실패: ${String(err?.message || err)}. 공식 사이트에서 직접 확인해 주세요.`;
      onUpdateSettings?.({ taxUpdateLastChecked:new Date().toISOString(), taxUpdateStatus:"failed", taxUpdateSummary:msg, taxUpdateSource:"공식 사이트 직접 확인 필요" });
      setLocalMsg(msg);
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => {
    if (settings?.autoTaxUpdateEnabled === false) return;
    runUpdate();
    // 접속 시마다 최신 세법·일정 확인을 시도합니다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <>
    <div className="tax-calendar-month-card">
      <div className="tax-cal-header">
        <div className="tax-cal-title">
          <span className="badge badge-accent">월간 보기</span>
          <div>
            <h3>세금 캘린더 · 월 단위 타임라인</h3>
            <p className="small muted" style={{marginTop:4}}>taxAnalysis와 futureSim 데이터를 월별 신고·납부·절세 일정으로 전환합니다.</p>
          </div>
        </div>
        <div className="tax-cal-nav">
          <button className="tax-cal-nav-btn" onClick={()=>moveMonth(-1)} title="이전 달">‹</button>
          <input className="tax-cal-input" type="month" aria-label="달력 월 선택" value={monthValue} onChange={e=>setMonthValue(e.target.value)} />
          <button className="tax-cal-nav-btn" onClick={()=>moveMonth(1)} title="다음 달">›</button>
          <button className="btn btn-ghost btn-sm" onClick={()=>setMonthValue(initial)}>이번 달</button>
          <button className="btn btn-primary btn-sm" onClick={runUpdate} disabled={loading}>{loading ? "확인 중..." : "최신 세법 업데이트 확인"}</button>
        </div>
      </div>
      <div className="g3" style={{marginBottom:14}}>
        <div className="compact-insight amber"><span>🧾</span><div><strong>다음 세금 일정</strong><p>{calendar.next ? `${calendar.next.date} · ${calendar.next.title}` : "등록된 일정 없음"}</p></div></div>
        <div className="compact-insight green"><span>🌱</span><div><strong>절세 잔여 여력</strong><p>ISA {fmt(calendar.isaGap)}원 · 연금 {fmt(calendar.pensionGap)}원</p></div></div>
        <div className="compact-insight info"><span>🏁</span><div><strong>접속 시 자동 업데이트</strong><p>{settings?.taxUpdateLastChecked ? `${formatTaxUpdateDateTime(settings.taxUpdateLastChecked)} · ${settings?.taxUpdateStatus === "checked" ? "확인 완료" : settings?.taxUpdateStatus === "failed" ? "확인 실패" : "대기"}` : "접속하면 자동 확인"}</p></div></div>
      </div>
      {/* 주 단위 간트 바 오버레이 (캘린더 그리드 위에 절대 위치) */}
      <div className="tax-cal-gantt-container">
        <div className="tax-cal-grid tax-cal-grid-ref" id="tax-cal-grid-ref">
          {["일","월","화","수","목","금","토"].map(w => <div className="tax-cal-weekday" key={w}>{w}</div>)}
          {cells.map((c, cellIdx) => (
            <div key={c.iso} className={`tax-cal-day ${c.outside ? "outside" : ""} ${c.today ? "today" : ""}`} data-cell={cellIdx}>
              <div className="tax-cal-date">
                <span>{c.day}</span>
                {c.events.length > 0 && <span className="badge badge-muted">{c.events.length}</span>}
              </div>
              <div className="tax-cal-events" style={{marginTop: (() => {
                // 이 셀에 간트 바가 있으면 상단 여백 확보
                const cd = new Date(c.year, c.month - 1, c.day);
                const cnt = (calendar.events || []).filter(ev => {
                  if (!ev.hasPeriod) return false;
                  return cd >= new Date(ev.year, ev.startMonth-1, ev.startDay) && cd <= new Date(ev.year, ev.month-1, ev.day);
                }).length;
                return cnt > 0 ? cnt * 22 + 4 : 0;
              })()}}>
                {c.events.map((e, idx) => (
                  <div className="tax-cal-event" key={`${e.title}-${idx}`}>
                    <span className={`badge ${toneClass(e.tone)}`}>{e.type}</span>
                    <strong>{e.title}</strong>
                    <p>{e.desc}</p>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>

        {/* 간트 바: 주 단위로 하나씩, 절대 위치로 셀 위에 오버레이 */}
        {(() => {
          const TONE_BG     = { amber:"rgba(240,180,41,.2)", green:"rgba(52,213,138,.18)", info:"rgba(108,125,255,.15)", accent:"rgba(108,125,255,.2)", red:"rgba(255,92,114,.17)" };
          const TONE_BORDER = { amber:"#f0b429", green:"#34d58a", info:"#7c8fff", accent:"#6c7dff", red:"#ff5c72" };
          const TONE_TEXT   = { amber:"var(--amber)", green:"var(--green)", info:"var(--accent)", accent:"var(--accent)", red:"var(--red)" };   // 테마별 대비 확보

          const firstDow = new Date(y, m - 1, 1).getDay();
          const daysInMonth = new Date(y, m, 0).getDate();

          const ganttEvents = (calendar.events || []).filter(ev => {
            if (!ev.hasPeriod) return false;
            const s = new Date(ev.year, ev.startMonth - 1, ev.startDay);
            const e2 = new Date(ev.year, ev.month - 1, ev.day);
            return s <= new Date(y, m - 1, daysInMonth) && e2 >= new Date(y, m - 1, 1);
          });

          // 각 이벤트를 주(row) 단위로 분할
          const bars = [];
          ganttEvents.forEach((ev, ei) => {
            const clampStart = ev.startMonth < m ? 1 : ev.startMonth > m ? null : ev.startDay;
            const clampEnd   = ev.month > m ? daysInMonth : ev.month < m ? null : ev.day;
            if (clampStart === null || clampEnd === null) return;

            const startCell = firstDow + clampStart - 1; // 0-based
            const endCell   = firstDow + clampEnd - 1;

            let cur = startCell;
            while (cur <= endCell) {
              const rowStart = cur;
              const rowEnd   = Math.min(Math.floor(cur / 7) * 7 + 6, endCell);
              const col      = rowStart % 7;
              const row      = Math.floor(rowStart / 7);
              const span     = rowEnd - rowStart + 1;
              const isAbsStart = cur === startCell;
              const isAbsEnd   = rowEnd === endCell;
              bars.push({ ev, ei, col, row, span, isAbsStart, isAbsEnd });
              cur = rowEnd + 1;
            }
          });

          // 같은 row에 여러 이벤트가 있을 때 세로 슬롯 배정
          const rowSlots = {};
          bars.forEach(bar => {
            const key = bar.row;
            if (!rowSlots[key]) rowSlots[key] = [];
            // 이 row에서 겹치는 기존 슬롯 찾기
            let slot = 0;
            while (rowSlots[key].some(b => b.slot === slot && !(b.col + b.span <= bar.col || bar.col + bar.span <= b.col))) slot++;
            bar.slot = slot;
            rowSlots[key].push(bar);
          });

          const WEEKDAY_H = 32;  // 요일 행 높이 (px)
          const CELL_H    = 120; // 날짜 셀 높이 (px)
          const BAR_H     = 20;
          const BAR_GAP   = 2;
          const BAR_TOP_OFFSET = 28; // 날짜 숫자 아래

          return bars.map((bar, bi) => {
            const left   = `${(bar.col / 7) * 100}%`;
            const width  = `${(bar.span / 7) * 100}%`;
            const top    = WEEKDAY_H + bar.row * CELL_H + BAR_TOP_OFFSET + bar.slot * (BAR_H + BAR_GAP);
            const bg     = TONE_BG[bar.ev.tone]     || TONE_BG.info;
            const bc     = TONE_BORDER[bar.ev.tone] || TONE_BORDER.info;
            const tc     = TONE_TEXT[bar.ev.tone]   || TONE_TEXT.info;
            const radius = bar.isAbsStart && bar.isAbsEnd ? 6
                         : bar.isAbsStart ? "6px 0 0 6px"
                         : bar.isAbsEnd   ? "0 6px 6px 0"
                         : 0;
            return (
              <div
                key={`gbar-${bar.ei}-${bi}`}
                className="tax-gantt-abs-bar"
                style={{
                  left, width, top,
                  height: BAR_H,
                  background: bg,
                  border: `1.5px solid ${bc}`,
                  borderLeft:  bar.isAbsStart ? `1.5px solid ${bc}` : "none",
                  borderRight: bar.isAbsEnd   ? `1.5px solid ${bc}` : "none",
                  borderRadius: radius,
                  color: tc,
                }}
                title={`${bar.ev.title}\n${bar.ev.startMonth}/${bar.ev.startDay} ~ ${bar.ev.month}/${bar.ev.day}\n${bar.ev.desc}`}
              >
                <span className="tax-gantt-abs-label">{bar.ev.title}</span>
              </div>
            );
          });
        })()}
      </div>
      <div className="tax-update-box tax-update-status-box">
        <div className={`tax-update-status-card ${summarizeTaxUpdateStatus(settings, localMsg).tone}`}>
          <div className="tax-update-status-icon">{summarizeTaxUpdateStatus(settings, localMsg).icon}</div>
          <div>
            <div className="tax-update-status-top">
              <strong>{summarizeTaxUpdateStatus(settings, localMsg).title}</strong>
              <span className="badge badge-muted">{settings?.taxUpdateStatus === "checked" ? "자동 확인" : settings?.taxUpdateStatus === "failed" ? "직접 확인 필요" : "대기"}</span>
            </div>
            <div className="tax-update-date">{formatTaxUpdateDateTime(settings?.taxUpdateLastChecked)}</div>
            <p className="tax-update-brief">{summarizeTaxUpdateStatus(settings, localMsg).brief}</p>
            <div className="ai-chip-row" style={{marginTop:8}}>
              <span className="ai-chip">소스: {settings?.taxUpdateSource || "국세청 · 홈택스 · 위택스"}</span>
              <span className="ai-chip">이번 달 일정 {monthEvents.length}건</span>
              {calendar.actions.slice(0,2).map(a => <span className="ai-chip" key={a}>{a}</span>)}
            </div>
          </div>
        </div>
        <div className="row" style={{flexShrink:0}}>
          <button className="btn btn-ghost btn-sm" onClick={()=>window.open("https://www.nts.go.kr", "_blank")}>국세청</button>
          <button className="btn btn-ghost btn-sm" onClick={()=>window.open("https://www.hometax.go.kr", "_blank")}>홈택스</button>
          <button className="btn btn-ghost btn-sm" onClick={()=>window.open("https://www.wetax.go.kr", "_blank")}>위택스</button>
        </div>
      </div>
    </div>
    </>
  );
}

function TaxTab({ data, update, taxAnalysis, futureSim }) {
  const showToast = useToast();
  const s = data.settings || {};
  const set = (k, v) => update(d => ({ ...d, settings:{ ...d.settings, [k]:v } }));
  const opt = useMemo(() => calcTaxOptimization(data, taxAnalysis), [data, taxAnalysis]);
  const priorityBadge = (p) => p === "높음" ? "badge-red" : p === "중간" ? "badge-amber" : p === "완료" ? "badge-green" : "badge-muted";

  // 자연어 요약
  const taxNLP = useMemo(() => buildTaxNLP(opt, taxAnalysis), [opt, taxAnalysis]);
  const taxCoach = useMemo(() => buildIntegratedCoach({ area:"세금·절세", data, taxAnalysis, futureSim }), [data, taxAnalysis, futureSim]);
  const taxCalendar = useMemo(() => buildTaxCalendar(data, taxAnalysis, futureSim), [data, taxAnalysis, futureSim]);

  return (
    <div className="stack">
      <DisclaimerBanner context="tax"/>
      {/* ── 자연어 요약 카드 ── */}
      <NaturalInsightCard icon={taxNLP.icon} title={taxNLP.title} message={taxNLP.message} tone={taxNLP.tone} actions={taxNLP.actions}/>
      <AICoachPanel coach={taxCoach}/>
      <TaxCalendarTimeline calendar={taxCalendar} settings={s} onUpdateSettings={(patch)=>update(d=>({ ...d, settings:{ ...d.settings, ...patch } }))}/>
      <TaxCfoCoach coach={buildTaxCfoCoach({ calendar:taxCalendar, opt, settings:s, taxAnalysis, futureSim })} settings={s}/>
      <TaxActionCoach actions={buildTaxActionRecommendations(taxCalendar, s, taxCalendar.events.filter(e => e.month === new Date().getMonth()+1))} settings={s} onUpdateSettings={(patch)=>update(d=>({ ...d, settings:{ ...d.settings, ...patch } }))}/>
      <div className="kpi-grid">
        <KpiCard label="추가 세액공제 가능액" value={opt.pensionExtraCredit} unit="원" accent/>
        <KpiCard label="ISA 예상 절세효과" value={opt.expectedIsaSaving} unit="원"/>
        <KpiCard label="일반계좌 과세 노출" value={opt.taxableTaxNow} unit="원" tone={opt.taxableTaxNow>0?"red":undefined}/>
        <KpiCard label="총 최적화 기대효과" value={opt.totalImmediateBenefit} unit="원" tone="green"/>
      </div>

      <div className="card">
        <div className="card-title">
          <h3>3단계 세금 최적화 입력값</h3>
          <span className="badge badge-accent">수동 수정 가능</span>
        </div>
        <div className="form-grid">
          <Field label="올해 ISA 납입액"><input value={s.annualIsaContributionCurrent||""} onChange={e=>set("annualIsaContributionCurrent", n(e.target.value))} placeholder="예: 12000000"/></Field>
          <Field label="연금/IRP 올해 납입액"><input value={s.annualPensionContribution||""} onChange={e=>set("annualPensionContribution", n(e.target.value))} placeholder="예: 6000000"/></Field>
          <Field label="세금 최적화 가능 현금"><input value={s.annualTaxOptimizingCash||""} onChange={e=>set("annualTaxOptimizingCash", n(e.target.value))} placeholder="예: 5000000"/></Field>
          <Field label="과세계좌 기대수익률"><input type="number" step="0.001" value={s.expectedTaxableProfitRate??0.08} onChange={e=>set("expectedTaxableProfitRate", Number(e.target.value))}/></Field>
        </div>
        <div className="hr"/>
        <div className="form-grid">
          <Field label="ISA 연간 한도"><input value={s.isaAnnualLimit} onChange={e=>set("isaAnnualLimit", n(e.target.value))}/></Field>
          <Field label="ISA 비과세 한도"><input value={s.isaTaxFreeLimit} onChange={e=>set("isaTaxFreeLimit", n(e.target.value))}/></Field>
          <Field label="ISA 초과분 세율"><input type="number" step="0.001" value={s.isaTaxRate} onChange={e=>set("isaTaxRate", Number(e.target.value))}/></Field>
          <Field label="일반 배당세율"><input type="number" step="0.001" value={s.taxableDividendTaxRate} onChange={e=>set("taxableDividendTaxRate", Number(e.target.value))}/></Field>
          <Field label="연금 공제한도"><input value={s.pensionAnnualTaxCreditLimit} onChange={e=>set("pensionAnnualTaxCreditLimit", n(e.target.value))}/></Field>
          <Field label="연금 세액공제율"><input type="number" step="0.001" value={s.pensionTaxCreditRate} onChange={e=>set("pensionTaxCreditRate", Number(e.target.value))}/></Field>
        </div>
        <p className="small muted" style={{marginTop:12}}>입력값은 앱 내부 시뮬레이션용입니다. 실제 세액공제 한도와 과세 방식은 소득구간·상품·계좌 유형에 따라 달라질 수 있습니다.</p>
      </div>

      <div className="g2">
        <div className="card">
          <div className="card-title"><h3>절세 우선순위</h3><span className="badge badge-muted">추천 순서</span></div>
          <div className="stack">
            {opt.recommendations.map((r,i)=>(
              <div key={r.title} className="insight-card">
                <div className="insight-icon" style={{background:i===0?"var(--green-bg)":i===1?"var(--accent-bg)":"var(--amber-bg)"}}>{i+1}</div>
                <div className="insight-body" style={{flex:1}}>
                  <div className="row-between">
                    <h4>{r.title}</h4>
                    <span className={`badge ${priorityBadge(r.priority)}`}>{r.priority}</span>
                  </div>
                  <p>{r.reason}</p>
                  <div className="row" style={{marginTop:8,flexWrap:"wrap"}}>
                    <span className="badge badge-muted">추천금액 {fmt(r.amount)}원</span>
                    <span className="badge badge-green">기대효과 {fmt(r.benefit)}원</span>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="card">
          <div className="card-title"><h3>한도 사용 현황</h3><span className="badge badge-muted">올해 기준</span></div>
          <div className="budget-item">
            <div className="budget-header"><span className="budget-name">ISA 납입 한도</span><span className="budget-nums">{fmt(opt.isaCurrent)} / {fmt(opt.isaLimit)}원</span></div>
            <div className="progress"><div className="progress-fill pf-accent" style={{width:`${clamp(opt.isaLimit>0?opt.isaCurrent/opt.isaLimit*100:0,0,100)}%`}}/></div>
          </div>
          <div className="budget-item">
            <div className="budget-header"><span className="budget-name">연금 세액공제 한도</span><span className="budget-nums">{fmt(opt.pensionCurrent)} / {fmt(opt.pensionLimit)}원</span></div>
            <div className="progress"><div className="progress-fill pf-green" style={{width:`${clamp(opt.pensionLimit>0?opt.pensionCurrent/opt.pensionLimit*100:0,0,100)}%`}}/></div>
          </div>
          <div className="hr"/>
          <div className="stat-row"><span className="stat-label">ISA 남은 한도</span><span className="stat-value">{fmt(opt.isaGap)}원</span></div>
          <div className="stat-row"><span className="stat-label">연금 남은 공제한도</span><span className="stat-value">{fmt(opt.pensionGap)}원</span></div>
          <div className="stat-row"><span className="stat-label">ISA 현재 누적 절세효과</span><span className="stat-value text-green">{fmt(opt.isaSavedCurrent)}원</span></div>
          {opt.warnings.length>0 && <div className="alert alert-warn" style={{marginTop:14}}>{opt.warnings[0]}</div>}
        </div>
      </div>

      <div className="card">
        <h3>계좌별 세금 분석</h3>
        <div className="table-wrap">
          <table>
            <thead><tr><th>계좌</th><th>세금 구조</th><th className="td-right">평가금액</th><th className="td-right">원금</th><th className="td-right">손익</th><th className="td-right">추정 세금</th><th>비고</th></tr></thead>
            <tbody>
              {taxAnalysis.map(g=>(
                <tr key={g.name}>
                  <td className="td-name">{g.name}</td>
                  <td>{g.taxLabel}</td>
                  <td className="td-right td-mono">{fmt(g.value)}</td>
                  <td className="td-right td-mono">{fmt(g.principal)}</td>
                  <td className={`td-right td-mono ${g.profit>=0?"text-green":"text-red"}`}>{fmt(g.profit)}</td>
                  <td className="td-right td-mono text-red">{fmt(g.estimatedTax)}</td>
                  <td style={{color:"var(--text3)"}}>{g.note}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="alert alert-info">이 화면은 세금 최적화를 위한 추정 도구입니다. 실제 신고·납입 전에는 증권사/국세청/세무 전문가 기준으로 확인하세요.</div>
    </div>
  );
}

export { buildTaxNLP, taxDeadlineDate, buildTaxCalendar, buildCalendarCells, TAX_UPDATE_SOURCES, formatTaxUpdateDateTime, summarizeTaxUpdateStatus, buildTaxActionRecommendations, extractTaxPolicySignals, buildTaxCfoCoach, TaxCfoCoach, TaxActionCoach, TaxCalendarTimeline, TaxTab };
