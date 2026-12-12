import Box from '@cloudscape-design/components/box'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Suspense, lazy, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Navigate, Route, Routes } from 'react-router'

import { UNAUTHORIZED_EVENT, api } from '@/shared/api/client'
import { type Mode, readMode, writeMode } from '@/features/auth/lib/mode'
import { useIsMobile } from '@/shared/lib/mobile'
import { CliApp } from '@/features/console/components/CliApp'
import { Dashboard } from '@/features/dashboard/components/Dashboard'
import { Skeleton } from '@/shared/components/States/States'
import { Layout } from '@/app/layout/Layout'
import { Login } from '@/features/auth/components/Login'
import { ModeChooser } from '@/features/auth/components/ModeChooser'
import { Projects } from '@/features/projects/components/Projects'

// Telas pesadas carregam sob demanda (o painel e a lista de projetos entram no pacote inicial).
const Costs = lazy(() => import('@/features/costs/components/Costs').then((m) => ({ default: m.Costs })))
const SecretSource = lazy(() => import('@/features/secrets/components/SecretSource').then((m) => ({ default: m.SecretSource })))
const ProjectSecrets = lazy(() => import('@/features/secrets/components/Secrets').then((m) => ({ default: m.ProjectSecrets })))
const Secrets = lazy(() => import('@/features/secrets/components/Secrets').then((m) => ({ default: m.Secrets })))
const History = lazy(() => import('@/features/history/components/History').then((m) => ({ default: m.History })))
const Logs = lazy(() => import('@/features/logs/components/Logs').then((m) => ({ default: m.Logs })))
const ProjectDetail = lazy(() => import('@/features/projects/components/ProjectDetail').then((m) => ({ default: m.ProjectDetail })))
const Schedules = lazy(() => import('@/features/schedules/components/Schedules').then((m) => ({ default: m.Schedules })))
const Settings = lazy(() => import('@/features/settings/components/Settings').then((m) => ({ default: m.Settings })))
const Users = lazy(() => import('@/features/users/components/Users').then((m) => ({ default: m.Users })))
const ConsolePage = lazy(() => import('@/features/console/components/ConsolePage').then((m) => ({ default: m.ConsolePage })))

export function App() {
  // Assina o idioma: trocar de idioma re-renderiza a árvore inteira sem remontá-la.
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const session = useQuery({ queryKey: ['session'], queryFn: api.session, retry: false, staleTime: Infinity })
  const mobile = useIsMobile()
  const [storedMode, setModeState] = useState<Mode | null>(readMode)
  // No celular só existe a interface gráfica, sem escolha de modo.
  const mode: Mode | null = mobile ? 'ui' : storedMode

  useEffect(() => {
    const expired = () => queryClient.setQueryData(['session'], null)
    window.addEventListener(UNAUTHORIZED_EVENT, expired)
    return () => window.removeEventListener(UNAUTHORIZED_EVENT, expired)
  }, [queryClient])

  function setMode(next: Mode) {
    writeMode(next)
    setModeState(next)
  }

  async function afterLogin() {
    // Descarta dados de outra sessão, mas mantém a consulta de sessão para relê-la.
    queryClient.removeQueries({ predicate: (q) => q.queryKey[0] !== 'session' })
    await queryClient.refetchQueries({ queryKey: ['session'] })
  }

  async function logout() {
    await api.logout().catch(() => undefined)
    // `clear()` removeria a consulta observada pelo App e a tela não mudaria.
    queryClient.removeQueries({ predicate: (q) => q.queryKey[0] !== 'session' })
    queryClient.setQueryData(['session'], null)
  }

  if (session.isPending) return null
  const authenticated = Boolean(session.data)
  // A escolha vem antes do login; com sessão e sem escolha, vale a interface gráfica.
  if (!authenticated && mode === null) return <ModeChooser onChoose={setMode} />
  if (mode === 'cli') {
    return <CliApp authenticated={authenticated} onLogin={afterLogin} onLogout={logout} onMode={setMode} />
  }
  if (!authenticated) return <Login onLogin={() => void afterLogin()} onCli={mobile ? undefined : () => setMode('cli')} />

  return (
    <Suspense fallback={<Skeleton />}>
    <Routes>
      <Route element={<Layout onLogout={logout} onMode={mobile ? undefined : setMode} mobile={mobile} />}>
        <Route index element={<Dashboard />} />
        <Route path="projects" element={<Projects />} />
        <Route path="projects/:id" element={<ProjectDetail />} />
        <Route path="costs" element={<Costs />} />
        <Route path="logs" element={<Logs />} />
        <Route path="schedules" element={<Schedules />} />
        <Route path="secrets" element={<Secrets />} />
        <Route path="secrets/projects/:projectId" element={<ProjectSecrets />} />
        <Route path="secrets/:id" element={<SecretSource />} />
        <Route path="history" element={<History />} />
        <Route path="console" element={mobile ? <Navigate to="/" replace /> : <ConsolePage />} />
        <Route path="users" element={<Users />} />
        <Route path="settings" element={<Settings />} />
        <Route path="*" element={<Box color="text-body-secondary">{t('layout.notFound')}</Box>} />
      </Route>
    </Routes>
    </Suspense>
  )
}
