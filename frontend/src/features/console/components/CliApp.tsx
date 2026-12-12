// Modo "somente linha de comando": o console em tela cheia também é a tela de login.

import Box from '@cloudscape-design/components/box'
import Button from '@cloudscape-design/components/button'
import Container from '@cloudscape-design/components/container'
import Header from '@cloudscape-design/components/header'
import { useEffect, useMemo, useRef } from 'react'
import { useTranslation } from 'react-i18next'

import { NotificationsBar } from '@/shared/notifications/Notifications'
import { Console } from './Console'
import { ConsoleProvider, useConsole } from '@/features/console/context/ConsoleProvider'
import { COMMANDS } from '@/features/console/commands'
import { requireLogin } from '@/features/console/commands/session'
import type { Mode } from '@/features/auth/lib/mode'
import { PRODUCT_NAME } from '@/shared/lib/brand'

/** Ao abrir sem sessão, já pede a senha. */
function AutoLogin({ authenticated }: { authenticated: boolean }) {
  const { run } = useConsole()
  const started = useRef(false)
  useEffect(() => {
    if (authenticated || started.current) return
    started.current = true
    void run('login')
  }, [authenticated, run])
  return null
}

export function CliApp({
  authenticated,
  onLogin,
  onLogout,
  onMode,
}: {
  authenticated: boolean
  onLogin: () => Promise<void>
  onLogout: () => Promise<void>
  onMode: (mode: Mode) => void
}) {
  const { t } = useTranslation('console')
  const commands = useMemo(() => (authenticated ? COMMANDS : requireLogin(COMMANDS)), [authenticated])
  return (
    <Box padding="l">
      <NotificationsBar />
      <Container
        header={
          <Header
            variant="h1"
            description={t('m.ui.cliLabel', { status: authenticated ? t('m.ui.authenticated') : t('m.ui.notAuthenticated') })}
            actions={<Button onClick={() => onMode('ui')}>{t('m.ui.graphical')}</Button>}
          >
            {PRODUCT_NAME}
          </Header>
        }
      >
        <ConsoleProvider
          onLogout={onLogout}
          onLogin={onLogin}
          authenticated={authenticated}
          commands={commands}
          mode="cli"
          onMode={onMode}
        >
          <AutoLogin authenticated={authenticated} />
          <Console
            variant="cli"
            prefetch={authenticated}
            welcome={<Box color="text-body-secondary">{authenticated ? t('m.ui.cliWelcomeIn') : t('m.ui.cliWelcomeOut')}</Box>}
          />
        </ConsoleProvider>
      </Container>
    </Box>
  )
}
