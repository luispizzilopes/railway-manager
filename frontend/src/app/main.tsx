import '@cloudscape-design/global-styles/index.css'

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router'

import { App } from './App'
import { ApiError } from '@/shared/api/client'
import { CloudscapeI18n } from '@/shared/i18n/CloudscapeI18n'
import { initI18n } from '@/shared/i18n'
import { applyStoredDensity } from '@/shared/lib/density'
import { applyTheme } from '@/shared/lib/theme'
import { NotificationsProvider } from '@/shared/notifications/Notifications'

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // Erros do cliente (4xx) não melhoram com novas tentativas.
      retry: (count, error) => !(error instanceof ApiError && error.status < 500) && count < 2,
      refetchOnWindowFocus: false,
    },
  },
})

applyTheme()
applyStoredDensity()
initI18n()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <CloudscapeI18n>
          <NotificationsProvider>
            <App />
          </NotificationsProvider>
        </CloudscapeI18n>
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
)
