// 운영 중 오류 수집 → Supabase app_errors 테이블 (docs/09_APP_ERROR_LOG.sql)
// - 재무 데이터는 보내지 않음: 오류 메시지·스택·화면(탭)·브라우저·빌드 버전만
// - 같은 오류는 한 번만, 한 세션당 최대 10건
// - 전송 실패는 조용히 무시 (오류 보고가 앱을 방해하면 안 됨)

import { supabase } from "./seasonCore.jsx";

const MAX_PER_SESSION = 10;
const seen = new Set();
let sent = 0;

// 앱과 무관하거나 의미 없는 오류(확장 프로그램, 네트워크 끊김 등)
const IGNORE = [
  /ResizeObserver loop/i,
  /^Script error\.?$/i,
  // 순수 네트워크 끊김만 제외 ("Failed to fetch dynamically imported module"은 배포 문제라 기록)
  /^(TypeError: )?(Failed to fetch|Load failed|NetworkError when attempting to fetch resource\.?)$/i,
  /chrome-extension:|moz-extension:|safari-extension:/i,
];

const clip = (v, max) => (v == null ? null : String(v).slice(0, max));

function currentBuild() {
  // 배포마다 바뀌는 메인 JS 파일명(해시)으로 어떤 버전에서 난 오류인지 구분
  const src = document.querySelector('script[type="module"][src*="assets/"]')?.getAttribute("src") || "";
  return src.split("/").pop() || "dev";
}

function currentTab() {
  return document.querySelector(".nav-item.active")?.getAttribute("aria-label") || null;
}

export async function reportError(kind, error, extraStack) {
  try {
    if (!supabase || sent >= MAX_PER_SESSION) return;
    const message = clip(error?.message || error?.reason?.message || String(error ?? "unknown"), 500);
    const stack = clip(error?.stack || extraStack || "", 4000) || null;
    if (IGNORE.some((re) => re.test(message) || (stack && re.test(stack)))) return;

    const key = `${kind}|${message}`;
    if (seen.has(key)) return;
    seen.add(key);
    sent += 1;

    let userId = null;
    try {
      const { data } = await supabase.auth.getSession();
      userId = data?.session?.user?.id || null;
    } catch { /* 로그인 정보 없이 기록 */ }

    await supabase.from("app_errors").insert({
      kind,
      message,
      stack,
      path: clip(location.pathname, 200),
      tab: clip(currentTab(), 50),
      build: clip(currentBuild(), 100),
      user_agent: clip(navigator.userAgent, 300),
      user_id: userId,
    });
  } catch {
    /* 보고 실패는 무시 */
  }
}
