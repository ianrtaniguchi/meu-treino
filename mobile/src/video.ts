import { requireOptionalNativeModule } from 'expo'
import type { AssistantPhotoAnalysis } from '../../src/lib/assistantMedia'
import { workerRequest } from './nativeWorker'

export async function analyzeVideo(uri: string, text: string) {
  const frames = requireOptionalNativeModule<{ contactSheet(uri: string): Promise<string> }>('VideoFrames')
  if (!frames) throw new Error('A análise de vídeo precisa do build iOS.')
  const image = await frames.contactSheet(uri)
  const result = await workerRequest<AssistantPhotoAnalysis>('/analyze-assistant-photo', {
    image, text: text || 'Analise estes frames extraídos de um vídeo.',
  })
  return result.message || 'Analisei os frames do vídeo.'
}
