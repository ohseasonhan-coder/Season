// 자동 생성 — 직접 고치지 말고 src/webpush.js를 고친 뒤 node scripts/sync-functions.mjs 실행
// ─── Web Push 발송 (RFC 8291 aes128gcm 암호화 + RFC 8292 VAPID 서명) ───────────
// 표준 Web Crypto만 사용 → Supabase Edge Function(Deno)과 Node 20 양쪽에서 동작
// 아이폰(iOS 16.4+, 홈 화면에 추가한 앱)·안드로이드·PC 브라우저 공통 규격

const enc = new TextEncoder();
const subtle = () => globalThis.crypto.subtle;

export function b64urlEncode(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = ""; for (const b of u8) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
export function b64urlDecode(str) {
  const s = String(str).replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(s + "===".slice((s.length + 3) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}
const concat = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out;
};

// ── VAPID 키 ────────────────────────────────────────────────────────────────
export async function generateVapidKeys() {
  const kp = await subtle().generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const publicKey = b64urlEncode(await subtle().exportKey("raw", kp.publicKey));   // 브라우저 subscribe에 사용
  const privateJwk = await subtle().exportKey("jwk", kp.privateKey);               // 서버에만 보관
  return { publicKey, privateJwk: JSON.stringify(privateJwk) };
}

async function vapidAuthorization(endpoint, { publicKey, privateJwk, subject }) {
  const aud = new URL(endpoint).origin;
  const header = b64urlEncode(enc.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const claims = b64urlEncode(enc.encode(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: subject })));
  const key = await subtle().importKey("jwk", JSON.parse(privateJwk), { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const sig = await subtle().sign({ name: "ECDSA", hash: "SHA-256" }, key, enc.encode(`${header}.${claims}`));
  return `vapid t=${header}.${claims}.${b64urlEncode(sig)}, k=${publicKey}`;
}

// ── 페이로드 암호화 (aes128gcm) ─────────────────────────────────────────────
async function hkdf(salt, ikm, info, length) {
  const key = await subtle().importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await subtle().deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, length * 8));
}

export async function encryptPayload(payload, { p256dh, auth }, { salt, senderKeys } = {}) {
  const uaPublic = b64urlDecode(p256dh);
  const authSecret = b64urlDecode(auth);
  const plaintext = typeof payload === "string" ? enc.encode(payload) : payload;

  const as = senderKeys || await subtle().generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const asPublic = new Uint8Array(await subtle().exportKey("raw", as.publicKey));
  const uaKey = await subtle().importKey("raw", uaPublic, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const ecdhSecret = new Uint8Array(await subtle().deriveBits({ name: "ECDH", public: uaKey }, as.privateKey, 256));

  const ikm = await hkdf(authSecret, ecdhSecret, concat(enc.encode("WebPush: info\0"), uaPublic, asPublic), 32);
  const s = salt || globalThis.crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(s, ikm, enc.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(s, ikm, enc.encode("Content-Encoding: nonce\0"), 12);

  const aesKey = await subtle().importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const padded = concat(plaintext, new Uint8Array([2]));                 // 마지막 레코드 구분자
  const cipher = new Uint8Array(await subtle().encrypt({ name: "AES-GCM", iv: nonce }, aesKey, padded));

  const rs = new Uint8Array(4); new DataView(rs.buffer).setUint32(0, 4096);
  return concat(s, rs, new Uint8Array([asPublic.length]), asPublic, cipher);
}

// ── 발송 ────────────────────────────────────────────────────────────────────
// subscription: { endpoint, p256dh, auth }
// 반환: { ok, status, gone } — gone=true면 만료된 구독(삭제 대상)
export async function sendWebPush(subscription, message, vapid, { ttl = 86400, fetchImpl = fetch } = {}) {
  const body = await encryptPayload(JSON.stringify(message), subscription);
  const res = await fetchImpl(subscription.endpoint, {
    method: "POST",
    headers: {
      TTL: String(ttl),
      Urgency: "normal",
      "Content-Encoding": "aes128gcm",
      "Content-Type": "application/octet-stream",
      Authorization: await vapidAuthorization(subscription.endpoint, vapid),
    },
    body,
  });
  return { ok: res.status >= 200 && res.status < 300, status: res.status, gone: res.status === 404 || res.status === 410 };
}
