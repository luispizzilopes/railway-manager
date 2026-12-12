// Estados padrão de telas e tabelas: carregando, vazio (com próxima ação) e erro (com tentar novamente).

import Alert from '@cloudscape-design/components/alert'
import Box from '@cloudscape-design/components/box'
import Button from '@cloudscape-design/components/button'
import SpaceBetween from '@/shared/components/SpaceBetween/SpaceBetween'
import StatusIndicator from '@cloudscape-design/components/status-indicator'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { errorMessage } from '@/shared/i18n/errors'

export function Skeleton({ label }: { lines?: number; label?: string }) {
  const { t } = useTranslation()
  const text = label ?? t('ui.loading')
  return (
    <div role="status" aria-label={text}>
      <StatusIndicator type="loading">{text}</StatusIndicator>
    </div>
  )
}

export function EmptyState({ title, children, action }: { title: ReactNode; children?: ReactNode; action?: ReactNode }) {
  return (
    <Box textAlign="center" color="inherit" padding={{ vertical: 'l' }}>
      <SpaceBetween size="xs">
        <Box variant="strong" color="inherit">
          {title}
        </Box>
        {children && (
          <Box variant="p" color="inherit">
            {children}
          </Box>
        )}
        {action}
      </SpaceBetween>
    </Box>
  )
}

export function ErrorState({ error, onRetry, retrying }: { error: unknown; onRetry?: () => void; retrying?: boolean }) {
  const { t } = useTranslation()
  if (!error) return null
  return (
    <Alert
      type="error"
      action={onRetry ? <Button loading={retrying} onClick={onRetry}>{t('ui.retry')}</Button> : undefined}
    >
      <span role="alert">{errorMessage(error)}</span>
    </Alert>
  )
}
