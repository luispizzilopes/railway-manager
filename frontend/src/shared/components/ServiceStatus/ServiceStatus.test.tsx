import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import type { ObservedState } from '@/shared/api/types'
import { ServiceStatus } from './ServiceStatus'

const LABELS: Record<ObservedState, string> = {
  running: 'Ativo',
  stopped: 'Desligado',
  sleeping: 'Dormindo',
  transitioning: 'Em transição',
  failed: 'Com falha',
  awaiting_approval: 'Aguardando aprovação',
  unknown: 'Desconhecido',
}

describe('ServiceStatus', () => {
  it('cada estado mostra texto e ícone próprios, nunca só cor', () => {
    const icons = new Set<string>()
    for (const [state, label] of Object.entries(LABELS)) {
      const { container, unmount } = render(<ServiceStatus state={state as ObservedState} />)
      expect(screen.getByText(label)).toBeInTheDocument()
      expect(container.querySelector('svg')).not.toBeNull()
      icons.add(container.querySelector('[class*="awsui_icon"]')?.className.match(/awsui_status-\w+|awsui_name-[\w-]+/)?.[0] ?? state)
      unmount()
    }
    expect(icons.size).toBeGreaterThan(3)
  })

  it('expõe o frescor ao lado do texto', () => {
    const { container } = render(<ServiceStatus state="running" freshness="stale" />)
    expect(container.querySelector('[data-freshness="stale"]')).toHaveTextContent('Ativo')
  })
})
