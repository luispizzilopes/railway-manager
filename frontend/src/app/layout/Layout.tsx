import AppLayout from '@cloudscape-design/components/app-layout'
import Autosuggest, { type AutosuggestProps } from '@cloudscape-design/components/autosuggest'
import BreadcrumbGroup from '@cloudscape-design/components/breadcrumb-group'
import SideNavigation, { type SideNavigationProps } from '@cloudscape-design/components/side-navigation'
import SplitPanel from '@cloudscape-design/components/split-panel'
import TopNavigation, { type TopNavigationProps } from '@cloudscape-design/components/top-navigation'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Outlet, useLocation, useNavigate } from 'react-router'

import { BreadcrumbTailProvider, useBreadcrumbTailLabel } from '@/app/layout/breadcrumbs'
import type { Mode } from '@/features/auth/lib/mode'
import { roleLabel, useSession } from '@/features/auth/lib/session'
import { Console } from '@/features/console/components/Console'
import { ConsoleProvider, useConsole } from '@/features/console/context/ConsoleProvider'
import type { Role } from '@/shared/api/types'
import { useEnvironment } from '@/shared/hooks/useEnvironment'
import { LANGUAGES, type Language, setLanguage, useLanguage } from '@/shared/i18n'
import { useDensity } from '@/shared/lib/density'
import { useTheme } from '@/shared/lib/theme'
import { NotificationsBar } from '@/shared/notifications/Notifications'
import { PRODUCT_NAME } from '@/shared/lib/brand'

/** Chave do rótulo em `nav.*` no catálogo. */
type NavKey = 'overview' | 'projects' | 'costs' | 'schedules' | 'secrets' | 'history' | 'logs' | 'console' | 'users' | 'settings'
/** Grupo da tela na barra lateral (chave do título em `nav.groups.*`). */
type NavGroup = 'operation' | 'monitoring' | 'admin'
/** `minimum`: papel mínimo para a tela aparecer (o backend recusa os demais com 403). */
type NavItem = { to: string; label: NavKey; group: NavGroup; end?: boolean; minimum?: Role }

const GROUPS: NavGroup[] = ['operation', 'monitoring', 'admin']

const NAV: NavItem[] = [
  { to: '/', label: 'overview', group: 'operation', end: true },
  { to: '/projects', label: 'projects', group: 'operation' },
  { to: '/schedules', label: 'schedules', group: 'operation' },
  { to: '/console', label: 'console', group: 'operation' },
  { to: '/logs', label: 'logs', group: 'monitoring' },
  { to: '/history', label: 'history', group: 'monitoring' },
  { to: '/costs', label: 'costs', group: 'monitoring' },
  { to: '/secrets', label: 'secrets', group: 'admin', minimum: 'admin' },
  { to: '/users', label: 'users', group: 'admin', minimum: 'master' },
  { to: '/settings', label: 'settings', group: 'admin' },
]

function isActive(item: NavItem, pathname: string): boolean {
  return item.end ? pathname === item.to : pathname === item.to || pathname.startsWith(`${item.to}/`)
}

/** Navegação lateral: seções recolhíveis Operação / Acompanhamento / Administração. */
function SideNav({ nav, pathname, onFollow }: { nav: NavItem[]; pathname: string; onFollow: (href: string) => void }) {
  const { t } = useTranslation()
  const items = GROUPS.map((group) => ({ group, items: nav.filter((i) => i.group === group) }))
    .filter((g) => g.items.length > 0)
    .map(
      ({ group, items: groupItems }): SideNavigationProps.Section => ({
        type: 'section',
        text: t(`nav.groups.${group}`),
        defaultExpanded: true,
        items: groupItems.map((i) => ({ type: 'link', text: t(`nav.${i.label}`), href: i.to })),
      }),
    )
  const active = nav.filter((i) => isActive(i, pathname)).sort((a, b) => b.to.length - a.to.length)[0]
  return (
    <SideNavigation
      activeHref={active?.to}
      items={items}
      onFollow={(e) => {
        e.preventDefault()
        onFollow(e.detail.href)
      }}
    />
  )
}

/** Primeiro nível da trilha para a rota atual (ex.: `/projects/3` → Projetos). */
function sectionOf(nav: NavItem[], pathname: string): NavItem | undefined {
  return nav.filter((i) => !i.end && isActive(i, pathname)).sort((a, b) => b.to.length - a.to.length)[0]
}

function Crumbs({ nav, pathname, onFollow }: { nav: NavItem[]; pathname: string; onFollow: (href: string) => void }) {
  const { t } = useTranslation()
  const { t: cs } = useTranslation('cs')
  const tail = useBreadcrumbTailLabel()
  const section = sectionOf(nav, pathname)
  const items = [{ text: cs('breadcrumbs.home'), href: '/' }]
  if (section) {
    const sectionText = t(`nav.${section.label}`)
    items.push({ text: sectionText, href: section.to })
    if (tail) items.push({ text: tail, href: pathname })
  }
  return (
    <BreadcrumbGroup
      items={items}
      ariaLabel={cs('breadcrumbs.label')}
      expandAriaLabel={cs('breadcrumbs.expand')}
      onFollow={(e) => {
        e.preventDefault()
        onFollow(e.detail.href)
      }}
    />
  )
}

type PaletteItem = { id: string; label: string; hint?: string; run: () => void }

/** Barra superior com busca/paleta (Ctrl+K) e menu do usuário. */
function TopBar({
  nav,
  mobile,
  onLogout,
  onMode,
}: {
  nav: NavItem[]
  mobile: boolean
  onLogout: () => void
  onMode?: (mode: Mode) => void
}) {
  const { t } = useTranslation()
  const { t: cs } = useTranslation('cs')
  const navigate = useNavigate()
  const session = useSession()
  const language = useLanguage()
  const { setOpen } = useConsole()
  const { preference, setPreference } = useTheme()
  const { density, setDensity } = useDensity()
  const environment = useEnvironment()
  const [query, setQuery] = useState('')

  const items = useMemo<PaletteItem[]>(() => {
    const list: PaletteItem[] = nav.map((n) => ({ id: n.to, label: t(`nav.${n.label}`), hint: t('layout.goTo'), run: () => navigate(n.to) }))
    if (!mobile) list.push({ id: 'console-panel', label: t('layout.openConsolePanel'), hint: 'Ctrl+`', run: () => setOpen(true) })
    if (onMode && !mobile) list.push({ id: 'cli', label: t('layout.switchToCli'), run: () => onMode('cli') })
    return list
  }, [t, nav, navigate, setOpen, onMode, mobile])

  const options: AutosuggestProps.Option[] = items.map((i) => ({ value: i.id, label: i.label, description: i.hint }))

  const envItem = (name: string | null) => ({
    id: `env:${name ?? ''}`,
    text: name ?? t('environment.all'),
    itemType: 'checkbox' as const,
    checked: environment.name === name,
  })
  const permanent = environment.options.filter((o) => !o.ephemeral)
  const ephemeral = environment.options.filter((o) => o.ephemeral)
  const envText = environment.name ?? t('environment.all')

  const utilities: TopNavigationProps.Utility[] = [
    {
      type: 'menu-dropdown',
      text: t('environment.current', { name: envText }),
      title: t('environment.label'),
      ariaLabel: t('environment.menu', { name: envText }),
      items: [
        envItem(null),
        ...permanent.map((o) => envItem(o.name)),
        ...(ephemeral.length > 0 ? [{ id: 'env-ephemeral', text: t('environment.ephemeral'), items: ephemeral.map((o) => envItem(o.name)) }] : []),
      ],
      onItemClick: (e) => {
        if (e.detail.id.startsWith('env:')) environment.setEnvironment(e.detail.id.slice(4) || null)
      },
    },
    {
      type: 'menu-dropdown',
      text: cs('topNav.services'),
      ariaLabel: cs('topNav.services'),
      items: GROUPS.map((group) => ({
        id: `group:${group}`,
        text: t(`nav.groups.${group}`),
        items: nav.filter((n) => n.group === group).map((n) => ({ id: `go:${n.to}`, text: t(`nav.${n.label}`) })),
      })).filter((g) => g.items.length > 0),
      onItemClick: (e) => {
        if (e.detail.id.startsWith('go:')) navigate(e.detail.id.slice(3))
      },
    },
    {
      type: 'menu-dropdown',
      text: session.username ?? cs('topNav.user'),
      description: session.role ? roleLabel(session.role) : undefined,
      iconName: 'user-profile',
      ariaLabel: cs('topNav.user'),
      items: [
        {
          id: 'language',
          text: cs('topNav.language'),
          items: LANGUAGES.map((l) => ({ id: `language:${l}`, text: t(`language.${l}`), itemType: 'checkbox' as const, checked: language === l })),
        },
        {
          id: 'theme',
          text: cs('topNav.theme'),
          items: [
            { id: 'theme:system', text: cs('topNav.themeSystem'), itemType: 'checkbox' as const, checked: preference === 'system' },
            { id: 'theme:light', text: cs('topNav.themeLight'), itemType: 'checkbox' as const, checked: preference === 'light' },
            { id: 'theme:dark', text: cs('topNav.themeDark'), itemType: 'checkbox' as const, checked: preference === 'dark' },
          ],
        },
        {
          id: 'density',
          text: cs('topNav.density'),
          items: [
            { id: 'density:comfortable', text: cs('topNav.densityComfortable'), itemType: 'checkbox' as const, checked: density === 'comfortable' },
            { id: 'density:compact', text: cs('topNav.densityCompact'), itemType: 'checkbox' as const, checked: density === 'compact' },
          ],
        },
        ...(onMode && !mobile ? [{ id: 'cli', text: t('layout.switchToCli') }] : []),
        { id: 'logout', text: t('layout.logout') },
      ],
      onItemClick: (e) => {
        const [kind, value] = e.detail.id.split(':')
        if (kind === 'language') void setLanguage(value as Language)
        else if (kind === 'theme') setPreference(value as 'system' | 'light' | 'dark')
        else if (kind === 'density') setDensity(value as 'comfortable' | 'compact')
        else if (kind === 'cli') onMode?.('cli')
        else if (kind === 'logout') onLogout()
      },
    },
  ]

  return (
    <TopNavigation
      identity={{
        title: PRODUCT_NAME,
        href: '/',
        onFollow: (e) => {
          e.preventDefault()
          navigate('/')
        },
      }}
      search={
        <Autosuggest
          value={query}
          options={options}
          ariaLabel={cs('topNav.search')}
          placeholder={cs('topNav.searchPlaceholder')}
          empty={cs('topNav.searchEmpty')}
          enteredTextLabel={(value) => value}
          onChange={(e) => setQuery(e.detail.value)}
          onSelect={(e) => {
            const item = items.find((i) => i.id === e.detail.value)
            setQuery('')
            item?.run()
          }}
        />
      }
      utilities={utilities}
      i18nStrings={{
        searchIconAriaLabel: cs('topNav.searchIcon'),
        searchDismissIconAriaLabel: cs('topNav.searchDismiss'),
        overflowMenuTriggerText: cs('topNav.overflow'),
        overflowMenuTitleText: cs('topNav.overflowTitle'),
        overflowMenuBackIconAriaLabel: cs('topNav.overflowBack'),
        overflowMenuDismissIconAriaLabel: cs('topNav.overflowDismiss'),
      }}
    />
  )
}

/** Painel do console aberto por atalho em qualquer tela (exceto na própria página), no painel inferior. */
function ConsoleSplitPanel() {
  const { t } = useTranslation()
  const { t: cs } = useTranslation('cs')
  const { setOpen } = useConsole()
  return (
    <SplitPanel header={t('nav.console')} closeBehavior="hide" i18nStrings={{
      preferencesTitle: cs('appLayout.splitPanel'),
      preferencesPositionLabel: cs('appLayout.splitPanel'),
      preferencesPositionDescription: cs('appLayout.splitPanel'),
      preferencesPositionSide: cs('appLayout.splitPanel'),
      preferencesPositionBottom: cs('appLayout.splitPanel'),
      preferencesConfirm: cs('table.confirm'),
      preferencesCancel: cs('table.cancel'),
      closeButtonAriaLabel: cs('appLayout.splitPanelClose'),
      openButtonAriaLabel: cs('appLayout.splitPanelToggle'),
      resizeHandleAriaLabel: cs('appLayout.splitPanel'),
    }}>
      <Console variant="panel" onClose={() => setOpen(false)} />
    </SplitPanel>
  )
}

function Shell({ onLogout, onMode, mobile }: { onLogout: () => void; onMode?: (mode: Mode) => void; mobile: boolean }) {
  const { t } = useTranslation()
  const { t: cs } = useTranslation('cs')
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const session = useSession()
  const { open: consoleOpen, setOpen: setConsoleOpen } = useConsole()
  const [navOpen, setNavOpen] = useState(!mobile)
  const nav = NAV.filter((item) => (!mobile || item.to !== '/console') && (!item.minimum || session.can(item.minimum)))
  const showConsolePanel = !mobile && pathname !== '/console'

  // Ctrl+K leva o foco à busca (na página do console ele leva o foco à linha de comando).
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && pathname !== '/console') {
        e.preventDefault()
        // O TopNavigation pode montar a busca em mais de um ponto, então o foco vai direto ao campo visível.
        document.querySelector<HTMLInputElement>('#top-nav input[role="combobox"]')?.focus()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [pathname])

  return (
    <>
      <div id="top-nav">
        {/* Exceção de layout (design.md): o TopNavigation centraliza a busca; aqui ela fica ao lado da marca. */}
        <style>{`#top-nav { position: sticky; top: 0; z-index: 1002; } #top-nav [class*="awsui_search_"]:not([class*="awsui_search-expanded_"]) { margin-inline: 16px auto; }`}</style>
        <TopBar nav={nav} mobile={mobile} onLogout={onLogout} onMode={onMode} />
      </div>
      <AppLayout
        headerSelector="#top-nav"
        navigation={<SideNav nav={nav} pathname={pathname} onFollow={(href) => navigate(href)} />}
        maxContentWidth={Number.MAX_VALUE}
        navigationOpen={navOpen}
        onNavigationChange={(e) => setNavOpen(e.detail.open)}
        toolsHide
        breadcrumbs={<Crumbs nav={nav} pathname={pathname} onFollow={(href) => navigate(href)} />}
        notifications={<NotificationsBar />}
        splitPanel={showConsolePanel ? <ConsoleSplitPanel /> : undefined}
        splitPanelOpen={showConsolePanel && consoleOpen}
        onSplitPanelToggle={(e) => setConsoleOpen(e.detail.open)}
        ariaLabels={{
          navigation: cs('appLayout.navigation'),
          navigationToggle: cs('appLayout.navigationToggle'),
          navigationClose: cs('appLayout.navigationClose'),
          notifications: t('ui.toasts'),
        }}
        content={<Outlet />}
      />
    </>
  )
}

export function Layout({
  onLogout,
  onMode,
  mobile = false,
}: {
  onLogout: () => void
  onMode?: (mode: Mode) => void
  mobile?: boolean
}) {
  return (
    <ConsoleProvider onLogout={onLogout} mode="ui" onMode={onMode}>
      <BreadcrumbTailProvider>
        <Shell onLogout={onLogout} onMode={onMode} mobile={mobile} />
      </BreadcrumbTailProvider>
    </ConsoleProvider>
  )
}
