// Web Push 암호화·서명(src/webpush.js) 테스트
// 1) RFC 8291 부록 A 공식 테스트 벡터와 결과가 바이트 단위로 같은지
// 2) 독립 라이브러리(http_ece)로 복호화되는지 (브라우저가 받는 것과 같은 과정)
// 3) VAPID 서명이 유효한지, 만료 구독(404/410)을 구분하는지
// 실행: npm install --no-save http_ece@1 && node scripts/test-webpush.mjs

import crypto from "node:crypto";
import { encryptPayload, sendWebPush, generateVapidKeys, b64urlEncode, b64urlDecode } from "../src/webpush.js";

let ece;
try { ece = (await import("http_ece")).default; } catch { console.log("http_ece 미설치: npm install --no-save http_ece@1"); process.exit(1); }

let failed = 0;
const t = async (name, fn) => { try { await fn(); console.log("  ✓ " + name); } catch (e) { failed++; console.log("  ✗ " + name + " — " + e.message); } };
const ok = (c, m) => { if (!c) throw new Error(m); };

// 브라우저 쪽 구독 키 흉내
function browserSubscription() {
  const ecdh = crypto.createECDH("prime256v1"); ecdh.generateKeys();
  const auth = crypto.randomBytes(16);
  return { ecdh, auth, sub: { endpoint: "https://web.push.apple.com/QAbc123", p256dh: b64urlEncode(ecdh.getPublicKey()), auth: b64urlEncode(auth) } };
}

await t("RFC 8291 부록 A 테스트 벡터와 바이트 단위 일치", async () => {
  const asPub = b64urlDecode("BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8");
  const jwk = { kty: "EC", crv: "P-256", d: "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw", x: b64urlEncode(asPub.slice(1, 33)), y: b64urlEncode(asPub.slice(33, 65)), ext: true };
  const senderKeys = {
    privateKey: await crypto.webcrypto.subtle.importKey("jwk", jwk, { name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]),
    publicKey: await crypto.webcrypto.subtle.importKey("raw", asPub, { name: "ECDH", namedCurve: "P-256" }, true, []),
  };
  const out = await encryptPayload("When I grow up, I want to be a watermelon",
    { p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4", auth: "BTBZMqHH6r4Tts7J_aSIgg" },
    { salt: b64urlDecode("DGv6ra1nlYgDCS1FRnbzlw"), senderKeys });
  const expected = "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN";
  ok(b64urlEncode(out) === expected, "결과 불일치\n   " + b64urlEncode(out));
});

await t("독립 라이브러리(http_ece)로 복호화 → 원문(한글 포함) 그대로", async () => {
  const { ecdh, auth, sub } = browserSubscription();
  const msg = JSON.stringify({ title: "Season 오늘의 알림 2건", body: "식비 예산 초과 · 520,000원 / 500,000원 (104%)\n큰 지출 · 노트북 450,000원" });
  const body = await encryptPayload(msg, sub);
  const plain = ece.decrypt(Buffer.from(body), { version: "aes128gcm", privateKey: ecdh, authSecret: auth });
  ok(plain.toString("utf8") === msg, "복호화 결과 다름");
});

await t("매번 다른 암호문(일회용 키·salt)", async () => {
  const { sub } = browserSubscription();
  const a = b64urlEncode(await encryptPayload("x", sub)), b = b64urlEncode(await encryptPayload("x", sub));
  ok(a !== b, "같은 암호문");
});

await t("발송 요청: 헤더 규격 + VAPID 서명 검증 + 만료 구독 구분", async () => {
  const vapid = { ...(await generateVapidKeys()), subject: "mailto:season@example.com" };
  const { ecdh, auth, sub } = browserSubscription();
  let captured;
  const fakeFetch = async (url, init) => { captured = { url, init }; return new Response(null, { status: 201 }); };
  const r = await sendWebPush(sub, { title: "t", body: "b" }, vapid, { fetchImpl: fakeFetch });
  ok(r.ok && !r.gone, "결과");
  const h = captured.init.headers;
  ok(h["Content-Encoding"] === "aes128gcm" && h.TTL === "86400", "헤더");
  const m = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/.exec(h.Authorization); ok(m, "Authorization 형식");
  const claims = JSON.parse(Buffer.from(b64urlDecode(m[2])).toString());
  ok(claims.aud === "https://web.push.apple.com" && claims.sub === vapid.subject && claims.exp > Date.now() / 1000, "클레임");
  ok(m[4] === vapid.publicKey, "공개키");
  const pub = await crypto.webcrypto.subtle.importKey("raw", b64urlDecode(vapid.publicKey), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
  const valid = await crypto.webcrypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, pub, b64urlDecode(m[3]), new TextEncoder().encode(`${m[1]}.${m[2]}`));
  ok(valid, "서명 검증 실패");
  const plain = ece.decrypt(Buffer.from(captured.init.body), { version: "aes128gcm", privateKey: ecdh, authSecret: auth });
  ok(JSON.parse(plain.toString()).title === "t", "본문");
  const gone = await sendWebPush(sub, { title: "t" }, vapid, { fetchImpl: async () => new Response(null, { status: 410 }) });
  ok(!gone.ok && gone.gone, "410 처리");
});

if (failed) { console.log(`\n❌ ${failed}건 실패`); process.exit(1); }
console.log("\n✅ Web Push 암호화·서명 테스트 통과");
