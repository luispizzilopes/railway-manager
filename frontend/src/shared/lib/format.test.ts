import { afterEach, describe, expect, it } from 'vitest'

import { setLanguage } from '@/shared/i18n'
import { KIND_LABEL, STATE_LABEL, formatCurrency, formatDays, relativeTime } from './format'

afterEach(() => setLanguage('pt-BR'))

const now = Date.parse('2026-11-18T12:00:00Z')
const fiveMinAgo = new Date(now - 5 * 60_000).toISOString()

describe('format', () => {
  it('pt-BR', () => {
    expect(relativeTime(fiveMinAgo, now)).toBe('há 5 min')
    expect(STATE_LABEL.running).toBe('Ativo')
    expect(formatDays([0, 1, 2, 3, 4])).toBe('Seg–Sex')
    // Intl usa espaço não separável entre o símbolo e o valor.
    expect(formatCurrency(1234.5).replace(/\s/g, ' ')).toBe('US$ 1.234,50')
  })

  it('en', async () => {
    await setLanguage('en')
    expect(relativeTime(fiveMinAgo, now)).toBe('5 min ago')
    expect(STATE_LABEL.running).toBe('Running')
    expect(KIND_LABEL.stop).toBe('Stop')
    expect(formatDays([0, 1, 2, 3, 4])).toBe('Mon–Fri')
    expect(formatDays([0, 1, 2, 3, 4, 5, 6])).toBe('Every day')
    expect(formatCurrency(1234.5)).toBe('$1,234.50')
  })
})
