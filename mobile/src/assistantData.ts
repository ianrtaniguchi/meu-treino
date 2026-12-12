import { ImageManipulator, SaveFormat } from 'expo-image-manipulator'
import type { ImagePickerAsset } from 'expo-image-picker'
import { File } from 'expo-file-system'
import { buildAssistantSuggestionContext, type AssistantPhotoAnalysis } from '../../src/lib/assistantMedia'
import type { AssistantDraft } from '../../src/lib/assistant'
import { workerRequest } from './nativeWorker'
import { uid } from './store'

export async function nativePhoto(attachment: ImagePickerAsset, text: string, owner: boolean) {
  const context = ImageManipulator.manipulate(attachment.uri)
  if (Math.max(attachment.width, attachment.height) > 1200) {
    context.resize(attachment.width > attachment.height ? { width: 1200 } : { height: 1200 })
  }
  const rendered = await context.renderAsync()
  const photo = await rendered.saveAsync({ format: SaveFormat.JPEG, compress: 0.75, base64: true })
  const file = new File(photo.uri)
  try {
    if (!photo.base64 || photo.base64.length > 4_000_000) throw new Error('Escolha uma foto menor.')
    const output = await workerRequest<AssistantPhotoAnalysis>('/analyze-assistant-photo', {
      image: 'data:image/jpeg;base64,' + photo.base64, text,
    })
    const id = uid()
    const status = 'pending' as const
    const drafts: AssistantDraft[] = []
    if (output.intent === 'meal' && output.meal) {
      const { date, type, items } = output.meal
      drafts.push({ id, status, kind: 'meal', date, mealType: type, items })
    }
    if (output.intent === 'event' && output.event && owner) {
      drafts.push({ id, status, kind: 'event', ...output.event })
    }
    if (output.intent === 'expense' && output.expense && owner) {
      const { date, amountCents, category, merchant } = output.expense
      drafts.push({ id, status, kind: 'expense', date, amountCents, category, merchantNote: merchant })
    }
    return { content: output.message || 'Não consegui identificar dados suficientes para uma proposta.', drafts }
  } finally {
    if (file.exists) file.delete()
  }
}

export async function nativeSuggestions(userUid: string) {
  const context = await buildAssistantSuggestionContext(userUid)
  const result = await workerRequest<{ suggestions?: string[] }>('/suggestions', { context })
  return (result.suggestions ?? []).filter(value => typeof value === 'string' && Boolean(value.trim())).slice(0, 4)
}
