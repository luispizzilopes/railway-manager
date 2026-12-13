import Box from '@cloudscape-design/components/box'
import Button from '@cloudscape-design/components/button'
import Container from '@cloudscape-design/components/container'
import ContentLayout from '@cloudscape-design/components/content-layout'
import DatePicker from '@cloudscape-design/components/date-picker'
import FormField from '@cloudscape-design/components/form-field'
import Header from '@cloudscape-design/components/header'
import Input from '@cloudscape-design/components/input'
import KeyValuePairs from '@cloudscape-design/components/key-value-pairs'
import Pagination from '@cloudscape-design/components/pagination'
import Select, { type SelectProps } from '@cloudscape-design/components/select'
import SpaceBetween from '@/shared/components/SpaceBetween/SpaceBetween'
import StatusIndicator, { type StatusIndicatorProps } from '@cloudscape-design/components/status-indicator'
import Table from '@cloudscape-design/components/table'
import ColumnLayout from '@cloudscape-design/components/column-layout'
import { useQuery } from '@tanstack/react-query'
import { type FormEvent, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router'

import { api } from '@/shared/api/client'
import type { HistoryEntry, HistoryFilters, ItemResult } from '@/shared/api/types'
import { ServiceStatus } from '@/shared/components/ServiceStatus/ServiceStatus'
import { EmptyState, ErrorState } from '@/shared/components/States/States'
import { useEnvironment } from '@/shared/hooks/useEnvironment'
import { KIND_LABEL, RESULT_LABEL, formatDateTime, formatDuration, shortId } from '@/shared/lib/format'
import { DATE_HINT } from '@/shared/lib/brand'

// O ambiente não é filtro da tela: vem do cabeçalho (ambiente global).
const FILTER_KEYS = ['project', 'service', 'kind', 'result', 'trigger', 'from', 'to'] as const
const PER_PAGE = 50

export function filtersFrom(params: URLSearchParams): HistoryFilters {
  const filters: HistoryFilters = {}
  for (const key of FILTER_KEYS) {
    const value = params.get(key)
    if (value) filters[key] = value
  }
  const page = Number(params.get('page'))
  if (page > 1) filters.page = page
  return filters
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

export function History() {
  const { t } = useTranslation('history')
  const [params, setParams] = useSearchParams()
  const filters = filtersFrom(params)
  const [draft, setDraft] = useState<HistoryFilters>(filters)
  const [openId, setOpenId] = useState<string | null>(null)
  const environment = useEnvironment()
  const projects = useQuery({ queryKey: ['projects'], queryFn: api.projects })
  const history = useQuery({
    queryKey: ['history', filters, environment.name],
    queryFn: () => api.history({ ...filters, environment: environment.name ?? undefined }),
    enabled: environment.ready,
    // Mantém a página anterior ao paginar/filtrar, mas nunca mostra linhas de outro ambiente.
    placeholderData: (previous, query) => (query?.queryKey[2] === environment.name ? previous : undefined),
  })

  // Trocar de ambiente volta à primeira página (a página atual pode não existir no outro).
  const lastEnvironment = useRef(environment.name)
  useEffect(() => {
    if (lastEnvironment.current === environment.name) return
    lastEnvironment.current = environment.name
    setOpenId(null)
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        next.delete('page')
        return next
      },
      { replace: true },
    )
  }, [environment.name, setParams])

  function apply(e: FormEvent) {
    e.preventDefault()
    const next = new URLSearchParams()
    for (const key of FILTER_KEYS) {
      const value = draft[key]
      if (value) next.set(key, String(value))
    }
    setParams(next)
  }

  function goTo(page: number) {
    const next = new URLSearchParams(params)
    if (page > 1) next.set('page', String(page))
    else next.delete('page')
    setParams(next)
  }

  const set = (key: keyof HistoryFilters) => (value: string) => setDraft((d) => ({ ...d, [key]: value }))
  const choose = (key: keyof HistoryFilters, all: string, options: SelectProps.Option[]) => (
    <Select
      selectedOption={options.find((o) => o.value === (draft[key] ?? '')) ?? { value: '', label: all }}
      options={options}
      onChange={(e) => set(key)(e.detail.selectedOption.value ?? '')}
    />
  )
  const page = history.data?.page ?? 1
  const pages = history.data ? Math.max(1, Math.ceil(history.data.total / (history.data.per_page || PER_PAGE))) : 1
  const open = history.data?.items.find((e) => e.item.id === openId)

  return (
    <ContentLayout header={<Header variant="h1" description={t('subtitle')}>{t('title')}</Header>}>
      <SpaceBetween size="l">
        <form onSubmit={apply} aria-label={t('filters')}>
          <Container
            header={<Header variant="h2">{t('filters')}</Header>}
            footer={
              <SpaceBetween direction="horizontal" size="xs">
                <Button variant="primary" formAction="submit">
                  {t('filter')}
                </Button>
                <Button
                  formAction="none"
                  onClick={() => {
                    setDraft({})
                    setParams(new URLSearchParams())
                  }}
                >
                  {t('clear')}
                </Button>
              </SpaceBetween>
            }
          >
            <ColumnLayout columns={4}>
              <FormField stretch label={t('project')}>
                {choose('project', t('all'), [
                  { value: '', label: t('all') },
                  ...(projects.data?.projects ?? []).map((pr) => ({ value: pr.railway_project_id, label: pr.display_name ?? pr.name })),
                ])}
              </FormField>
              <FormField stretch label={t('serviceId')}>
                <Input value={draft.service ?? ''} onChange={(e) => set('service')(e.detail.value)} />
              </FormField>
              <FormField stretch label={t('kind')}>
                {choose('kind', t('all'), [
                  { value: '', label: t('all') },
                  { value: 'stop', label: KIND_LABEL.stop },
                  { value: 'start', label: KIND_LABEL.start },
                ])}
              </FormField>
              <FormField stretch label={t('result')}>
                {choose('result', t('all'), [
                  { value: '', label: t('all') },
                  ...(Object.keys(RESULT_LABEL) as ItemResult[]).map((r) => ({ value: r, label: RESULT_LABEL[r] })),
                ])}
              </FormField>
              <FormField stretch label={t('trigger')}>
                {choose('trigger', t('allF'), [
                  { value: '', label: t('allF') },
                  { value: 'manual', label: t('manual') },
                  { value: 'schedule', label: t('schedule') },
                  { value: 'scheduled_action', label: t('scheduledAction') },
                ])}
              </FormField>
              <FormField stretch label={t('from')}>
                <DatePicker value={draft.from ?? ''} onChange={(e) => set('from')(e.detail.value)} placeholder={DATE_HINT} />
              </FormField>
              <FormField stretch label={t('to')}>
                <DatePicker value={draft.to ?? ''} onChange={(e) => set('to')(e.detail.value)} placeholder={DATE_HINT} />
              </FormField>
            </ColumnLayout>
          </Container>
        </form>

        <ErrorState error={history.error} onRetry={() => void history.refetch()} retrying={history.isFetching} />
        <Table
          variant="container"
          loading={history.isPending}
          loadingText={t('loading')}
          ariaLabels={{ tableLabel: t('table') }}
          trackBy={(e) => e.item.id}
          items={history.data?.items ?? []}
          header={
            <Header variant="h2" counter={history.data ? `(${history.data.total})` : undefined}>
              {t('table')}
            </Header>
          }
          pagination={
            history.data && history.data.total > 0 ? (
              <Pagination
                currentPageIndex={page}
                pagesCount={pages}
                onChange={(e) => goTo(e.detail.currentPageIndex)}
                ariaLabels={{
                  nextPageLabel: t('next'),
                  previousPageLabel: t('prev'),
                  pageLabel: (n) => t('total', { count: history.data?.total ?? 0, page: n, pages }),
                }}
              />
            ) : undefined
          }
          empty={<EmptyState title={t('none')} />}
          columnDefinitions={[
            { id: 'when', header: t('when'), cell: (e) => formatDateTime(e.created_at) },
            {
              id: 'kind',
              header: t('kind'),
              cell: (e) => (
                <span data-testid="history-row">
                  {KIND_LABEL[e.kind]}
                  <Box variant="small" color="text-body-secondary">
                    {e.trigger === 'schedule'
                      ? t('triggerSchedule', { name: e.schedule_name })
                      : e.trigger === 'scheduled_action'
                        ? t('triggerAction', { label: e.scheduled_action_label ?? '' })
                        : t('triggerManual')}
                  </Box>
                </span>
              ),
            },
            {
              id: 'what',
              header: t('what'),
              cell: (e) => (
                <>
                  {e.item.label.project_name} · <Box variant="code">{e.item.label.service_name}</Box> · {e.item.label.environment_name}
                </>
              ),
            },
            {
              id: 'beforeAfter',
              header: t('beforeAfter'),
              cell: (e) => (
                <SpaceBetween direction="horizontal" size="xs">
                  <ServiceStatus state={e.item.previous_state} /> →{' '}
                  {e.item.final_state ? <ServiceStatus state={e.item.final_state} /> : '—'}
                </SpaceBetween>
              ),
            },
            {
              id: 'result',
              header: t('result'),
              cell: (e) => (
                <SpaceBetween size="xxs">
                  <StatusIndicator type={RESULT_TYPE[e.item.result]}>{RESULT_LABEL[e.item.result]}</StatusIndicator>
                  {e.item.error_message && (
                    <Box variant="small" color="text-body-secondary">
                      {e.item.error_message}
                    </Box>
                  )}
                </SpaceBetween>
              ),
            },
            { id: 'duration', header: t('duration'), cell: (e) => formatDuration(e.item.duration_ms) },
            {
              id: 'details',
              header: <span />,
              cell: (e) => {
                const expanded = openId === e.item.id
                return (
                  <Button
                    variant="inline-link"
                    ariaExpanded={expanded}
                    ariaLabel={t(expanded ? 'hideDetails' : 'showDetails', { service: e.item.label.service_name })}
                    onClick={() => setOpenId(expanded ? null : e.item.id)}
                  >
                    {expanded ? t('hide') : t('details')}
                  </Button>
                )
              },
            },
          ]}
        />
        {open && <HistoryDetail entry={open} />}
      </SpaceBetween>
    </ContentLayout>
  )
}

/** Detalhe da operação (identificadores, horários, quem pediu): abre sob demanda sob a tabela. */
function HistoryDetail({ entry }: { entry: HistoryEntry }) {
  const { t } = useTranslation('history')
  const { item, requested_by } = entry
  return (
    <Container header={<Header variant="h2">{item.label.service_name}</Header>}>
      <KeyValuePairs
        columns={3}
        items={[
          { label: t('requestedBy'), value: requested_by },
          { label: t('operation'), value: <Box variant="code">{shortId(item.operation_id)}</Box> },
          { label: t('deployment'), value: item.deployment_id ? <Box variant="code">{shortId(item.deployment_id)}</Box> : '—' },
          { label: t('started'), value: item.started_at ? formatDateTime(item.started_at) : '—' },
          { label: t('finished'), value: item.finished_at ? formatDateTime(item.finished_at) : '—' },
        ]}
      />
    </Container>
  )
}
