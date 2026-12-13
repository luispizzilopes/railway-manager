import Alert from '@cloudscape-design/components/alert'
import Box from '@cloudscape-design/components/box'
import Button from '@cloudscape-design/components/button'
import Checkbox from '@cloudscape-design/components/checkbox'
import ColumnLayout from '@cloudscape-design/components/column-layout'
import Container from '@cloudscape-design/components/container'
import ContentLayout from '@cloudscape-design/components/content-layout'
import Header from '@cloudscape-design/components/header'
import Input from '@cloudscape-design/components/input'
import ProgressBar from '@cloudscape-design/components/progress-bar'
import Select from '@cloudscape-design/components/select'
import SpaceBetween from '@/shared/components/SpaceBetween/SpaceBetween'
import StatusIndicator from '@cloudscape-design/components/status-indicator'
import Table from '@cloudscape-design/components/table'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router'

import { api } from '@/shared/api/client'
import type { Dashboard as DashboardData, InstanceCard, ObservedState, PowerKind, PowerTarget } from '@/shared/api/types'
import { OperationFlow } from '@/shared/components/OperationFlow/OperationFlow'
import { ProjectDomains } from '@/shared/components/ProjectDomains/ProjectDomains'
import { RouterLink } from '@/shared/components/RouterLink/RouterLink'
import { FreshnessNote, ServiceStatus } from '@/shared/components/ServiceStatus/ServiceStatus'
import { EmptyState, ErrorState, Skeleton } from '@/shared/components/States/States'
import { i18n } from '@/shared/i18n'
import { useEnvironment } from '@/shared/hooks/useEnvironment'
import { useFeedbackMutation } from '@/shared/hooks/useFeedbackMutation'
import { KIND_LABEL, STATE_LABEL, STATUS_LABEL, formatDateTime, formatTime, relativeTime } from '@/shared/lib/format'
import { useSession } from '@/features/auth/lib/session'

/** Intervalo da atualização automática enquanto a tela está aberta. */
export const AUTO_REFRESH_MS = 60_000

type Flow = { kind: PowerKind; target: PowerTarget; title: string; confirm: boolean }
type Project = DashboardData['projects'][number]


/** Texto do alerta no idioma ativo; códigos com dados específicos usam a mensagem do backend. */
function alertText(alert: DashboardData['alerts'][number], pausedUntil: string | null | undefined): string {
  switch (alert.code) {
    case 'no_credential':
    case 'credential_invalid':
    case 'credential_undecipherable':
      return i18n.t(`dashboard:alerts.${alert.code}`)
    case 'rate_limited':
      return pausedUntil ? i18n.t('dashboard:alerts.rate_limited', { until: formatDateTime(pausedUntil) }) : alert.message
    default:
      return alert.message
  }
}

type Attention = { card: InstanceCard; project: Project['project']; environment: string; reason: 'notFound' | 'failed' | 'awaiting_approval' | 'unavailable' | 'stale' }

/** Serviços que exigem atenção, com o motivo em texto. */
function attentionItems(projects: Project[]): Attention[] {
  const items: Attention[] = []
  for (const { project, environments } of projects) {
    for (const { environment, instances } of environments) {
      for (const card of instances) {
        const reason = card.not_found
          ? 'notFound'
          : card.state === 'failed'
            ? 'failed'
            : card.state === 'awaiting_approval'
              ? 'awaiting_approval'
              : card.freshness === 'unavailable'
                ? 'unavailable'
                : card.freshness === 'stale'
                  ? 'stale'
                  : null
        if (reason) items.push({ card, project, environment: environment.name, reason })
      }
    }
  }
  return items
}

/** Contagens do painel recalculadas para os serviços do ambiente selecionado (mesma regra do backend). */
function scopedIndicators(projects: Project[]): DashboardData['indicators'] {
  const i = { projects: projects.length, instances: 0, running: 0, sleeping: 0, stopped: 0, failed: 0, other: 0 }
  for (const card of projects.flatMap((p) => p.environments.flatMap((e) => e.instances))) {
    i.instances += 1
    if (card.state === 'running') i.running += 1
    else if (card.state === 'sleeping') {
      i.running += 1
      i.sleeping += 1
    } else if (card.state === 'stopped') i.stopped += 1
    else if (card.state === 'failed') i.failed += 1
    else i.other += 1
  }
  return i
}

/** Só os ambientes com o nome selecionado; projetos sem serviços continuam (para importar). */
function scopeProjects(projects: Project[], matches: (name: string) => boolean): Project[] {
  return projects
    .map((p) => ({ ...p, environments: p.environments.filter(({ environment }) => matches(environment.name)) }))
    .filter((p, i) => p.environments.length > 0 || projects[i].environments.length === 0)
}

function countStates(cards: InstanceCard[]) {
  return cards.filter((c) => c.state === 'running' || c.state === 'sleeping').length
}

/** Resumo de saúde: frase curta, proporção em operação e as contagens do painel. */
function Summary({ indicators: i }: { indicators: DashboardData['indicators'] }) {
  const { t } = useTranslation('dashboard')
  const pct = i.instances > 0 ? Math.round((i.running / i.instances) * 100) : null
  const headline =
    i.instances === 0
      ? t('summary.none')
      : i.failed > 0
        ? t('summary.failed', { count: i.failed })
        : t('summary.operating', { running: i.running, total: i.instances })
  const stats = [
    { id: 'projects', label: t('stats.projects'), value: i.projects },
    { id: 'monitored', label: t('stats.monitored'), value: i.instances },
    { id: 'active', label: t('stats.active'), value: i.running - i.sleeping, note: i.sleeping ? t('summary.sleepingNote', { count: i.sleeping }) : undefined },
    { id: 'stopped', label: t('stats.stopped'), value: i.stopped },
    { id: 'failed', label: t('stats.failed'), value: i.failed },
    { id: 'other', label: t('stats.other'), value: i.other },
  ]
  return (
    <section aria-label={t('summary.label')} data-testid="health-panel">
      <Container header={<Header variant="h2" description={pct !== null ? `${pct}% ${t('summary.pctOperating')}` : undefined}>{headline}</Header>}>
        <SpaceBetween size="l">
          {pct !== null && <ProgressBar value={pct} status={i.failed > 0 ? 'error' : 'in-progress'} label={t('summary.activeOrSleeping')} />}
          <ColumnLayout columns={6} variant="text-grid">
            {stats.map((s) => (
              <div key={s.id} data-testid={`stat-${s.id}`}>
                <Box variant="awsui-key-label">{s.label}</Box>
                <Box variant="awsui-value-large" display="block">{s.value}</Box>
                {s.note && (
                  <Box variant="small" color="text-body-secondary" display="block">
                    {s.note}
                  </Box>
                )}
              </div>
            ))}
          </ColumnLayout>
        </SpaceBetween>
      </Container>
    </section>
  )
}

function AttentionPanel({
  items,
  ready,
  canOperate,
  onStart,
}: {
  items: Attention[]
  ready: boolean
  canOperate: boolean
  onStart: (a: Attention) => void
}) {
  const { t } = useTranslation('dashboard')
  if (items.length === 0) {
    return (
      // Sem margem própria: o espaçamento entre blocos já vem do SpaceBetween da página.
      <Box>
        <StatusIndicator type="success">{t('attention.none')}</StatusIndicator>
      </Box>
    )
  }
  return (
    <section aria-label={t('attention.title')}>
      <Table
        variant="container"
        ariaLabels={{ tableLabel: t('attention.title') }}
        header={<Header variant="h2" counter={`(${items.length})`}>{t('attention.title')}</Header>}
        items={items}
        trackBy={(a) => a.card.id}
        columnDefinitions={[
          { id: 'state', header: t('table.state'), cell: (a) => <ServiceStatus state={a.card.state} freshness={a.card.freshness} /> },
          { id: 'service', header: t('table.service'), cell: (a) => a.card.service_name },
          {
            id: 'where',
            header: t('filters.project'),
            cell: (a) => `${a.project.display_name ?? a.project.name} · ${a.environment} · ${t(`attention.${a.reason}`)}`,
          },
          {
            id: 'action',
            header: <span>{t('table.actions')}</span>,
            cell: (a) =>
              canOperate && a.card.state === 'failed' && !a.card.not_found && !a.card.busy ? (
                <Button disabled={!ready} onClick={() => onStart(a)}>
                  {t('attention.start')}
                </Button>
              ) : (
                <RouterLink to={`/projects/${a.project.id}`}>{t('attention.viewProject')}</RouterLink>
              ),
          },
        ]}
      />
    </section>
  )
}

const STATE_FILTERS: ObservedState[] = ['running', 'sleeping', 'stopped', 'transitioning', 'failed', 'awaiting_approval', 'unknown']

export function Dashboard() {
  const { t } = useTranslation('dashboard')
  const queryClient = useQueryClient()
  const canOperate = useSession().can('operator')
  const [flow, setFlow] = useState<Flow | null>(null)
  const [selected, setSelected] = useState<string[]>([])
  const [params, setParams] = useSearchParams()
  const query = params.get('q') ?? ''
  const stateFilter = params.get('estado') ?? ''
  const projectFilter = params.get('projeto') ?? ''
  const environment = useEnvironment()
  const filtering = Boolean(query || stateFilter || projectFilter)

  const dashboard = useQuery({
    queryKey: ['dashboard'],
    queryFn: api.dashboard,
    refetchInterval: AUTO_REFRESH_MS,
  })
  // Atualização automática relê o Railway, respeitando o rate limit: pausa quando esgotado.
  const paused = Boolean(dashboard.data?.rate_limit.paused_until)
  const ready = dashboard.data?.integration_ready ?? false
  useQuery({
    queryKey: ['auto-refresh'],
    queryFn: async () => {
      await api.refresh()
      await queryClient.invalidateQueries({ queryKey: ['dashboard'] })
      return Date.now()
    },
    enabled: ready && !paused && canOperate,
    refetchInterval: AUTO_REFRESH_MS,
    refetchOnWindowFocus: false,
  })
  const refresh = useFeedbackMutation({
    mutationFn: api.refresh,
    success: t('refreshed'),
    invalidate: [['dashboard']],
  })

  const data = dashboard.data
  const toggle = (id: string) => setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]))

  function setFilter(key: string, value: string) {
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        if (value) next.set(key, value)
        else next.delete(key)
        return next
      },
      { replace: true },
    )
  }

  // Tudo na tela (atenção, resumo, cartões, ações) parte só do ambiente selecionado no cabeçalho.
  const scoped = useMemo(() => (data ? scopeProjects(data.projects, environment.matches) : []), [data, environment.matches])
  // As contagens do backend cobrem todos os ambientes: só são recalculadas quando a seleção deixa algum de fora.
  const indicators = useMemo(() => {
    const narrowed = data?.projects.some((p) => p.environments.some((e) => !environment.matches(e.environment.name)))
    return narrowed ? scopedIndicators(scoped) : data?.indicators
  }, [data, scoped, environment])
  const attention = useMemo(() => attentionItems(scoped), [scoped])
  // ID (por projeto) do ambiente selecionado, independente dos filtros de busca.
  const scopedEnvId = useMemo(() => new Map(scoped.map((p) => [p.project.id, p.environments[0]?.environment.id])), [scoped])
  // Seleção de outro ambiente não vale aqui: só os projetos visíveis entram nas ações em lote.
  const chosen = selected.filter((id) => scopedEnvId.has(id))

  // Filtros: mantém só projetos, ambientes e serviços que correspondem.
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    return scoped
      .filter(({ project }) => !projectFilter || project.id === projectFilter)
      .map((p) => ({
        ...p,
        environments: p.environments
          .map((e) => ({
            ...e,
            instances: e.instances.filter(
              (c) => (!q || c.service_name.toLowerCase().includes(q)) && (!stateFilter || c.state === stateFilter),
            ),
          }))
          .filter((e) => !filtering || e.instances.length > 0),
      }))
      .filter((p) => !filtering || p.environments.length > 0)
  }, [scoped, query, stateFilter, projectFilter, filtering])

  const matches = visible.reduce((n, p) => n + p.environments.reduce((m, e) => m + e.instances.length, 0), 0)
  const opt = (value: string, label: string) => ({ value, label })
  const stateOptions = [opt('', t('filters.allStates')), ...STATE_FILTERS.map((st) => opt(st, STATE_LABEL[st]))]
  const projectOptions = [opt('', t('filters.allProjects')), ...scoped.map(({ project }) => opt(project.id, project.display_name ?? project.name))]

  return (
    <ContentLayout
      header={
        <Header
          variant="h1"
          description={
            data ? (
              <span>
                <StatusIndicator type={paused ? 'warning' : 'success'}>
                  {t('live.updated', { mode: paused ? t('live.paused') : t('live.auto'), when: relativeTime(data.generated_at) })}
                </StatusIndicator>
                {data.rate_limit.remaining != null && data.rate_limit.limit != null && (
                  <Box variant="small" color="text-body-secondary">
                    {t('live.quota', { remaining: data.rate_limit.remaining, limit: data.rate_limit.limit })}
                  </Box>
                )}
              </span>
            ) : (
              t('loading')
            )
          }
          actions={
            <SpaceBetween direction="horizontal" size="xs">
              {canOperate && chosen.length > 0 && (
                <>
                  <Box color="text-body-secondary">{t('selected', { count: chosen.length })}</Box>
                  {(['start', 'stop'] as const).map((kind) => (
                    <Button
                      key={kind}
                      disabled={!ready}
                      onClick={() =>
                        setFlow({
                          kind,
                          target: { type: 'batch', project_ids: chosen, environment_name: environment.name },
                          title: t('kindProjects', { kind: KIND_LABEL[kind] }),
                          confirm: true,
                        })
                      }
                    >
                      {t('kindSelected', { kind: KIND_LABEL[kind] })}
                    </Button>
                  ))}
                </>
              )}
              {canOperate && (
                <Button variant="primary" onClick={() => refresh.mutate()} loading={refresh.isPending} disabled={!ready}>
                  {t('refresh')}
                </Button>
              )}
            </SpaceBetween>
          }
        >
          {t('title')}
        </Header>
      }
    >
      <SpaceBetween size="l">
        <ErrorState error={dashboard.error} onRetry={() => void dashboard.refetch()} retrying={dashboard.isFetching} />
        {data?.alerts.map((a) => (
          <Alert key={a.code + a.message} type={a.code === 'rate_limited' ? 'warning' : 'error'}>
            <span role="alert">
              {alertText(a, data.rate_limit.paused_until)}{' '}
              {(a.code === 'no_credential' || a.code.startsWith('credential')) && <RouterLink to="/settings">{t('alerts.configure')}</RouterLink>}
            </span>
          </Alert>
        ))}

        {dashboard.isPending && <Skeleton label={t('loadingOverview')} />}

        {data && (
          <>
            <AttentionPanel
              items={attention}
              ready={ready}
              canOperate={canOperate}
              onStart={({ card, project, environment }) =>
                setFlow({
                  kind: 'start',
                  target: { type: 'instance', instance_id: card.id },
                  title: t('attention.startTitle', { service: card.service_name, environment, project: project.display_name ?? project.name }),
                  confirm: false,
                })
              }
            />
            {indicators && <Summary indicators={indicators} />}
          </>
        )}

        {data && data.projects.length === 0 && (
          <EmptyState title={t('empty.title')} action={<RouterLink to="/projects" variant="primary">{t('empty.import')}</RouterLink>}>
            {t('empty.body')}
          </EmptyState>
        )}

        {data && scoped.length > 0 && (
          <Container>
            <div role="search">
              <SpaceBetween direction="horizontal" size="xs" alignItems="center">
                <Input
                  type="search"
                  ariaLabel={t('filters.searchLabel')}
                  placeholder={t('filters.searchPlaceholder')}
                  value={query}
                  onChange={(e) => setFilter('q', e.detail.value)}
                />
                <Select
                  ariaLabel={t('filters.state')}
                  selectedOption={stateOptions.find((o) => o.value === stateFilter) ?? stateOptions[0]}
                  options={stateOptions}
                  onChange={(e) => setFilter('estado', e.detail.selectedOption.value ?? '')}
                />
                <Select
                  ariaLabel={t('filters.project')}
                  selectedOption={projectOptions.find((o) => o.value === projectFilter) ?? projectOptions[0]}
                  options={projectOptions}
                  onChange={(e) => setFilter('projeto', e.detail.selectedOption.value ?? '')}
                />
                {filtering && <Button onClick={() => setParams({}, { replace: true })}>{t('filters.clear')}</Button>}
                <span aria-live="polite">{filtering ? t('filters.found', { count: matches }) : t('filters.count', { count: matches })}</span>
              </SpaceBetween>
            </div>
          </Container>
        )}

        {data && data.projects.length > 0 && scoped.length === 0 && (
          <EmptyState title={t('envEmpty.title', { name: environment.name })}>{t('envEmpty.body')}</EmptyState>
        )}

        {data && scoped.length > 0 && filtering && visible.length === 0 && (
          <EmptyState title={t('filters.noneTitle')} action={<Button onClick={() => setParams({}, { replace: true })}>{t('filters.clear')}</Button>}>
            {t('filters.noneBody')}
          </EmptyState>
        )}

        {visible.map(({ project, environments, custom_domains, next_action }) => {
          const name = project.display_name ?? project.name
          const rows = environments.flatMap(({ environment, instances }) => instances.map((card) => ({ card, environment })))
          return (
            <section key={project.id} aria-label={name}>
              <Table
                variant="container"
                ariaLabels={{ tableLabel: t('card.servicesOf', { name }) }}
                items={rows}
                trackBy={(r) => r.card.id}
                empty={
                  <Box color="text-body-secondary">
                    {t('card.noServices')}
                    <RouterLink to={`/projects/${project.id}`}>{t('card.importServices')}</RouterLink>
                  </Box>
                }
                header={
                  <Header
                    variant="h2"
                    description={
                      <SpaceBetween size="xxs">
                        <ProjectDomains domains={custom_domains} />
                        {next_action && (
                          <span data-testid="next-action">
                            {t('card.next', { kind: KIND_LABEL[next_action.action], time: formatTime(next_action.at) })}
                            <RouterLink to="/schedules">{next_action.schedule_name}</RouterLink>
                          </span>
                        )}
                      </SpaceBetween>
                    }
                    info={project.sync_status === 'not_found' ? <StatusIndicator type="error">{t('card.notFound')}</StatusIndicator> : undefined}
                    counter={environments.length > 0 ? `(${countStates(rows.map((r) => r.card))}/${rows.length})` : undefined}
                    actions={
                      <SpaceBetween direction="horizontal" size="xs" alignItems="center">
                        {canOperate && (
                          <Checkbox
                            ariaLabel={t('card.select', { name })}
                            checked={selected.includes(project.id)}
                            onChange={() => toggle(project.id)}
                          >
                            {t('card.selectShort')}
                          </Checkbox>
                        )}
                        {canOperate &&
                          (['start', 'stop'] as const).map((kind) => (
                            <Button
                              key={kind}
                              disabled={!ready || environments.length === 0 || (environment.name !== null && !scopedEnvId.get(project.id))}
                              onClick={() =>
                                setFlow({
                                  kind,
                                  // Com um ambiente selecionado, a ação vale só para ele neste projeto.
                                  target: {
                                    type: 'project',
                                    project_id: project.id,
                                    environment_id: environment.name !== null ? (scopedEnvId.get(project.id) ?? null) : null,
                                  },
                                  title: t('row.allTitle', { kind: KIND_LABEL[kind], project: name }),
                                  confirm: true,
                                })
                              }
                            >
                              {kind === 'start' ? t('row.startAll') : t('row.stopAll')}
                            </Button>
                          ))}
                      </SpaceBetween>
                    }
                  >
                    <RouterLink to={`/projects/${project.id}`} variant="primary" fontSize="heading-m">
                      {name}
                    </RouterLink>
                  </Header>
                }
                columnDefinitions={[
                  {
                    id: 'service',
                    header: t('table.service'),
                    cell: ({ card }) => (
                      <span data-testid="instance-row" data-freshness={card.freshness}>
                        {card.service_name}
                      </span>
                    ),
                  },
                  { id: 'environment', header: t('table.environment'), cell: ({ environment }) => environment.name },
                  { id: 'state', header: t('table.state'), cell: ({ card }) => <ServiceStatus state={card.state} freshness={card.freshness} /> },
                  {
                    id: 'reading',
                    header: t('table.reading'),
                    cell: ({ card }) =>
                      card.not_found ? (
                        <Box variant="small" color="text-status-error">
                          {t('row.notFound')}
                        </Box>
                      ) : (
                        <FreshnessNote freshness={card.freshness} observedAt={card.last_observed_at} error={card.last_sync_error} />
                      ),
                  },
                  {
                    id: 'actions',
                    header: <span>{t('table.actions')}</span>,
                    cell: ({ card, environment }) => {
                      const off = card.state === 'stopped' || card.state === 'failed'
                      if (card.busy) return <Box color="text-body-secondary">{t('row.busy')}</Box>
                      if (!canOperate) return null
                      return (
                        <Button
                          disabled={!ready || card.not_found}
                          onClick={() =>
                            setFlow({
                              kind: off ? 'start' : 'stop',
                              target: { type: 'instance', instance_id: card.id },
                              title: t('row.actionTitle', { kind: KIND_LABEL[off ? 'start' : 'stop'], service: card.service_name, environment: environment.name }),
                              confirm: false,
                            })
                          }
                        >
                          {off ? t('row.start') : t('row.stop')}
                        </Button>
                      )
                    },
                  },
                ]}
              />
            </section>
          )
        })}

        {data && data.recent_operations.length > 0 && (
          <Table
            variant="container"
            ariaLabels={{ tableLabel: t('recent.title') }}
            header={
              <Header variant="h2" actions={<RouterLink to="/history">{t('recent.history')}</RouterLink>}>
                {t('recent.title')}
              </Header>
            }
            items={data.recent_operations}
            trackBy={(s) => s.operation.id}
            columnDefinitions={[
              { id: 'when', header: t('recent.when'), cell: (s) => relativeTime(s.operation.created_at) },
              { id: 'type', header: t('recent.type'), cell: (s) => KIND_LABEL[s.operation.kind] },
              { id: 'projects', header: t('recent.projects'), cell: (s) => s.projects.join(', ') },
              {
                id: 'result',
                header: t('recent.result'),
                cell: (s) => (
                  <StatusIndicator
                    type={
                      s.operation.status === 'succeeded'
                        ? 'success'
                        : s.operation.status === 'failed'
                          ? 'error'
                          : s.operation.status === 'partially_failed'
                            ? 'warning'
                            : s.operation.status === 'running'
                              ? 'in-progress'
                              : 'pending'
                    }
                  >
                    {STATUS_LABEL[s.operation.status]}
                  </StatusIndicator>
                ),
              },
              {
                id: 'items',
                header: t('recent.items'),
                cell: (s) => (
                  <>
                    {s.succeeded}✓ {s.failed > 0 && `${s.failed}✗ `}
                    {s.skipped > 0 && t('recent.skipped', { count: s.skipped })}
                  </>
                ),
              },
            ]}
          />
        )}
      </SpaceBetween>

      {flow && <OperationFlow {...flow} onClose={() => setFlow(null)} />}
    </ContentLayout>
  )
}
