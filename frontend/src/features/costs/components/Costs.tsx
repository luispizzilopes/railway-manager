import Alert from '@cloudscape-design/components/alert'
import Box from '@cloudscape-design/components/box'
import Button from '@cloudscape-design/components/button'
import ColumnLayout from '@cloudscape-design/components/column-layout'
import Container from '@cloudscape-design/components/container'
import ContentLayout from '@cloudscape-design/components/content-layout'
import Header from '@cloudscape-design/components/header'
import PieChart from '@cloudscape-design/components/pie-chart'
import SpaceBetween from '@/shared/components/SpaceBetween/SpaceBetween'
import StatusIndicator from '@cloudscape-design/components/status-indicator'
import Table from '@cloudscape-design/components/table'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { ApiError, api } from '@/shared/api/client'
import type { CostReport, ProjectCost, ResourceBreakdown, ServiceCost } from '@/shared/api/types'
import { RouterLink } from '@/shared/components/RouterLink/RouterLink'
import { EmptyState, ErrorState, Skeleton } from '@/shared/components/States/States'
import { useFeedbackMutation } from '@/shared/hooks/useFeedbackMutation'
import { errorMessage } from '@/shared/i18n/errors'
import { useNotify } from '@/shared/notifications/Notifications'
import { formatCurrency, formatDate, formatDateTime, relativeTime, shortId } from '@/shared/lib/format'
import { useSession } from '@/features/auth/lib/session'

const RESOURCES = ['cpu', 'memory', 'network', 'volume'] as const satisfies readonly (keyof ResourceBreakdown)[]

/** Erros cuja solução é cadastrar ou trocar o token. */
const CREDENTIAL_CODES = ['integration_not_configured', 'credential_invalid', 'credential_undecipherable']

/** Erro embutido no relatório, no idioma ativo. */
function costErrorText(error: CostReport['error']): string {
  return error ? errorMessage(new ApiError(200, error)) : ''
}

function Summary({ report }: { report: CostReport }) {
  const { t } = useTranslation('costs')
  const { totals } = report
  const total = RESOURCES.reduce((n, r) => n + totals.by_resource[r], 0)
  const stats = [
    { id: 'current', label: t('summary.current'), value: formatCurrency(totals.current) },
    { id: 'estimated', label: t('summary.estimated'), value: formatCurrency(totals.estimated) },
    { id: 'projects', label: t('summary.projects'), value: String(report.projects.length) },
  ]
  return (
    <section aria-label={t('summary.label')} data-testid="costs-summary">
      <Container header={<Header variant="h2">{total > 0 ? t('summary.byResource') : t('summary.none')}</Header>}>
        <ColumnLayout columns={2}>
          <ColumnLayout columns={1} variant="text-grid">
            {stats.map((s) => (
              <div key={s.id} data-testid={`cost-${s.id}`}>
                <Box variant="awsui-key-label">{s.label}</Box>
                <Box variant="awsui-value-large" display="block">{s.value}</Box>
              </div>
            ))}
          </ColumnLayout>
          {total > 0 ? (
            <PieChart
              variant="donut"
              hideFilter
              size="small"
              ariaLabel={t('summary.byResource')}
              data={RESOURCES.filter((r) => totals.by_resource[r] > 0).map((r) => ({ title: t(`resource.${r}`), value: totals.by_resource[r] }))}
              detailPopoverContent={(d) => [
                { key: t('table.current'), value: formatCurrency(d.value) },
                { key: '%', value: `${Math.round((d.value / total) * 100)}%` },
              ]}
              segmentDescription={(d, sum) => `${d.title}: ${formatCurrency(d.value)} (${Math.round((d.value / sum) * 100)}%)`}
              i18nStrings={{ detailsValue: t('table.current'), detailsPercentage: '%', filterLabel: t('summary.byResource'), filterPlaceholder: t('summary.byResource'), filterSelectedAriaLabel: t('summary.byResource'), detailPopoverDismissAriaLabel: t('close', { ns: 'common', defaultValue: 'OK' }), legendAriaLabel: t('summary.byResource'), chartAriaRoleDescription: t('summary.byResource'), segmentAriaRoleDescription: t('summary.byResource') }}
              empty={<Box color="text-body-secondary">{t('summary.none')}</Box>}
            />
          ) : (
            <Box color="text-body-secondary">{t('summary.none')}</Box>
          )}
        </ColumnLayout>
      </Container>
    </section>
  )
}

function serviceName(service: ServiceCost, t: (key: 'table.unmanaged' | 'table.unassigned') => string): string {
  if (service.name) return service.name
  if (service.railway_service_id) return `${t('table.unmanaged')} · ${shortId(service.railway_service_id)}`
  return t('table.unassigned')
}

/** Linha da tabela: projeto (com serviços como filhas) ou serviço. */
type Row =
  | { kind: 'project'; id: string; project: ProjectCost; children: Row[] }
  | { kind: 'service'; id: string; service: ServiceCost; children: Row[] }
  | { kind: 'empty'; id: string; children: Row[] }

function rowsOf(projects: ProjectCost[]): Row[] {
  return projects.map((project): Row => ({
    kind: 'project',
    id: project.project_id,
    project,
    children:
      project.status === 'unavailable'
        ? []
        : project.services.length === 0
          ? [{ kind: 'empty', id: `${project.project_id}:empty`, children: [] }]
          : project.services.map((service): Row => ({ kind: 'service', id: `${project.project_id}:${service.railway_service_id ?? 'unassigned'}`, service, children: [] })),
  }))
}

export function Costs() {
  const { t } = useTranslation('costs')
  const queryClient = useQueryClient()
  const canOperate = useSession().can('operator')
  const [open, setOpen] = useState<string[]>([])
  const costs = useQuery({ queryKey: ['costs'], queryFn: api.costs, refetchOnWindowFocus: false })
  const notify = useNotify()
  // A releitura que falha devolve a leitura anterior marcada: o aviso fica no alerta da tela.
  const refresh = useFeedbackMutation({
    mutationFn: api.refreshCosts,
    onSuccess: (report) => {
      queryClient.setQueryData(['costs'], report)
      if (!report.stale) notify.success(t('refreshed'))
    },
  })

  const report = costs.data
  const errorCode = costs.error instanceof ApiError ? costs.error.code : null
  const rows = report ? rowsOf(report.projects) : []
  const expandable = (row: Row) => row.kind === 'project' && row.children.length > 0
  const resourceColumns = RESOURCES.map((r) => ({
    id: r,
    header: t(`resource.${r}`),
    cell: (row: Row) =>
      row.kind === 'project' ? (row.project.status === 'unavailable' ? '—' : formatCurrency(row.project.by_resource[r])) : row.kind === 'service' ? formatCurrency(row.service.by_resource[r]) : '',
  }))

  return (
    <ContentLayout
      header={
        <Header
          variant="h1"
          description={
            report ? (
              <>
                <span>{report.period ? t('period', { start: formatDate(report.period.start), end: formatDate(report.period.end) }) : t('periodUnknown')}</span> ·{' '}
                <span title={formatDateTime(report.read_at)}>{t('readAt', { when: relativeTime(report.read_at) })}</span>
              </>
            ) : (
              costs.isPending && t('loading')
            )
          }
          actions={
            canOperate ? (
              <Button variant="primary" onClick={() => refresh.mutate()} loading={refresh.isPending} disabled={!report}>
                {t('refresh')}
              </Button>
            ) : undefined
          }
        >
          {t('title')}
        </Header>
      }
    >
      <SpaceBetween size="l">
        {costs.error && CREDENTIAL_CODES.includes(errorCode ?? '') ? (
          <Alert type="error">
            <span role="alert">
              {errorMessage(costs.error)} <RouterLink to="/settings">{t('configure')}</RouterLink>
            </span>
          </Alert>
        ) : (
          <ErrorState error={costs.error} onRetry={() => void costs.refetch()} retrying={costs.isFetching} />
        )}
        {report?.stale && (
          <Alert type="warning">
            <span role="alert">{t('stale', { error: costErrorText(report.error), when: formatDateTime(report.read_at) })}</span>
          </Alert>
        )}
        {report?.incomplete && (
          <Alert type="warning">
            <span role="status">{t('incomplete')}</span>
          </Alert>
        )}

        {costs.isPending && <Skeleton label={t('loading')} />}

        {report && report.projects.length === 0 && (
          <EmptyState title={t('empty.title')} action={<RouterLink to="/projects" variant="primary">{t('empty.action')}</RouterLink>}>
            {t('empty.body')}
          </EmptyState>
        )}

        {report && report.projects.length > 0 && (
          <>
            <Summary report={report} />
            <Table
              variant="container"
              ariaLabels={{
                tableLabel: t('table.label'),
                expandButtonLabel: (row) => (row.kind === 'project' ? t('table.expand', { name: row.project.name }) : ''),
                collapseButtonLabel: (row) => (row.kind === 'project' ? t('table.collapse', { name: row.project.name }) : ''),
              }}
              header={<Header variant="h2" counter={`(${report.projects.length})`} description={t('note')}>{t('table.label')}</Header>}
              items={rows}
              trackBy="id"
              expandableRows={{
                getItemChildren: (row) => row.children,
                isItemExpandable: expandable,
                expandedItems: rows.filter((r) => open.includes(r.id)),
                onExpandableItemToggle: (e) => setOpen((o) => (e.detail.expanded ? [...o, e.detail.item.id] : o.filter((x) => x !== e.detail.item.id))),
              }}
              columnDefinitions={[
                {
                  id: 'name',
                  header: t('table.project'),
                  cell: (row) =>
                    row.kind === 'project' ? (
                      <span data-testid="cost-row">
                        <RouterLink to={`/projects/${row.project.project_id}`}>{row.project.name}</RouterLink>
                        {row.project.status === 'unavailable' && (
                          <>
                            {' '}
                            <StatusIndicator type="error">{t('table.unavailable')}</StatusIndicator>
                          </>
                        )}
                      </span>
                    ) : row.kind === 'service' ? (
                      <span data-testid="cost-service-row">
                        <Box color={row.service.managed ? 'inherit' : 'text-body-secondary'} display="inline">
                          {serviceName(row.service, t)}
                        </Box>
                      </span>
                    ) : (
                      <Box color="text-body-secondary">{t('table.noServices')}</Box>
                    ),
                },
                {
                  id: 'current',
                  header: t('table.current'),
                  cell: (row) =>
                    row.kind === 'project'
                      ? row.project.status === 'unavailable'
                        ? <Box color="text-body-secondary">{costErrorText(row.project.error)}</Box>
                        : formatCurrency(row.project.current)
                      : row.kind === 'service'
                        ? formatCurrency(row.service.current)
                        : '',
                },
                {
                  id: 'estimated',
                  header: t('table.estimated'),
                  cell: (row) => (row.kind === 'project' ? (row.project.status === 'unavailable' ? '—' : formatCurrency(row.project.estimated)) : row.kind === 'service' ? '—' : ''),
                },
                ...resourceColumns,
              ]}
            />
          </>
        )}
      </SpaceBetween>
    </ContentLayout>
  )
}
