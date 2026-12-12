import Box from '@cloudscape-design/components/box'
import SpaceBetween from '@/shared/components/SpaceBetween/SpaceBetween'
import type { CSSProperties, ReactNode } from 'react'

import { LanguageSwitcher } from '@/shared/components/LanguageSwitcher/LanguageSwitcher'
import { NotificationsBar } from '@/shared/notifications/Notifications'

// Exceção documentada de layout (design.md): centraliza o contêiner na tela e fixa a largura do
// formulário, para que os campos e os botões ocupem a mesma largura.
const screen: CSSProperties = { display: 'flex', justifyContent: 'center', alignItems: 'center', minHeight: '100vh', padding: 16, boxSizing: 'border-box' }
const column: CSSProperties = { width: '100%', maxWidth: 420 }

/** Página sem navegação (login e escolha de modo): contêiner estreito centralizado, idioma disponível. */
export function AuthPage({ children }: { children: ReactNode }) {
  return (
    <div style={screen}>
      <div style={column}>
        <SpaceBetween size="l">
          <NotificationsBar />
          <Box float="right">
            <LanguageSwitcher />
          </Box>
          {children}
        </SpaceBetween>
      </div>
    </div>
  )
}
