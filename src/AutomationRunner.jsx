// 앱을 열 때(그리고 다시 화면으로 돌아올 때) 자동으로 도는 작업
//  1) 고정거래 매월 자동 생성 (src/fixedAuto.js)
//  2) 현재가·환율 자동 갱신 — 보유 종목만, 마지막 갱신 후 6시간 지났을 때
//
// ready: 로그인 상태면 클라우드 동기화(불러오기)가 끝난 뒤에만 true
//        → 동기화 전에 데이터를 바꿔 '설정 충돌' 창이 뜨는 것을 방지

import { useEffect, useRef } from "react";
import { useToast, fetchPortfolioQuotes, summarizeQuoteResults, applyQuoteResults, fetchAllFx, applyFxResult } from "./seasonCore.jsx";
import { applyFixedAutoGeneration } from "./fixedAuto.js";

const MARKET_INTERVAL_MS = 6 * 60 * 60 * 1000;   // 마지막 성공 후 6시간
const MARKET_RETRY_MS = 60 * 60 * 1000;          // 실패했으면 1시간 뒤 재시도 (기기별)
const ATTEMPT_KEY = "season-market-auto-attempt";

const isForeign = (p) => String(p.currency || "KRW").toUpperCase() !== "KRW";
const readAttempt = () => { try { return Number(localStorage.getItem(ATTEMPT_KEY)) || 0; } catch { return 0; } };
const writeAttempt = () => { try { localStorage.setItem(ATTEMPT_KEY, String(Date.now())); } catch { /* 무시 */ } };

export default function AutomationRunner({ data, update, ready, notice }) {
  const showToast = useToast();
  const dataRef = useRef(data); dataRef.current = data;
  const marketBusy = useRef(false);

  useEffect(() => {
    if (!ready) return;

    const runFixed = () => {
      try {
        const plan = applyFixedAutoGeneration(dataRef.current);
        if (plan.data === dataRef.current) return;          // 바뀐 게 없으면 저장도 하지 않음
        update((d) => applyFixedAutoGeneration(d).data);
        const { added } = plan;
        if (!added.length) return;                          // '마지막 생성 월' 기록만 바뀐 경우
        const names = added.slice(0, 2).map((t) => t.content).join(", ");
        showToast?.(`고정거래 ${added.length}건 자동 추가 (${names}${added.length > 2 ? " 외" : ""})`, "success", 4500);
      } catch (e) {
        console.warn("[auto] 고정거래 자동 생성 실패:", e);
      }
    };

    const runMarket = async () => {
      const d = dataRef.current;
      const s = d?.settings || {};
      if (marketBusy.current || s.autoUpdateMarketDataOnStart === false || s.marketDataMode === "manual") return;
      if (typeof navigator !== "undefined" && navigator.onLine === false) return;
      const holdings = (d.portfolio || []).filter((p) => Number(p.qty) > 0 && p.name);
      if (!holdings.length) return;
      const last = Date.parse(s.marketDataLastUpdated || "") || 0;
      if (Date.now() - last < MARKET_INTERVAL_MS) return;
      if (Date.now() - readAttempt() < MARKET_RETRY_MS) return;

      marketBusy.current = true;
      writeAttempt();
      try {
        if (holdings.some(isForeign)) {
          try {
            const fx = await fetchAllFx(s);
            if (fx?.fx && !fx.fx.stale) update((x) => applyFxResult(x, fx));
          } catch (e) { console.warn("[auto] 환율 자동 갱신 실패:", e?.message || e); }
        }
        const results = await fetchPortfolioQuotes(holdings);
        const fresh = (results || []).filter((r) => r.ok && !r.stale && Number(r.currentPrice) > 0);
        if (fresh.length) {
          update((x) => applyQuoteResults(x, fresh));     // 새로 받은 가격만 반영 (캐시값은 덮어쓰지 않음)
          const { failCount } = summarizeQuoteResults(holdings, fresh);
          showToast?.(`현재가 자동 갱신: ${fresh.length}개 종목${failCount ? ` (실패 ${failCount}개는 기존 가격 유지)` : ""}`, "info", 3500);
        }
      } catch (e) {
        console.warn("[auto] 현재가 자동 갱신 실패:", e?.message || e);
      } finally {
        marketBusy.current = false;
      }
    };

    const runAll = () => { runFixed(); runMarket(); };
    runAll();
    const onVisible = () => { if (document.visibilityState === "visible") runAll(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [ready]);

  // 서버에서 불러온 문자 거래 안내
  useEffect(() => {
    if (!notice?.items?.length) return;
    const items = notice.items;
    const first = items[0];
    const review = items.filter((t) => t.needsReview).length;
    showToast?.(`📩 문자로 거래 ${items.length}건이 들어왔어요 (${first.content} ${Math.round(Number(first.amount) || 0).toLocaleString("ko-KR")}원${items.length > 1 ? " 외" : ""})${review ? ` · 확인 필요 ${review}건` : ""}`, "success", 5000);
  }, [notice?.at]);

  return null;
}
