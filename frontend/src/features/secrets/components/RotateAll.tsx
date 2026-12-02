// "Rotacionar todos" de um projeto: um plano por fonte, uma confirmação para o
// conjunto e uma rotação independente por fonte, acompanhadas lado a lado.

import { useMutation, useQueries, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'

import { api } from '@/shared/api/client'
import type { SecretPlan, SourceSummary } from '@/shared/api/types'
import { ConfirmDialog } from '@/shared/components/Modal/Modal'
import { Button } from '@/shared/ui/Button/Button'
import { Table } from '@/shared/ui/Table/Table'
import { errorMessage } from '@/shared/i18n/errors'
import { StatusChip } from './Secrets'

/** Plano de uma fonte, ou o erro ao gerá-lo. */
type Planned = { source: SourceSummary; plan?: SecretPlan; error?: string }
/** Rotação iniciada para uma fonte, ou o erro ao iniciá-la. */
export type Started = { source: SourceSummary; rotationId?: string; error?: string }

function redeploys(plan: SecretPlan): number {
  return plan.bindings.filter((b) => b.redeploy === 'redeploy').length + (plan.source?.redeploy === 'redeploy' ? 1 : 0)
}

function warnings(plan: SecretPlan): string[] {
  return [...plan.warnings, ...plan.bindings.flatMap((b) => (b.warning ? [b.warning] : []))]
}

function BatchDialog({
  planned,
  busy,
  onConfirm,
  onClose,
}: {
  planned: Planned[]
  busy: boolean
  onConfirm: () => void
  onClose: () => void
}) {
  const { t } = useTranslation('secrets')
  const ready = planned.filter((p) => p.plan).length
  return (
    <ConfirmDialog
      title={t('batch.title')}
      confirmLabel={t('batch.confirm', { count: ready })}
      danger
      busy={busy}
      onConfirm={ready > 0 ? onConfirm : onClose}
      onClose={onClose}
      message={
        <div className="stack">
          <p>{t('batch.body')}</p>
          <Table label={t('batch.label')}>
            <thead>
              <tr>
                <th>{t('list.source')}</th>
                <th className="num">{t('list.bindings')}</th>
                <th className="num">{t('batch.redeploys')}</th>
                <th>{t('batch.notes')}</th>
              </tr>
            </thead>
            <tbody>
              {planned.map(({ source, plan, error }) => (
                <tr key={source.id} data-testid="batch-plan-row">
                  <td>
                    {source.display_name} <span className="subtle">· {source.environment_name}</span>
                  </td>
                  <td className="num">{plan ? plan.bindings.length : '—'}</td>
                  <td className="num">{plan ? redeploys(plan) : '—'}</td>
                  <td>
                    {error ? (
                      <span className="result result-failed">{t('batch.planFailed', { error })}</span>
                    ) : (
                      plan && warnings(plan).map((w) => <div key={w} className="subtle">{w}</div>)
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        </div>
      }
    />
  )
}

/** Botão e confirmação; `onStarted` recebe o resultado do disparo de cada fonte. */
export function RotateAllButton({ sources, onStarted }: { sources: SourceSummary[]; onStarted: (started: Started[]) => void }) {
  const { t } = useTranslation('secrets')
  const [planned, setPlanned] = useState<Planned[] | null>(null)
  const plan = useMutation({
    mutationFn: async () => {
      const results = await Promise.allSettled(sources.map((s) => api.planSecretRotation(s.id, 'rotate')))
      return results.map((r, i): Planned =>
        r.status === 'fulfilled' ? { source: sources[i], plan: r.value } : { source: sources[i], error: errorMessage(r.reason) },
      )
    },
    onSuccess: setPlanned,
  })
  const execute = useMutation({
    mutationFn: async (items: Planned[]) => {
      const ready = items.filter((p): p is Planned & { plan: SecretPlan } => Boolean(p.plan))
      const results = await Promise.allSettled(ready.map((p) => api.executeSecretRotation(p.plan.id)))
      return results.map((r, i): Started =>
        r.status === 'fulfilled'
          ? { source: ready[i].source, rotationId: r.value.rotation_id }
          : { source: ready[i].source, error: errorMessage(r.reason) },
      )
    },
    onSuccess: (started) => {
      setPlanned(null)
      onStarted(started)
    },
  })

  return (
    <>
      <Button onClick={() => plan.mutate()} loading={plan.isPending} disabled={sources.length === 0}>
        {t('batch.open')}
      </Button>
      {planned && <BatchDialog planned={planned} busy={execute.isPending} onConfirm={() => execute.mutate(planned)} onClose={() => setPlanned(null)} />}
    </>
  )
}

/** Andamento das rotações disparadas em conjunto. */
export function BatchProgress({ started }: { started: Started[] }) {
  const { t } = useTranslation('secrets')
  const queryClient = useQueryClient()
  const rotations = useQueries({
    queries: started.map((s) => ({
      queryKey: ['secret-rotation', s.rotationId],
      queryFn: () => api.secretRotation(s.rotationId as string),
      enabled: Boolean(s.rotationId),
      refetchInterval: (q: { state: { data?: { done: boolean } } }) => (q.state.data?.done ? false : 1000),
    })),
  })
  const allDone = rotations.every((r, i) => !started[i].rotationId || r.data?.done)
  useEffect(() => {
    if (allDone) void queryClient.invalidateQueries({ queryKey: ['secret-sources'] })
  }, [allDone, queryClient])

  return (
    <section className="card" aria-label={t('batch.progressTitle')} data-testid="batch-progress">
      <div className="card-head">
        <h3>{allDone ? t('batch.progressDone') : t('batch.progressTitle')}</h3>
      </div>
      <Table label={t('batch.progressTitle')}>
        <thead>
          <tr>
            <th>{t('list.source')}</th>
            <th>{t('history.status')}</th>
          </tr>
        </thead>
        <tbody>
          {started.map((s, i) => {
            const data = rotations[i].data
            return (
              <tr key={s.source.id} data-testid="batch-progress-row">
                <td>
                  <Link to={`/secrets/${s.source.id}`}>{s.source.display_name}</Link>
                </td>
                <td>
                  {s.error ? (
                    <span className="result result-failed">{s.error}</span>
                  ) : data ? (
                    <>
                      <StatusChip status={data.rotation.status} />
                      {data.rotation.error_message && <div className="subtle">{data.rotation.error_message}</div>}
                    </>
                  ) : (
                    <StatusChip status="pending" />
                  )}
                </td>
              </tr>
            )
          })}
        </tbody>
      </Table>
    </section>
  )
}
