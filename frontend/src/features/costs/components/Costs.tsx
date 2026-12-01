import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'

import { ApiError, api } from '@/shared/api/client'
import type { CostReport, ProjectCost, ResourceBreakdown, ServiceCost } from '@/shared/api/types'
import { Icon } from '@/shared/components/Icon/Icon'
import { Button } from '@/shared/ui/Button/Button'
import { EmptyState, ErrorState, Skeleton } from '@/shared/ui/Feedback/Feedback'
import { Table } from '@/shared/ui/Table/Table'
import { useToast } from '@/shared/ui/Toast/Toast'
import { useFeedbackMutation } from '@/shared/hooks/useFeedbackMutation'
import { errorMessage } from '@/shared/i18n/errors'
import { formatCurrency, formatDate, formatDateTime, relativeTime, shortId } from '@/shared/lib/format'
import { useSession } from '@/features/auth/lib/session'

const RESOURCES = ['cpu', 'memory', 'network', 'volume'] as const satisfies readonly (keyof ResourceBreakdown)[]

/** Erros cuja solução é cadastrar ou trocar o token. */
const CREDENTIAL_CODES = ['integration_not_configured', 'credential_invalid', 'credential_undecipherable']

/** Erro embutido no relatório, no idioma ativo. */
function costErrorText(error: CostReport['error']): string {
  return error ? errorMessage(new ApiError(200, error)) : ''
}

/** Barra segmentada com a proporção do custo acumulado em cada recurso. */
function ResourceBar({ breakdown }: { breakdown: ResourceBreakdown }) {
  const { t } = useTranslation('costs')
  const total = RESOURCES.reduce((n, r) => n + breakdown[r], 0)
  const label = RESOURCES.map((r) => `${t(`resource.${r}`)}: ${formatCurrency(breakdown[r])}`).join(', ')
  return (
    <div className="statebar" role="img" aria-label={label}>
      {total <= 0 ? (
        <span className="statebar-seg statebar-empty" style={{ flexGrow: 1 }} />
      ) : (
        RESOURCES.filter((r) => breakdown[r] > 0).map((r) => (
          <span key={r} className={`statebar-seg res-${r}`} style={{ flexGrow: breakdown[r] }} title={`${t(`resource.${r}`)}: ${formatCurrency(breakdown[r])}`} />
        ))
      )}
    </div>
  )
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
    <section className="card" aria-label={t('summary.label')} data-testid="costs-summary">
      <div className="summary">
        <div className="summary-top">
          <span className="summary-headline">{total > 0 ? t('summary.byResource') : t('summary.none')}</span>
        </div>
        <ResourceBar breakdown={totals.by_resource} />
        <ul className="legend">
          {RESOURCES.map((r) => (
            <li key={r}>
              <span className={`dot res-${r}`} />
              <span className="legend-label">{t(`resource.${r}`)}</span>
              <span className="legend-count">{formatCurrency(totals.by_resource[r])}</span>
              {total > 0 && <span className="subtle mono">{Math.round((totals.by_resource[r] / total) * 100)}%</span>}
            </li>
          ))}
        </ul>
      </div>
      <div className="stats">
        {stats.map((s) => (
          <div className="stat" key={s.id} data-testid={`cost-${s.id}`}>
            <div className="stat-label">{s.label}</div>
            <div className="stat-value">{s.value}</div>
          </div>
        ))}
      </div>
    </section>
  )
}

function ResourceCells({ breakdown }: { breakdown: ResourceBreakdown }) {
  return (
    <>
      {RESOURCES.map((r) => (
        <td key={r} className="num cost-resource">
          {formatCurrency(breakdown[r])}
        </td>
      ))}
    </>
  )
}

function serviceName(service: ServiceCost, t: (key: 'table.unmanaged' | 'table.unassigned') => string): string {
  if (service.name) return service.name
  if (service.railway_service_id) return `${t('table.unmanaged')} · ${shortId(service.railway_service_id)}`
  return t('table.unassigned')
}

function ProjectRows({ project, open, onToggle }: { project: ProjectCost; open: boolean; onToggle: () => void }) {
  const { t } = useTranslation('costs')
  const unavailable = project.status === 'unavailable'
  const columns = 4 + RESOURCES.length
  return (
    <>
      <tr className={`cost-row${unavailable ? ' cost-row-unavailable' : ''}`} data-testid="cost-row">
        <td>
          <span className="cost-project">
            {!unavailable && (
              <button
                type="button"
                className={`cost-toggle${open ? ' cost-toggle-open' : ''}`}
                aria-expanded={open}
                aria-label={open ? t('table.collapse', { name: project.name }) : t('table.expand', { name: project.name })}
                onClick={onToggle}
              >
                <Icon name="chevron" />
              </button>
            )}
            <Link to={`/projects/${project.project_id}`}>{project.name}</Link>
            {unavailable && (
              <span className="result result-failed" title={costErrorText(project.error)}>
                {t('table.unavailable')}
              </span>
            )}
          </span>
        </td>
        {unavailable ? (
          <td colSpan={columns - 1} className="muted">
            {costErrorText(project.error)}
          </td>
        ) : (
          <>
            <td className="num cost-amount">{formatCurrency(project.current)}</td>
            <td className="num">{formatCurrency(project.estimated)}</td>
            <ResourceCells breakdown={project.by_resource} />
          </>
        )}
      </tr>
      {open &&
        !unavailable &&
        (project.services.length === 0 ? (
          <tr className="cost-service-row">
            <td colSpan={columns} className="muted">
              {t('table.noServices')}
            </td>
          </tr>
        ) : (
          project.services.map((s) => (
            <tr key={s.railway_service_id ?? 'unassigned'} className="cost-service-row" data-testid="cost-service-row">
              <td>
                <span className={s.managed ? 'cost-service' : 'cost-service subtle'}>{serviceName(s, t)}</span>
              </td>
              <td className="num">{formatCurrency(s.current)}</td>
              <td className="num subtle">—</td>
              <ResourceCells breakdown={s.by_resource} />
            </tr>
          ))
        ))}
    </>
  )
}

export function Costs() {
  const { t } = useTranslation('costs')
  const queryClient = useQueryClient()
  const canOperate = useSession().can('operator')
  const [open, setOpen] = useState<string[]>([])
  const costs = useQuery({ queryKey: ['costs'], queryFn: api.costs, refetchOnWindowFocus: false })
  const toast = useToast()
  // A releitura que falha devolve a leitura anterior marcada: o aviso fica no alerta da tela.
  const refresh = useFeedbackMutation({
    mutationFn: api.refreshCosts,
    onSuccess: (report) => {
      queryClient.setQueryData(['costs'], report)
      if (!report.stale) toast.success(t('refreshed'))
    },
  })

  const report = costs.data
  const errorCode = costs.error instanceof ApiError ? costs.error.code : null
  const toggle = (id: string) => setOpen((o) => (o.includes(id) ? o.filter((x) => x !== id) : [...o, id]))

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{t('title')}</h1>
          <p className="muted">
            {report ? (
              <>
                <span>
                  {report.period
                    ? t('period', { start: formatDate(report.period.start), end: formatDate(report.period.end) })
                    : t('periodUnknown')}
                </span>{' '}
                <span className="subtle" title={formatDateTime(report.read_at)}>
                  · {t('readAt', { when: relativeTime(report.read_at) })}
                </span>
              </>
            ) : (
              costs.isPending && t('loading')
            )}
          </p>
        </div>
        {canOperate && (
          <div className="row">
            <Button variant="primary" onClick={() => refresh.mutate()} loading={refresh.isPending} disabled={!report}>
              {t('refresh')}
            </Button>
          </div>
        )}
      </div>

      <div className="stack">
        {costs.error && CREDENTIAL_CODES.includes(errorCode ?? '') ? (
          <div className="alert alert-danger" role="alert">
            <span>
              {errorMessage(costs.error)} <Link to="/settings">{t('configure')}</Link>
            </span>
          </div>
        ) : (
          <ErrorState error={costs.error} onRetry={() => void costs.refetch()} retrying={costs.isFetching} />
        )}
        {report?.stale && (
          <div className="alert alert-warn" role="alert">
            <span>{t('stale', { error: costErrorText(report.error), when: formatDateTime(report.read_at) })}</span>
          </div>
        )}
        {report?.incomplete && (
          <div className="alert alert-warn" role="status">
            <span>{t('incomplete')}</span>
          </div>
        )}

        {costs.isPending && (
          <div className="card">
            <Skeleton lines={5} label={t('loading')} />
          </div>
        )}

        {report && report.projects.length === 0 && (
          <div className="card">
            <EmptyState
              title={t('empty.title')}
              action={
                <Link to="/projects" className="btn btn-primary">
                  {t('empty.action')}
                </Link>
              }
            >
              {t('empty.body')}
            </EmptyState>
          </div>
        )}

        {report && report.projects.length > 0 && (
          <>
            <Summary report={report} />
            <section className="card">
              <Table label={t('table.label')} className="table-costs">
                <thead>
                  <tr>
                    <th>{t('table.project')}</th>
                    <th className="num">{t('table.current')}</th>
                    <th className="num">{t('table.estimated')}</th>
                    {RESOURCES.map((r) => (
                      <th key={r} className="num cost-resource">
                        {t(`resource.${r}`)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {report.projects.map((p) => (
                    <ProjectRows key={p.project_id} project={p} open={open.includes(p.project_id)} onToggle={() => toggle(p.project_id)} />
                  ))}
                </tbody>
              </Table>
            </section>
            <p className="subtle cost-note">{t('note')}</p>
          </>
        )}
      </div>
    </>
  )
}
