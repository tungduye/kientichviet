import {
  getCorsHeaders,
  isAllowedOrigin,
} from "../heritage-chat/requestGuards.ts"

const MAX_SPEECH_LENGTH = 1800
const AZURE_VOICE = "vi-VN-HoaiMyNeural"

// KiTi chỉ dùng một giọng. Từ tiếng Anh được viết lại theo cách người Việt đọc để phát âm chuẩn, liền mạch.
const ENGLISH_RESPELL: Array<[string, string]> = [
  ["basswood", "bát út"], ["mosaic", "mô dây ích"], ["website", "oép sai"],
  ["online", "on lai"], ["shop", "sóp"], ["app", "áp"], ["wifi", "oai phai"],
  ["bluetooth", "blu tút"], ["facebook", "phây búc"], ["youtube", "diu tub"],
  ["tiktok", "tích tóc"], ["instagram", "in xta gram"], ["google", "gúc gồ"],
  ["iphone", "ai phôn"], ["ipad", "ai pát"], ["android", "an đroi"],
  ["apple", "áp pồ"], ["quick look", "quích lúc"], ["scene viewer", "xin viu ờ"],
  ["webxr", "oép ếch a"], ["camera", "ca me ra"], ["video", "vi đê ô"],
  ["email", "i meo"], ["link", "linh"], ["logo", "lô gô"], ["model", "mô đồ"],
  ["design", "đi zai"], ["puzzle", "pắc dồ"], ["kit", "kít"], ["scan", "x can"],
  ["download", "đao lốt"], ["upload", "áp lốt"], ["login", "lốc in"],
  ["basic", "bây xíc"], ["signature", "xích nờ chờ"], ["premium", "pờ ri mi ừm"],
  ["ok", "ô kê"], ["okay", "ô kê"], ["hello", "he lô"], ["bye", "bai"],
]
// Viết tắt chỉ khớp khi viết HOA (tránh nhầm "ai" nghĩa là "who" trong tiếng Việt).
const ENGLISH_ACRONYMS: Array<[string, string]> = [
  ["3D", "thri đi"], ["AR", "ây a"], ["AI", "ây ai"], ["QR", "kiu a"],
  ["NFC", "en ép xi"], ["iOS", "ai ô ét"],
]
const EMPHASIS_START = "\uE000"
const EMPHASIS_END = "\uE001"
const LETTER_NAMES: Record<string, string> = {
  A: "ây", B: "bi", C: "xi", D: "đi", E: "i", F: "ép", G: "di", H: "éch",
  I: "ai", J: "giây", K: "kê", L: "eo", M: "em", N: "en", O: "ô", P: "pi",
  Q: "kiu", R: "a", S: "ét", T: "ti", U: "diu", V: "vi", W: "đáp bồ liu",
  X: "ét", Y: "oai", Z: "di",
}
const NOT_LETTER = "(?<![\\p{L}\\p{N}])"
const NOT_LETTER_AFTER = "(?![\\p{L}\\p{N}])"
const RESPELL_PATTERNS = [
  ...ENGLISH_RESPELL.map(([word, spoken]) => ({
    pattern: new RegExp(NOT_LETTER + word + NOT_LETTER_AFTER, "giu"),
    spoken,
  })),
  ...ENGLISH_ACRONYMS.map(([word, spoken]) => ({
    pattern: new RegExp(NOT_LETTER + word + NOT_LETTER_AFTER, "gu"),
    spoken,
  })),
]
const GENERIC_ACRONYM = new RegExp(NOT_LETTER + "[A-Z]{2,5}" + NOT_LETTER_AFTER, "gu")

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;")
}

function prepareForVietnameseVoice(rawText: string): string {
  // *từ khóa* do AI đánh dấu sẽ được nhấn giọng.
  let text = rawText.replace(
    /\*([^*\n]{1,40})\*/g,
    `${EMPHASIS_START}$1${EMPHASIS_END}`,
  )
  text = text.replace(/[*_`#>]+/g, " ")
  for (const { pattern, spoken } of RESPELL_PATTERNS) {
    text = text.replace(pattern, `${EMPHASIS_START}${spoken}${EMPHASIS_END}`)
  }
  // Chữ viết tắt còn lại đọc từng chữ cái theo tên tiếng Anh.
  text = text.replace(GENERIC_ACRONYM, (token) =>
    EMPHASIS_START +
      token.split("").map((c) => LETTER_NAMES[c] || c).join(" ") +
      EMPHASIS_END
  )
  return text.replace(/\s+/g, " ").trim()
}

function vietnameseToSsml(text: string): string {
  const sentences = text.split(/(?<=[.!?…])\s+/).filter((s) => s.trim())
  return sentences
    .map((sentence) => {
      const trimmed = sentence.trim()
      const end = trimmed.slice(-1)
      const closesSentence = /[.!?…]/.test(end)
      let prosody = closesSentence
        ? `pitch="+32%" rate="+14%" contour="(0%,+4%) (40%,+10%) (100%,-2%)"`
        : `pitch="+32%" rate="+14%"`
      let pause = closesSentence ? 260 : 0
      if (end === "!") {
        prosody = `pitch="+38%" rate="+16%" contour="(0%,+6%) (30%,+16%) (100%,+0%)"`
        pause = 320
      } else if (end === "?") {
        prosody = `pitch="+32%" rate="+12%" contour="(0%,+0%) (65%,+4%) (100%,+16%)"`
        pause = 300
      }
      const balanced =
        trimmed.split(EMPHASIS_START).length === trimmed.split(EMPHASIS_END).length
      const clean = balanced
        ? trimmed
        : trimmed.replaceAll(EMPHASIS_START, "").replaceAll(EMPHASIS_END, "")
      let body = escapeXml(clean)
        .replace(/,\s*/g, `,<break time="140ms"/> `)
        .replace(/:\s+/g, `:<break time="220ms"/> `)
        .replaceAll(
          EMPHASIS_START,
          `<prosody pitch="+10%" rate="-6%" volume="+2dB">`,
        )
        .replaceAll(EMPHASIS_END, "</prosody>")
      // "nhé/nha/nhỉ" cuối câu lên giọng cho đáng yêu.
      body = body.replace(
        /(nhé|nha|nhỉ)([.!?…]*)$/u,
        `<prosody contour="(0%,+0%) (100%,+18%)">$1</prosody>$2`,
      )
      const gap = pause ? `<break time="${pause}ms"/>` : ""
      return `<prosody ${prosody}>${body}</prosody>${gap}`
    })
    .join("")
}

function buildSsml(rawText: string): string {
  const body = vietnameseToSsml(prepareForVietnameseVoice(rawText))
  return `<speak version="1.0" xml:lang="vi-VN" xmlns="http://www.w3.org/2001/10/synthesis"><voice name="${AZURE_VOICE}">${body}</voice></speak>`
}

async function synthesizeWithAzure(
  text: string,
  key: string,
  region: string,
): Promise<Response | null> {
  try {
    const response = await fetch(
      `https://${region}.tts.speech.microsoft.com/cognitiveservices/v1`,
      {
        method: "POST",
        headers: {
          "Ocp-Apim-Subscription-Key": key.trim(),
          "Content-Type": "application/ssml+xml",
          "X-Microsoft-OutputFormat": "audio-24khz-48kbitrate-mono-mp3",
          "User-Agent": "kientichviet-heritage-speech",
        },
        body: buildSsml(text),
        signal: AbortSignal.timeout(8_000),
      },
    )
    if (response.ok) return response
    console.error(
      "Azure speech failed:",
      response.status,
      (await response.text()).slice(0, 300),
    )
  } catch (azureError) {
    console.error("Azure speech error:", azureError)
  }
  return null
}

const rateLimits = new Map<string, { count: number, resetAt: number }>()

function isRateLimited(ip: string): boolean {
  const now = Date.now()
  const current = rateLimits.get(ip)

  if (!current || now > current.resetAt) {
    rateLimits.set(ip, { count: 1, resetAt: now + 60_000 })
    return false
  }

  if (current.count >= 40) return true
  current.count += 1
  return false
}

function json(
  body: Record<string, string>,
  status: number,
  headers: Record<string, string>,
) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...headers, "Content-Type": "application/json" },
  })
}

Deno.serve(async (req) => {
  const allowedPreviewOrigins = Deno.env.get("ALLOWED_PREVIEW_ORIGINS") || ""
  const corsHeaders = getCorsHeaders(req, allowedPreviewOrigins)
  const requestOrigin = req.headers.get("origin") || ""

  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders })
  }

  if (req.method !== "POST") {
    return json({ error: "Phương thức không được hỗ trợ." }, 405, corsHeaders)
  }

  if (requestOrigin && !isAllowedOrigin(requestOrigin, allowedPreviewOrigins)) {
    return json({ error: "Nguồn yêu cầu không được phép." }, 403, corsHeaders)
  }

  const clientIp =
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    req.headers.get("cf-connecting-ip") ||
    "client-default"

  if (isRateLimited(clientIp)) {
    return json(
      { error: "Bạn đang yêu cầu đọc quá nhanh. Vui lòng thử lại sau." },
      429,
      corsHeaders,
    )
  }

  try {
    const body = (await req.json()) as { text?: unknown }
    const text = typeof body.text === "string" ? body.text.trim() : ""

    if (!text || text.length > MAX_SPEECH_LENGTH) {
      return json({ error: "Nội dung đọc không hợp lệ." }, 400, corsHeaders)
    }

    const apiKey = Deno.env.get("OPENAI_API_KEY") || ""
    if (!apiKey && !Deno.env.get("AZURE_SPEECH_KEY")) {
      return json(
        { error: "Chưa cấu hình dịch vụ giọng đọc." },
        500,
        corsHeaders,
      )
    }

    const instructions =
      "Đọc bằng giọng nữ Việt Nam trẻ, ấm áp và gần gũi như đang trò chuyện trực tiếp với khách hàng. Tốc độ nhanh vừa phải, ngữ điệu tự nhiên, có nhấn nhẹ vào tên sản phẩm và mức giá; nghỉ rất ngắn giữa các ý, không đọc kiểu phát thanh viên hoặc robot. Phát âm tiếng Việt rõ ràng. Với từ tiếng Anh hoặc thuật ngữ kỹ thuật, chuyển sang cách phát âm tiếng Anh tự nhiên: NFC đọc từng chữ cái, AR đọc từng chữ cái, 3D đọc là three dee, basswood và mosaic đọc theo tiếng Anh. Không đọc ký hiệu markdown."

    // Mô hình chính có thể treo (timeout) hoặc lỗi; thử lần lượt các mô hình dự phòng.
    const primaryModel =
      Deno.env.get("OPENAI_TTS_MODEL") || "gpt-4o-mini-tts-2025-12-15"
    const attempts = [
      {
        model: primaryModel,
        voice: Deno.env.get("OPENAI_TTS_VOICE") || "marin",
        withInstructions: true,
        timeoutMs: 8_000,
      },
      // tts-1 không có giọng "marin", dùng giọng "nova" và không có instructions.
      { model: "tts-1", voice: "nova", withInstructions: false, timeoutMs: 15_000 },
    ]

    let response: Response | null = null
    let lastStatus = 503

    const azureKey = Deno.env.get("AZURE_SPEECH_KEY")
    const azureRegion = Deno.env.get("AZURE_SPEECH_REGION")
    if (azureKey && azureRegion) {
      response = await synthesizeWithAzure(text, azureKey, azureRegion)
    }

    for (const attempt of response ? [] : attempts) {
      try {
        const candidate = await fetch(
          "https://api.openai.com/v1/audio/speech",
          {
            method: "POST",
            headers: {
              Authorization: `Bearer ${apiKey}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              model: attempt.model,
              voice: attempt.voice,
              input: text,
              response_format: "mp3",
              speed: 1.08,
              ...(attempt.withInstructions ? { instructions } : {}),
            }),
            signal: AbortSignal.timeout(attempt.timeoutMs),
          },
        )
        if (candidate.ok) {
          response = candidate
          break
        }
        lastStatus = candidate.status
        console.error(
          "OpenAI speech failed:",
          attempt.model,
          candidate.status,
          (await candidate.text()).slice(0, 300),
        )
      } catch (attemptError) {
        console.error("OpenAI speech attempt error:", attempt.model, attemptError)
      }
    }

    if (!response) {
      return json(
        { error: "Chưa tạo được giọng đọc. Vui lòng thử lại." },
        lastStatus === 429 ? 429 : 503,
        corsHeaders,
      )
    }

    return new Response(response.body, {
      status: 200,
      headers: {
        ...corsHeaders,
        // Supabase Functions JS deserializes application/octet-stream as a Blob.
        // Returning audio/mpeg would be treated as text and corrupt the MP3 bytes.
        "Content-Type": "application/octet-stream",
        "X-Audio-Content-Type": "audio/mpeg",
        "Cache-Control": "private, no-store",
        "Content-Disposition": "inline; filename=assistant.mp3",
        "X-Content-Type-Options": "nosniff",
      },
    })
  } catch (error) {
    console.error("Heritage speech error:", error)
    return json(
      { error: "Chưa tạo được giọng đọc. Vui lòng thử lại." },
      503,
      corsHeaders,
    )
  }
})
