// Única parte do visual dos logs que os componentes do Cloudscape não cobrem (exceção documentada
// no design.md): fonte monoespaçada, rolagem e quebra de linha, tudo a partir de tokens do design system.

import {
  colorBackgroundCodeView,
  colorBorderDividerDefault,
  colorTextBodySecondary,
  colorTextStatusError,
  colorTextStatusWarning,
  fontFamilyMonospace,
  fontSizeBodyS,
} from '@cloudscape-design/design-tokens'
import type { CSSProperties } from 'react'

import type { LogSeverity } from '@/shared/api/types'

export const logBox: CSSProperties = {
  maxHeight: 480,
  overflow: 'auto',
  background: colorBackgroundCodeView,
  border: `1px solid ${colorBorderDividerDefault}`,
  fontFamily: fontFamilyMonospace,
  fontSize: fontSizeBodyS,
}

export const logList: CSSProperties = { listStyle: 'none', margin: 0, padding: 0 }

export const logRow: CSSProperties = { display: 'flex', gap: 12, padding: '2px 8px' }

export const logTime: CSSProperties = { color: colorTextBodySecondary, flex: 'none' }

export const logSeverityStyle = (level: LogSeverity | null | undefined): CSSProperties => ({
  flex: 'none',
  minWidth: 56,
  color: level === 'error' ? colorTextStatusError : level === 'warn' ? colorTextStatusWarning : colorTextBodySecondary,
})

export const logMessage = (wrap: boolean): CSSProperties => ({
  whiteSpace: wrap ? 'pre-wrap' : 'pre',
  wordBreak: wrap ? 'break-word' : 'normal',
  minWidth: 0,
})
