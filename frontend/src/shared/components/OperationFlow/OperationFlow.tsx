// Fluxo de uma operação de energia: plano → confirmação → progresso por item → resumo.
// Nada é enviado ao backend para execução antes da confirmação explícita, exceto em
// ações individuais (`confirm = false`), que seguem o mesmo plano sem o passo extra.

import Alert from '@cloudscape-design/components/alert'
import Box from '@cloudscape-design/components/box'
import Button from '@cloudscape-design/components/button'
import Header from '@cloudscape-design/components/header'
import SpaceBetween from '@/shared/components/SpaceBetween/SpaceBetween'
import StatusIndicator, { type StatusIndicatorProps } from '@cloudscape-design/components/status-indicator'
import Table from '@cloudscape-design/components/table'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { ApiError, api } from '@/shared/api/client'
import type { ItemResult, OperationItem, Plan, PlanEntry, PowerKind, PowerTarget } from '@/shared/api/types'
import { currentLanguage } from '@/shared/i18n'
import { KIND_LABEL, RESULT_LABEL, STATUS_LABEL, formatDuration } from '@/shared/lib/format'
import { Modal } from '@/shared/components/Modal/Modal'
import { ServiceStatus } from '@/shared/components/ServiceStatus/ServiceStatus'
import { ErrorState, Skeleton } from '@/shared/components/States/States'

function groupBy<T>(items: T[], key: (t: T) => string): [string, T[]][] {
  const map = new Map<string, T[]>()
  for (const item of items) map.set(key(item), [...(map.get(key(item)) ?? []), item])
  return [...map.entries()]
}

const RESULT_TYPE: Record<ItemResult, StatusIndicatorProps.Type> = {
  pending: 'pending',
  running: 'in-progress',
  verifying: 'in-progress',
  succeeded: 'success',
  failed: 'error',
  skipped: 'stopped',
  timed_out: 'warning',
  interrupted: 'warning',
}

function PlanView({ plan }: { plan: Plan }) {
  const { t } = useTranslation()
  const actionLabel = (action: PlanEntry['action']) => t(`flow.${action}`)
  const actionable = plan.entries.filter((e) => e.action !== 'will_skip')
  const skipped = plan.entries.length - actionable.length
  return (
    <SpaceBetween size="m">
      <Box>
        <strong>{actionable.length}</strong> {t('flow.affected', { count: actionable.length })}
        {skipped > 0 && <>, {t('flow.skipped', { count: skipped })}</>}.{' '}
        <Box variant="span" color="text-body-secondary">
          {t(plan.kind === 'stop' ? 'flow.calls_stop' : 'flow.calls_start', {
            count: plan.estimate.mutations,
            time: new Date(plan.expires_at).toLocaleTimeString(currentLanguage()),
          })}
        </Box>
      </Box>
      {groupBy(plan.entries, (e) => e.project_name).map(([project, entries]) => (
        <Table
          key={project}
          variant="embedded"
          ariaLabels={{ tableLabel: t('flow.plan', { project }) }}
          header={<Header variant="h3">{project}</Header>}
          items={entries}
          trackBy="instance_id"
          columnDefinitions={[
            { id: 'service', header: t('flow.service'), cell: (e) => e.service_name },
            { id: 'environment', header: t('flow.environment'), cell: (e) => e.environment_name },
            { id: 'state', header: t('flow.currentState'), cell: (e) => <ServiceStatus state={e.current_state} /> },
            {
              id: 'action',
              header: t('flow.plannedAction'),
              cell: (e) =>
                e.action === 'will_skip' ? (
                  <StatusIndicator type={e.fails ? 'error' : 'stopped'}>
                    {e.fails ? t('flow.willFail') : actionLabel(e.action)}: {e.reason}
                  </StatusIndicator>
                ) : (
                  <strong>
                    {actionLabel(e.action)}
                    {e.action === 'will_stop' && e.deployments > 1 && ` ${t('flow.deployments', { count: e.deployments })}`}
                  </strong>
                ),
            },
          ]}
        />
      ))}
    </SpaceBetween>
  )
}

/** Andamento por serviço: cada item mostra resultado, estado final e duração. */
export function Progress({ items }: { items: OperationItem[] }) {
  const { t } = useTranslation()
  return (
    <SpaceBetween size="m">
      {groupBy(items, (i) => i.label.project_name).map(([project, rows]) => (
        <Table
          key={project}
          variant="embedded"
          ariaLabels={{ tableLabel: t('flow.progress', { project }) }}
          header={<Header variant="h3">{project}</Header>}
          items={rows}
          trackBy="id"
          columnDefinitions={[
            { id: 'service', header: t('flow.service'), cell: (i) => <Box variant="code">{i.label.service_name}</Box> },
            { id: 'environment', header: t('flow.environment'), cell: (i) => i.label.environment_name },
            {
              id: 'result',
              header: t('flow.result'),
              cell: (i) => (
                <SpaceBetween size="xxs">
                  <StatusIndicator type={RESULT_TYPE[i.result]}>{RESULT_LABEL[i.result]}</StatusIndicator>
                  {i.error_message && (
                    <Box variant="small" color="text-body-secondary">
                      {i.error_message}
                    </Box>
                  )}
                </SpaceBetween>
              ),
            },
            { id: 'final', header: t('flow.currentState'), cell: (i) => (i.final_state ? <ServiceStatus state={i.final_state} /> : '—') },
            { id: 'duration', header: t('flow.duration'), cell: (i) => formatDuration(i.duration_ms) },
          ]}
        />
      ))}
    </SpaceBetween>
  )
}

export function OperationFlow({
  kind,
  target,
  title,
  confirm = true,
  onClose,
}: {
  kind: PowerKind
  target: PowerTarget
  title: string
  /** Exige confirmação explícita do plano (obrigatório para mais de um serviço). */
  confirm?: boolean
  onClose: () => void
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [plan, setPlan] = useState<Plan | null>(null)
  const [operationId, setOperationId] = useState<string | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [busy, setBusy] = useState(false)
  const requested = useRef(false)

  async function execute(p: Plan) {
    setBusy(true)
    setError(null)
    try {
      setOperationId((await api.execute(p.plan_id)).operation_id)
    } catch (err) {
      const existing = err instanceof ApiError ? err.details?.operation_id : undefined
      if (typeof existing === 'string') setOperationId(existing)
      else setError(err)
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    if (requested.current) return
    requested.current = true
    api
      .plan(kind, target)
      .then((p) => {
        setPlan(p)
        const actionable = p.entries.some((e) => e.action !== 'will_skip')
        if (!confirm && actionable) void execute(p)
      })
      .catch(setError)
  }, [kind, target, confirm])

  const progress = useQuery({
    queryKey: ['operation', operationId],
    queryFn: () => api.operation(operationId!),
    enabled: operationId !== null,
    refetchInterval: (q) => (q.state.data?.done ? false : 2500),
  })

  const done = progress.data?.done ?? false
  useEffect(() => {
    if (done) void queryClient.invalidateQueries()
  }, [done, queryClient])

  const actionable = useMemo(() => plan?.entries.filter((e) => e.action !== 'will_skip').length ?? 0, [plan])

  let footer
  if (!operationId) {
    footer = (
      <>
        <Button variant="link" onClick={onClose}>
          {t('ui.cancel')}
        </Button>
        {plan && confirm && (
          <Button variant="primary" onClick={() => execute(plan)} loading={busy} disabled={actionable === 0}>
            {t('flow.confirm', { kind: KIND_LABEL[kind].toLowerCase(), count: actionable })}
          </Button>
        )}
      </>
    )
  } else {
    footer = (
      <Button variant="primary" onClick={onClose}>{done ? t('ui.close') : t('flow.closeBackground')}</Button>
    )
  }

  const op = progress.data?.operation
  return (
    <Modal title={title} onClose={onClose} footer={footer} size="large">
      <SpaceBetween size="m">
        <ErrorState error={error} />
        {!plan && !error && <Skeleton label={t('flow.reading')} />}
        {plan && !operationId && <PlanView plan={plan} />}
        {plan && !operationId && actionable === 0 && <Alert type="info">{t('flow.nothingToDo')}</Alert>}
        {operationId && (
          <>
            <Box>
              <strong>{op ? STATUS_LABEL[op.status] : t('flow.starting')}</strong>{' '}
              {op && !done && (
                <Box variant="span" color="text-body-secondary">
                  {t('flow.refreshing')}
                </Box>
              )}
            </Box>
            {progress.data && <Progress items={progress.data.items} />}
          </>
        )}
      </SpaceBetween>
    </Modal>
  )
}

/** Resultado de uma operação já criada (ex.: disparada por uma agenda). */
export function OperationResult({ operationId, onClose }: { operationId: string; onClose: () => void }) {
  const { t } = useTranslation()
  const detail = useQuery({
    queryKey: ['operation', operationId],
    queryFn: () => api.operation(operationId),
    refetchInterval: (q) => (q.state.data?.done ? false : 2500),
  })
  const op = detail.data?.operation
  return (
    <Modal
      title={op ? `${KIND_LABEL[op.kind]} — ${STATUS_LABEL[op.status]}` : t('flow.operation')}
      onClose={onClose}
      footer={<Button variant="primary" onClick={onClose}>{t('ui.close')}</Button>}
      size="large"
    >
      <ErrorState error={detail.error} onRetry={() => void detail.refetch()} />
      {detail.data && <Progress items={detail.data.items} />}
    </Modal>
  )
}
