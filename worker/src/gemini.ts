export const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite'
const GEMINI_MODELS_URL = 'https://generativelanguage.googleapis.com/v1beta/models'

export interface GeminiSchema {
  type: 'OBJECT' | 'ARRAY' | 'STRING' | 'NUMBER' | 'INTEGER'
  properties?: Record<string, GeminiSchema>
  required?: string[]
  items?: GeminiSchema
  anyOf?: GeminiSchema[]
  enum?: string[]
  nullable?: boolean
  minItems?: string
  maxItems?: string
  maxLength?: string
}

type GeminiPart = { text: string } | { inlineData: { mimeType: string; data: string } }

export interface GeminiRequest {
  model?: string
  prompt: string
  systemInstruction?: string
  imageDataUrl?: string
  responseSchema: GeminiSchema
  maxOutputTokens: number
  timeoutMs?: number
}

interface GeminiResponse {
  candidates?: Array<{
    finishReason?: string
    content?: { parts?: Array<{ text?: string; thought?: boolean }> }
  }>
}

type GeminiResult =
  | { ok: true; text: string }
  | { ok: false; reason: 'http'; status: number }
  | { ok: false; reason: 'network' | 'invalid' }

export async function generateGeminiJson(
  apiKey: string,
  request: GeminiRequest,
  fetcher: typeof fetch,
): Promise<GeminiResult> {
  const model = request.model?.trim() || DEFAULT_GEMINI_MODEL
  const parts: GeminiPart[] = [{ text: request.prompt }]
  if (request.imageDataUrl) {
    const separator = request.imageDataUrl.indexOf(';base64,')
    parts.push({
      inlineData: {
        mimeType: request.imageDataUrl.slice('data:'.length, separator),
        data: request.imageDataUrl.slice(separator + ';base64,'.length),
      },
    })
  }

  let response: Response
  try {
    response = await fetcher(`${GEMINI_MODELS_URL}/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      redirect: 'error',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      signal: AbortSignal.timeout(request.timeoutMs ?? 20_000),
      body: JSON.stringify({
        contents: [{ role: 'user', parts }],
        systemInstruction: request.systemInstruction
          ? { parts: [{ text: request.systemInstruction }] }
          : undefined,
        generationConfig: {
          responseMimeType: 'application/json',
          responseSchema: request.responseSchema,
          maxOutputTokens: request.maxOutputTokens,
        },
      }),
    })
  } catch {
    return { ok: false, reason: 'network' }
  }

  if (!response.ok) return { ok: false, reason: 'http', status: response.status }

  const data = (await response.json().catch(() => null)) as GeminiResponse | null
  const candidate = data?.candidates?.[0]
  const finalParts = candidate?.content?.parts
  if (candidate?.finishReason !== 'STOP' || !Array.isArray(finalParts)) {
    return { ok: false, reason: 'invalid' }
  }

  const text = finalParts
    .filter((part) => !part?.thought && typeof part?.text === 'string')
    .map((part) => part.text)
    .join('')
  return text.trim() ? { ok: true, text } : { ok: false, reason: 'invalid' }
}
