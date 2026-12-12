function fmtClock(d = new Date()): string {
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

/**
 * Gera uma saudação curta, seca e confiante em português de acordo com a faixa de horário.
 */
export function getContextualGreeting(now = new Date(), rawName?: string | null): {
  phrase: string
  meta: string
} {
  const firstName = (rawName ?? '').trim().split(/\s+/)[0] || 'Atleta'
  const h = now.getHours()
  const dayNames = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado']
  const weekday = dayNames[now.getDay()] ?? ''
  const clock = fmtClock(now)

  // Seleciona de forma determinística pelo dia do mês para variar com sobriedade
  const seed = now.getDate() + h

  let pool: string[]
  if (h >= 0 && h < 5) {
    pool = [
      `Acordado até tarde, ${firstName}?`,
      `Madrugada silenciosa, ${firstName}.`,
      `A cidade dorme, ${firstName}.`,
    ]
  } else if (h >= 5 && h < 9) {
    pool = [
      `Cedo no posto, ${firstName}.`,
      `Bom dia, ${firstName}. Foco no essencial.`,
      `Manhã limpa, ${firstName}.`,
    ]
  } else if (h >= 9 && h < 12) {
    pool = [
      `Bom dia, ${firstName}. Constância.`,
      `Manhã em curso, ${firstName}.`,
      `Bom dia, ${firstName}.`,
    ]
  } else if (h >= 12 && h < 18) {
    pool = [
      `Boa tarde, ${firstName}. Sem desvios.`,
      `Tarde em andamento, ${firstName}.`,
      `Disciplina silenciosa, ${firstName}.`,
    ]
  } else if (h >= 18 && h < 22) {
    pool = [
      `Boa noite, ${firstName}.`,
      `Noite calma, ${firstName}.`,
      `Boa noite, ${firstName}. Feche o dia.`,
    ]
  } else {
    pool = [
      `Noite avançada, ${firstName}.`,
      `Fim de noite, ${firstName}.`,
      `Acordado até tarde, ${firstName}?`,
    ]
  }

  return {
    phrase: pool[seed % pool.length],
    meta: `${clock} · ${weekday}`,
  }
}
