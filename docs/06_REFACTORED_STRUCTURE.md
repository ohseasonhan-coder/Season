# Season 앱 코드 구조

```text
src/App.jsx                 # 앱 상태, 로그인·동기화, 탭 전환 (대시보드 외 탭은 열 때 불러옴)
src/seasonCore.jsx          # 여러 탭이 같이 쓰는 것: 기본값, 저장소, 공통 UI, 차트, 시세 조회
src/finance.js              # 돈 계산 (순자산·예산·세금·절세·은퇴) — 테스트: scripts/test-finance.mjs
src/tabs/<이름>Tab.jsx       # 탭 화면 하나 + 그 탭에서만 쓰는 도우미
src/smsParser.js            # 결제 문자 인식 (앱·서버 공용)
src/notifyRules.js          # 휴대폰 알림 판단 (서버 공용)
src/fixedAuto.js            # 고정거래 자동 생성 (앱·서버 공용)
src/webpush.js              # 휴대폰 알림 발송 (서버)
src/cloudSync.js            # 거래 단위 클라우드 동기화
src/modules/*               # 예전 import 경로 호환용 (실제 코드 없음, 위 파일을 다시 내보냄)
supabase/functions/*        # 서버 함수 (lib/는 src에서 자동 복사: node scripts/sync-functions.mjs)
```

## 어디를 고치면 되나

- 특정 탭 화면: `src/tabs/<탭>Tab.jsx`
- 계산식: `src/finance.js` → 고친 뒤 `npm run test:finance`
- 여러 탭이 같이 쓰는 버튼·입력칸·차트: `src/seasonCore.jsx`
- 상단 메뉴·로그인·저장 흐름: `src/App.jsx`
- 스타일: `src/styles/appStyles.js`

## 새 탭을 만들 때

1. `src/tabs/새Tab.jsx`에 화면 작성, 공통 도구는 `../seasonCore.jsx`에서 가져오기
2. `src/App.jsx`에 `lazyWithReload(() => import("./tabs/새Tab.jsx")...)` 한 줄과 탭 조건 추가
3. `src/seasonCore.jsx`의 `NAV`·`PAGE_TITLES`에 메뉴 추가, `scripts/smoke-test.mjs`에 탭 이름 추가
