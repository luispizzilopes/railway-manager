import { afterEach, describe, expect, it, vi } from 'vitest'

import { applyStoredDensity, readDensity, writeDensity } from './density'
import { applyTheme, readTheme, resolveTheme, writeTheme } from './theme'

function systemPrefersDark(dark: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: dark && query.includes('dark'),
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }))
}

const isDark = () => document.body.classList.contains('awsui-dark-mode')
const isCompact = () => document.body.classList.contains('awsui-compact-mode')

afterEach(() => {
  vi.unstubAllGlobals()
  document.body.classList.remove('awsui-dark-mode', 'awsui-compact-mode')
})

describe('tema', () => {
  it('segue o sistema quando não há escolha manual', () => {
    systemPrefersDark(false)
    expect(readTheme()).toBe('system')
    expect(applyTheme()).toBe('light')
    expect(isDark()).toBe(false)
    systemPrefersDark(true)
    expect(applyTheme()).toBe('dark')
    expect(isDark()).toBe(true)
  })

  it('a escolha manual vence o sistema e persiste', () => {
    systemPrefersDark(false)
    writeTheme('dark')
    expect(isDark()).toBe(true)
    expect(readTheme()).toBe('dark')
    expect(resolveTheme(readTheme())).toBe('dark')
    writeTheme('system')
    expect(readTheme()).toBe('system')
    expect(isDark()).toBe(false)
  })
})

describe('densidade', () => {
  it('começa confortável e a escolha compacta persiste', () => {
    expect(readDensity()).toBe('comfortable')
    writeDensity('compact')
    expect(isCompact()).toBe(true)
    expect(readDensity()).toBe('compact')
    document.body.classList.remove('awsui-compact-mode')
    applyStoredDensity()
    expect(isCompact()).toBe(true)
    writeDensity('comfortable')
    expect(isCompact()).toBe(false)
    expect(readDensity()).toBe('comfortable')
  })
})
