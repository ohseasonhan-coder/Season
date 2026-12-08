// Season CFO — 서비스워커 해제용(kill switch)
// 앱은 현재 서비스워커를 사용하지 않습니다(src/main.jsx에서 등록 해제).
// 예전 버전의 서비스워커가 남아 옛 화면을 계속 보여주는 브라우저를 위해,
// 이 파일이 갱신되면 모든 캐시를 지우고 스스로 등록 해제한 뒤 열린 탭을 새로고침합니다.

self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.map((k) => caches.delete(k)));
    await self.registration.unregister();
    const clients = await self.clients.matchAll({ type: "window" });
    clients.forEach((c) => c.navigate(c.url));
  })());
});
