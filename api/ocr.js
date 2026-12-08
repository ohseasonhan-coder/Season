/**
 * Vercel API Route: /api/ocr
 * 영수증 이미지 → 거래 정보(JSON) 추출
 *
 * 환경변수: ANTHROPIC_API_KEY (필수), OCR_MODEL (선택, 기본 claude-sonnet-5-5)
 * POST body: { image: base64(머리말 없이), mediaType: "image/jpeg", today: "YYYY-MM-DD" }
 * Response : { ok: true, item: { date, amount, content, cat1, memo } }
 */

export const config = { runtime: "edge" };

const CATS = ["식비", "교통", "생활", "취미여행", "기타지출"];

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

export default async function handler(req) {
  if (req.method !== "POST") return json({ ok: false, error: "POST만 허용" }, 405);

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
    return json({ ok: true, item });
  } catch (e) {
    return json({ ok: false, error: e.message || "OCR 처리 실패" }, 500);
  }
}
