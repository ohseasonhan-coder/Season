/**
 * Vercel API Route: /api/ocr
 * 영수증 이미지 → 거래 정보(JSON) 추출
 *
 * 보호: 로그인한 사용자만 호출 가능(Supabase 토큰 확인) + 사용자별 하루 호출 한도
 *       한도는 Supabase의 consume_api_quota 함수로 차감 (docs/08_API_USAGE_LIMIT.sql)
 *
 * 환경변수: ANTHROPIC_API_KEY (필수), VITE_SUPABASE_URL·VITE_SUPABASE_ANON_KEY (필수)
 *           OCR_MODEL (선택, 기본 claude-sonnet-5-5), OCR_DAILY_LIMIT (선택, 기본 30)
 * Header   : Authorization: Bearer <Supabase access_token>
 * POST body: { image: base64(머리말 없이), mediaType: "image/jpeg", today: "YYYY-MM-DD" }
 * Response : { ok: true, item: { date, amount, content, cat1, memo } }
 */

export const config = { runtime: "edge" };

const CATS = ["식비", "교통", "생활", "취미여행", "기타지출"];

const SUPABASE_URL = (process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || "").replace(/\/$/, "");
const SUPABASE_ANON_KEY = process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY || "";
const DAILY_LIMIT = Math.min(1000, Math.max(1, parseInt(process.env.OCR_DAILY_LIMIT || "30", 10) || 30));

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

// 1) 토큰이 진짜 로그인 사용자 것인지 Supabase에 확인
async function getUser(token) {
  const res = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
    headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${token}` },
  });
  if (!res.ok) return null;
  const user = await res.json().catch(() => null);
  return user?.id ? user : null;
}

// 2) 오늘 호출 한도 1회 차감 (사용자 본인 토큰으로 실행 → 남의 횟수 조작 불가)
async function consumeQuota(token) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/consume_api_quota`, {
    method: "POST",
    headers: {
      apikey: SUPABASE_ANON_KEY,
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ p_endpoint: "ocr", p_limit: DAILY_LIMIT }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    return { allowed: false, reason: "quota_unavailable", detail: err?.message || `HTTP ${res.status}` };
  }
  return res.json();
}

export default async function handler(req) {
  if (req.method !== "POST") return json({ ok: false, error: "POST만 허용" }, 405);

  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
    return json({ ok: false, error: "서버에 Supabase 설정이 없어 영수증 OCR을 사용할 수 없습니다." }, 503);
  }

  const auth = req.headers.get("authorization") || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  if (!token) return json({ ok: false, error: "로그인 후 사용할 수 있습니다." }, 401);

  let user;
  try { user = await getUser(token); } catch { user = null; }
  if (!user) return json({ ok: false, error: "로그인이 만료되었습니다. 다시 로그인해주세요." }, 401);

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    return json({ ok: false, error: "영수증 OCR이 설정되지 않았습니다. Vercel 환경변수에 ANTHROPIC_API_KEY를 추가하세요." }, 503);
  }

  let body;
  try { body = await req.json(); } catch { return json({ ok: false, error: "요청 형식 오류" }, 400); }

  const image = String(body?.image || "");
  const mediaType = ["image/jpeg", "image/png", "image/webp", "image/gif"].includes(body?.mediaType) ? body.mediaType : "image/jpeg";
  const today = /^\d{4}-\d{2}-\d{2}$/.test(body?.today || "") ? body.today : new Date().toISOString().slice(0, 10);

  if (!image) return json({ ok: false, error: "이미지가 없습니다" }, 400);
  if (image.length > 5_000_000) return json({ ok: false, error: "이미지가 너무 큽니다" }, 413);

  // 비용이 드는 호출 직전에 한도 차감 (설정 오류 시에는 막음 — 비용 보호 우선)
  let quota;
  try { quota = await consumeQuota(token); } catch (e) { quota = { allowed: false, reason: "quota_unavailable", detail: e.message }; }
  if (!quota?.allowed) {
    if (quota?.reason === "limit_reached") {
      return json({ ok: false, error: `오늘 영수증 OCR 사용 한도(${quota.limit}회)를 모두 썼습니다. 내일 다시 이용해주세요.`, quota }, 429);
    }
    return json({ ok: false, error: "사용량 확인에 실패했습니다. 관리자: docs/08_API_USAGE_LIMIT.sql 실행 여부를 확인하세요.", detail: quota?.detail }, 503);
  }

  const prompt = `이 영수증에서 아래 정보를 추출해 JSON 한 개만 응답하세요. 설명이나 코드블록 없이 JSON만.
{"date":"YYYY-MM-DD","amount":숫자,"content":"가게명 또는 내용","cat1":"${CATS.join("|")} 중 하나","memo":""}
- 날짜가 없으면 ${today}
- amount는 최종 결제금액(원, 숫자만)
- 영수증이 아니면 amount를 0으로`;

  try {
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: process.env.OCR_MODEL || "claude-sonnet-5-5",
        max_tokens: 400,
        messages: [{
          role: "user",
          content: [
            { type: "image", source: { type: "base64", media_type: mediaType, data: image } },
            { type: "text", text: prompt },
          ],
        }],
      }),
    });

    const j = await res.json();
    if (!res.ok) return json({ ok: false, error: j?.error?.message || `API 오류 ${res.status}` }, 502);

    const text = (j?.content || []).filter((c) => c.type === "text").map((c) => c.text).join("");
    const match = text.match(/\{[\s\S]*\}/);
    if (!match) return json({ ok: false, error: "결과를 해석하지 못했습니다" }, 422);

    const p = JSON.parse(match[0]);
    const amount = Math.round(Number(String(p.amount ?? 0).replace(/[^\d.]/g, "")) || 0);
    const item = {
      date: /^\d{4}-\d{2}-\d{2}$/.test(p.date || "") ? p.date : today,
      amount,
      content: String(p.content || "").slice(0, 60),
      cat1: CATS.includes(p.cat1) ? p.cat1 : "기타지출",
      memo: String(p.memo || "").slice(0, 100),
    };
    return json({ ok: true, item, quota: { used: quota.used, limit: quota.limit } });
  } catch (e) {
    return json({ ok: false, error: e.message || "OCR 처리 실패" }, 500);
  }
}
