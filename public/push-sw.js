// Season — 휴대폰 알림 전용 서비스워커
// 알림 수신·클릭만 처리. 화면·파일을 캐시하지 않음(fetch 처리 없음) → 배포 후 옛 화면이 남는 문제 없음

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let msg = {};
  try { msg = event.data ? event.data.json() : {}; } catch { msg = { body: event.data ? event.data.text() : "" }; }
  event.waitUntil(self.registration.showNotification(msg.title || "Season", {
    body: msg.body || "",
    icon: "/icon.svg",
    badge: "/icon.svg",
    tag: msg.tag || "season",
    data: { url: msg.url || "/" },
  }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.url || "/", self.location.origin).href;
  event.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const w of wins) { if (w.url.startsWith(self.location.origin)) { await w.focus(); return; } }
    await self.clients.openWindow(url);
  })());
});
