// Visual do terminal do console (exceção documentada no design.md): só o que os componentes do
// Cloudscape não cobrem — fonte monoespaçada, rolagem e cores de tom — a partir de tokens.

import {
  colorBackgroundCodeView,
  colorBorderDividerDefault,
  colorTextBodySecondary,
  colorTextStatusError,
  colorTextStatusInfo,
  colorTextStatusSuccess,
  colorTextStatusWarning,
  fontFamilyMonospace,
  fontSizeBodyM,
} from '@cloudscape-design/design-tokens'
import type { CSSProperties } from 'react'

export type ConsoleVariant = 'page' | 'panel' | 'cli'

/** `fill`: altura calculada em tempo de execução para chegar ao fim da janela (página e CLI). */
export const consoleRoot = (variant: ConsoleVariant, fill?: number): CSSProperties => ({
  display: 'flex',
  flexDirection: 'column',
  gap: 8,
  height: variant === 'panel' ? '100%' : fill ? `${fill}px` : variant === 'cli' ? 'calc(100dvh - 240px)' : 'calc(100dvh - 300px)',
  minHeight: 240,
  fontFamily: fontFamilyMonospace,
  fontSize: fontSizeBodyM,
})

export const consoleLog: CSSProperties = {
  flex: 1,
  overflow: 'auto',
  padding: 12,
  background: colorBackgroundCodeView,
  border: `1px solid ${colorBorderDividerDefault}`,
}

export const consoleLine: CSSProperties = { display: 'flex', alignItems: 'center', gap: 8 }

export const consoleInput: CSSProperties = {
  flex: 1,
  fontFamily: fontFamilyMonospace,
  fontSize: fontSizeBodyM,
  padding: '4px 8px',
}

export const consoleBlock: CSSProperties = { margin: '8px 0' }

export const consolePre: CSSProperties = { margin: 0, whiteSpace: 'pre-wrap', fontFamily: fontFamilyMonospace }

export const tone = (name: string | undefined): CSSProperties => {
  switch (name) {
    case 'error':
      return { color: colorTextStatusError }
    case 'warn':
      return { color: colorTextStatusWarning }
    case 'success':
      return { color: colorTextStatusSuccess }
    case 'info':
      return { color: colorTextStatusInfo }
    case 'muted':
      return { color: colorTextBodySecondary }
    default:
      return {}
  }
}
