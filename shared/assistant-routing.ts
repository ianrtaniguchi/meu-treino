export const CLOUD_MODELS = [
  { id: 'openai/gpt-oss-20b', label: 'GPT-OSS 20B' },
  { id: 'openai/gpt-oss-120b', label: 'GPT-OSS 120B' },
  { id: 'qwen/qwen3.8-27b', label: 'Qwen 3.8 27B (prévia)' },
] as const

export const [QUICK_MODEL, COMPLEX_MODEL, VISION_MODEL] = CLOUD_MODELS.map(({ id }) => id)
export type CloudModelPreference = 'auto' | (typeof CLOUD_MODELS)[number]['id']

export function isCloudModelPreference(value: unknown): value is CloudModelPreference {
  return value === 'auto' || CLOUD_MODELS.some(({ id }) => id === value)
}
