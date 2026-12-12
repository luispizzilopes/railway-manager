// Diálogos sobre o Modal do Cloudscape: foco preso e devolvido, fechamento por Esc e pelo botão de fechar.

import Alert from '@cloudscape-design/components/alert'
import Box from '@cloudscape-design/components/box'
import Button from '@cloudscape-design/components/button'
import CloudscapeModal from '@cloudscape-design/components/modal'
import SpaceBetween from '@/shared/components/SpaceBetween/SpaceBetween'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { ErrorState } from '@/shared/components/States/States'

/** O modal vive enquanto o componente estiver montado; `footer` recebe os botões de ação (à direita). */
export function Modal({
  title,
  onClose,
  children,
  footer,
  size,
}: {
  title: ReactNode
  onClose: () => void
  children: ReactNode
  footer?: ReactNode
  size?: 'small' | 'medium' | 'large' | 'max'
}) {
  const { t } = useTranslation()
  return (
    <CloudscapeModal
      visible
      onDismiss={onClose}
      header={title}
      closeAriaLabel={t('ui.close')}
      size={size}
      footer={
        footer ? (
          <Box float="right">
            <SpaceBetween direction="horizontal" size="xs">
              {footer}
            </SpaceBetween>
          </Box>
        ) : undefined
      }
    >
      {children}
    </CloudscapeModal>
  )
}

export function ConfirmDialog({
  title,
  message,
  confirmLabel,
  busy,
  error,
  onConfirm,
  onClose,
}: {
  title: string
  message: ReactNode
  confirmLabel: string
  /** Mantido por compatibilidade com as telas: a confirmação é sempre o botão primário do modal. */
  danger?: boolean
  busy?: boolean
  error?: string | null
  onConfirm: () => void
  onClose: () => void
}) {
  const { t } = useTranslation()
  return (
    <Modal
      title={title}
      onClose={onClose}
      footer={
        <>
          <Button variant="link" onClick={onClose}>
            {t('ui.cancel')}
          </Button>
          <Button variant="primary" onClick={onConfirm} loading={busy}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      <SpaceBetween size="m">
        <div>{message}</div>
        {error && <Alert type="error">{error}</Alert>}
      </SpaceBetween>
    </Modal>
  )
}

export function ErrorAlert({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  return <ErrorState error={error} onRetry={onRetry} />
}
