// 시작 체크리스트 — 자동화가 제대로 돌기 위해 필요한 설정을 순서대로 안내 (계산만, 화면은 SetupChecklist.jsx)
//   pushOn / smsOn: 서버·기기에서 확인한 상태 (모르면 null → 미완료로 봄)

const n = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);

export const isCreditCard = (a) => a && a.active !== false && a.type === "카드";
export const cardsNeedingPayDay = (accounts = []) =>
  accounts.filter((a) => isCreditCard(a) && (a.payDay === undefined || a.payDay === null || a.payDay === ""));

export function setupSteps({ data, loggedIn = false, pushOn = null, smsOn = null }) {
  const setup = data?.settings?.setup || {};
  const txs = data?.transactions || [];
  const cards = (data?.accounts || []).filter(isCreditCard);
  const missingPay = cardsNeedingPayDay(data?.accounts);
  const budgets = (data?.budgets || []).filter((b) => n(b.budget) > 0);
  return [
    {
      id: "firstTx", title: "첫 거래 기록하기",
      desc: "\"점심 9천원 현대카드\"처럼 한 줄로 적어도 돼요.",
      done: txs.length > 0, action: "quickAdd", cta: "기록하기",
    },
    {
      id: "cards", title: "카드 결제일 정하기",
      desc: cards.length === 0
        ? "쓰는 카드를 등록하면 다가오는 카드값과 할부를 미리 계산해요."
        : missingPay.length
          ? `${missingPay.map((a) => a.name).slice(0, 2).join(", ")}${missingPay.length > 2 ? ` 외 ${missingPay.length - 2}개` : ""}의 결제일을 알려주세요. 카드값을 미리 계산해요.`
          : "모든 카드의 결제일이 정해졌어요.",
      done: !!setup.cards || (cards.length > 0 && missingPay.length === 0),
      action: "tab:accounts", cta: "정하기",
    },
    {
      id: "budget", title: "예산 확인하기",
      desc: "기본 예산이 들어 있어요. 내 생활에 맞게 고치면 초과 알림이 정확해져요.",
      done: !!setup.budget && budgets.length > 0,
      action: "tab:budget", cta: "확인하기",
    },
    {
      id: "login", title: "로그인해서 자동 백업 켜기",
      desc: "휴대폰·PC 어디서나 같은 가계부를 보고, 기기를 바꿔도 안전해요.",
      done: loggedIn, action: "login", cta: "로그인",
    },
    {
      id: "notify", title: "휴대폰 알림 켜기",
      desc: "예산 초과, 카드값 출금 이틀 전, 월말 결산을 알려줘요.",
      done: pushOn === true, needsLogin: true, action: "tab:autoSettings#notify", cta: "켜기",
    },
    {
      id: "sms", title: "결제 문자 자동 기록 연결",
      desc: "카드 승인 문자가 오면 앱을 안 열어도 거래가 저절로 기록돼요. (아이폰 단축어)",
      done: smsOn === true, needsLogin: true, action: "tab:autoSettings#sms", cta: "연결하기",
    },
  ];
}

export function setupProgress(steps) {
  const done = steps.filter((s) => s.done).length;
  return { done, total: steps.length, complete: done === steps.length, next: steps.find((s) => !s.done) || null };
}

// "나중에 할게요" → 7일 동안 홈에서 접어 둠 (설정 화면에서는 항상 볼 수 있음)
export const SNOOZE_DAYS = 7;
export function isSnoozed(settings, now = new Date()) {
  const until = settings?.setup?.snoozedUntil;
  return !!until && String(until) > now.toISOString();
}
export function snoozeUntil(now = new Date()) {
  return new Date(now.getTime() + SNOOZE_DAYS * 86400000).toISOString();
}
