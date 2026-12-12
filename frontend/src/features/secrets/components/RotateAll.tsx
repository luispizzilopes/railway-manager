// "Rotacionar todos" de um projeto: um plano por fonte, uma confirmação para o
// conjunto e uma rotação independente por fonte, acompanhadas lado a lado.

import Box from '@cloudscape-design/components/box'
import Button from '@cloudscape-design/components/button'
import Container from '@cloudscape-design/components/container'
import Header from '@cloudscape-design/components/header'
import SpaceBetween from '@/shared/components/SpaceBetween/SpaceBetween'
import StatusIndicator from '@cloudscape-design/components/status-indicator'
import Table from '@cloudscape-design/components/table'
import { useMutation, useQueries, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { api } from '@/shared/api/client'
import type { SecretPlan, SourceSummary } from '@/shared/api/types'
import { ConfirmDialog } from '@/shared/components/Modal/Modal'
import { RouterLink } from '@/shared/components/RouterLink/RouterLink'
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
        <SpaceBetween size="m">
          <p>{t('batch.body')}</p>
          <Table
            variant="embedded"
            ariaLabels={{ tableLabel: t('batch.label') }}
            items={planned}
            trackBy={(p) => p.source.id}
            columnDefinitions={[
              {
                id: 'source',
                header: t('list.source'),
                cell: ({ source }) => (
                  <span data-testid="batch-plan-row">
                    {source.display_name} <Box variant="span" color="text-body-secondary">· {source.environment_name}</Box>
                  </span>
                ),
              },
              { id: 'bindings', header: t('list.bindings'), cell: ({ plan }) => (plan ? plan.bindings.length : '—') },
              { id: 'redeploys', header: t('batch.redeploys'), cell: ({ plan }) => (plan ? redeploys(plan) : '—') },
              {
                id: 'notes',
                header: t('batch.notes'),
                cell: ({ plan, error }) =>
                  error ? (
                    <StatusIndicator type="error">{t('batch.planFailed', { error })}</StatusIndicator>
                  ) : (
                    plan && warnings(plan).map((w) => <Box key={w} variant="small" color="text-body-secondary">{w}</Box>)
                  ),
              },
            ]}
          />
        </SpaceBetween>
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
    <section aria-label={t('batch.progressTitle')} data-testid="batch-progress">
      <Container header={<Header variant="h3">{allDone ? t('batch.progressDone') : t('batch.progressTitle')}</Header>}>
        <Table
          variant="embedded"
          ariaLabels={{ tableLabel: t('batch.progressTitle') }}
          items={started}
          trackBy={(s) => s.source.id}
          columnDefinitions={[
            {
              id: 'source',
              header: t('list.source'),
              cell: (s) => (
                <span data-testid="batch-progress-row">
                  <RouterLink to={`/secrets/${s.source.id}`}>{s.source.display_name}</RouterLink>
                </span>
              ),
            },
            {
              id: 'status',
              header: t('history.status'),
              cell: (s) => {
                const data = rotations[started.indexOf(s)].data
                return s.error ? (
                  <StatusIndicator type="error">{s.error}</StatusIndicator>
                ) : data ? (
                  <SpaceBetween size="xxs">
                    <StatusChip status={data.rotation.status} />
                    {data.rotation.error_message && (
                      <Box variant="small" color="text-body-secondary">
                        {data.rotation.error_message}
                      </Box>
                    )}
                  </SpaceBetween>
                ) : (
                  <StatusChip status="pending" />
                )
              },
            },
          ]}
        />
      </Container>
    </section>
  )
}
