import Box from '@cloudscape-design/components/box'
import StatusIndicator, { type StatusIndicatorProps } from '@cloudscape-design/components/status-indicator'
import { useTranslation } from 'react-i18next'

import type { Freshness, ObservedState } from '@/shared/api/types'
import { STATE_LABEL, formatDateTime, relativeTime } from '@/shared/lib/format'

// Cada estado tem tipo (cor e ícone) próprio e o texto traduzido: nunca só cor.
const TYPES: Record<ObservedState, StatusIndicatorProps.Type> = {
  running: 'success',
  sleeping: 'pending',
  stopped: 'stopped',
  transitioning: 'in-progress',
  failed: 'error',
  awaiting_approval: 'warning',
  unknown: 'info',
}

/** Estado do serviço ou do deploy: ícone + texto + cor. `data-freshness` acompanha o texto para leitura e testes. */
export function ServiceStatus({ state, freshness }: { state: ObservedState; freshness?: Freshness }) {
  return (
    <span data-freshness={freshness ?? 'fresh'} data-state={state}>
      <StatusIndicator type={TYPES[state]}>{STATE_LABEL[state]}</StatusIndicator>
    </span>
  )
}

/** Horário da leitura com o frescor explícito em texto (não só cor). */
export function FreshnessNote({
  freshness,
  observedAt,
  error,
}: {
  freshness: Freshness
  observedAt: string | null
  error?: string | null
}) {
  const { t } = useTranslation()
  const when = observedAt ? relativeTime(observedAt) : t('freshness.noReading')
  const title = observedAt ? t('freshness.lastRead', { when: formatDateTime(observedAt) }) : undefined
  if (freshness === 'unavailable') {
    return (
      <Box variant="small" color="text-status-error">
        <span title={error ?? title}>{t('freshness.unavailable', { when })}</span>
      </Box>
    )
  }
  if (freshness === 'stale') {
    return (
      <Box variant="small" color="text-status-warning">
        <span title={title}>{t('freshness.stale', { when })}</span>
      </Box>
    )
  }
  return (
    <Box variant="small" color="text-body-secondary">
      <span title={title}>{t('freshness.read', { when })}</span>
    </Box>
  )
}
