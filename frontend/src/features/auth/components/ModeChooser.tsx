import Box from '@cloudscape-design/components/box'
import Button from '@cloudscape-design/components/button'
import Container from '@cloudscape-design/components/container'
import Header from '@cloudscape-design/components/header'
import SpaceBetween from '@/shared/components/SpaceBetween/SpaceBetween'
import { useTranslation } from 'react-i18next'

import { AuthPage } from '@/features/auth/components/AuthPage'
import type { Mode } from '@/features/auth/lib/mode'

/** Antes do login: interface gráfica ou só linha de comando. A escolha fica salva. */
export function ModeChooser({ onChoose }: { onChoose: (mode: Mode) => void }) {
  const { t } = useTranslation('auth')
  return (
    <AuthPage>
      <Container header={<Header variant="h1" description={t('mode.subtitle')}>{t('mode.title')}</Header>}>
        <SpaceBetween size="l">
          <SpaceBetween size="xxs">
            <Button variant="primary" fullWidth onClick={() => onChoose('ui')}>
              {t('mode.ui')}
            </Button>
            <Box color="text-body-secondary" variant="small">
              {t('mode.uiHint')}
            </Box>
          </SpaceBetween>
          <SpaceBetween size="xxs">
            <Button fullWidth onClick={() => onChoose('cli')}>
              {t('mode.cli')}
            </Button>
            <Box color="text-body-secondary" variant="small">
              {t('mode.cliHint')}
            </Box>
          </SpaceBetween>
        </SpaceBetween>
      </Container>
    </AuthPage>
  )
}
