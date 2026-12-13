import { afterEach, describe, expect, it } from 'vitest'

import { setLanguage } from '@/shared/i18n'
import { KIND_LABEL, STATE_LABEL, formatCurrency, formatDateTime, formatDays, relativeTime } from './format'

afterEach(() => setLanguage('pt-BR'))

const now = Date.parse('2026-11-18T12:00:00Z')
const fiveMinAgo = new Date(now - 5 * 60_000).toISOString()
const inFiveMin = new Date(now + 5 * 60_000).toISOString()
const inThreeHours = new Date(now + 3 * 3600_000).toISOString()
const inTenDays = new Date(now + 10 * 86_400_000).toISOString()

describe('format', () => {
  it('pt-BR', () => {
    expect(relativeTime(fiveMinAgo, now)).toBe('há 5 min')
    // Datas futuras não viram "agora" (ex.: próxima rotação de segredos).
    expect(relativeTime(inFiveMin, now)).toBe('em 5 min')
    expect(relativeTime(inThreeHours, now)).toBe('em 3 h')
    expect(relativeTime(inTenDays, now)).toBe(formatDateTime(inTenDays))
    expect(relativeTime(new Date(now + 5_000).toISOString(), now)).toBe('agora')
    expect(STATE_LABEL.running).toBe('Ativo')
    expect(formatDays([0, 1, 2, 3, 4])).toBe('Seg–Sex')
    // Intl usa espaço não separável entre o símbolo e o valor.
    expect(formatCurrency(1234.5).replace(/\s/g, ' ')).toBe('US$ 1.234,50')
  })

  it('en', async () => {
    await setLanguage('en')
    expect(relativeTime(fiveMinAgo, now)).toBe('5 min ago')
    expect(relativeTime(inFiveMin, now)).toBe('in 5 min')
    expect(STATE_LABEL.running).toBe('Running')
    expect(KIND_LABEL.stop).toBe('Stop')
    expect(formatDays([0, 1, 2, 3, 4])).toBe('Mon–Fri')
    expect(formatDays([0, 1, 2, 3, 4, 5, 6])).toBe('Every day')
    expect(formatCurrency(1234.5)).toBe('$1,234.50')
  })
})
