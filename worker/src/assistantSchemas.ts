import type { GeminiSchema } from './gemini'

const text: GeminiSchema = { type: 'STRING' }
const number: GeminiSchema = { type: 'NUMBER' }

function object(properties: Record<string, GeminiSchema>, required = Object.keys(properties)): GeminiSchema {
  return { type: 'OBJECT', properties, required }
}

export const MEAL_ANALYSIS_SCHEMA = object({
  itens: {
    type: 'ARRAY',
    items: object({
      nome: text,
      gramas: number,
      kcal: number,
      proteina_g: number,
      carbo_g: number,
      gordura_g: number,
      confianca: { type: 'STRING', enum: ['alta', 'media', 'baixa'] },
    }),
  },
})

export const FACULTY_SCHEDULE_SCHEMA = object({
  aulas: {
    type: 'ARRAY',
    items: object({
      disciplina: text,
      dia: text,
      inicio: text,
      fim: text,
      sala: text,
      professor: { type: 'STRING', nullable: true },
    }),
  },
})

export const ASSISTANT_PHOTO_SCHEMA: GeminiSchema = {
  type: 'OBJECT',
  anyOf: [
    object({
      intent: { type: 'STRING', enum: ['meal'] },
      meal: object({
        date: text,
        type: { type: 'STRING', enum: ['cafe', 'almoco', 'jantar', 'lanche'] },
        items: {
          type: 'ARRAY',
          minItems: '1',
          maxItems: '12',
          items: object({ name: text, qty: text, kcal: number, p: number, c: number, g: number }),
        },
      }, ['type', 'items']),
    }),
    object({
      intent: { type: 'STRING', enum: ['expense'] },
      expense: object({
        date: text,
        amountCents: { type: 'INTEGER' },
        category: text,
        merchant: text,
      }, ['amountCents', 'category']),
    }),
    object({
      intent: { type: 'STRING', enum: ['event'] },
      event: object({ title: text, startAt: text, endAt: text, location: text }, ['title', 'startAt']),
    }),
    object({ intent: { type: 'STRING', enum: ['unclear'] }, message: text }),
  ],
}

export const SUGGESTIONS_SCHEMA = object({
  suggestions: { type: 'ARRAY', items: { type: 'STRING', maxLength: '40' }, minItems: '4', maxItems: '4' },
})

export const BRIEFING_SCHEMA = object({ briefing: { type: 'STRING', maxLength: '220' } })
