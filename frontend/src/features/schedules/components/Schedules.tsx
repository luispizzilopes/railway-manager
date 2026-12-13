import Alert from '@cloudscape-design/components/alert'
import Autosuggest from '@cloudscape-design/components/autosuggest'
import Box from '@cloudscape-design/components/box'
import Button from '@cloudscape-design/components/button'
import ButtonDropdown from '@cloudscape-design/components/button-dropdown'
import Checkbox from '@cloudscape-design/components/checkbox'
import ContentLayout from '@cloudscape-design/components/content-layout'
import Form from '@cloudscape-design/components/form'
import FormField from '@cloudscape-design/components/form-field'
import Header from '@cloudscape-design/components/header'
import Input from '@cloudscape-design/components/input'
import Pagination from '@cloudscape-design/components/pagination'
import RadioGroup from '@cloudscape-design/components/radio-group'
import Select from '@cloudscape-design/components/select'
import SpaceBetween from '@/shared/components/SpaceBetween/SpaceBetween'
import StatusIndicator, { type StatusIndicatorProps } from '@cloudscape-design/components/status-indicator'
import Table from '@cloudscape-design/components/table'
import Tabs from '@cloudscape-design/components/tabs'
import TextFilter from '@cloudscape-design/components/text-filter'
import TimeInput from '@cloudscape-design/components/time-input'
import ToggleButton from '@cloudscape-design/components/toggle-button'
import { useQueries, useQuery } from '@tanstack/react-query'
import { type FormEvent, useMemo, useState } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router'

import { ApiError, api } from '@/shared/api/client'
import type { ActionTarget, Dashboard, Project, RunStatus, ScheduleInput, ScheduleView, ScheduleWindow } from '@/shared/api/types'
import { ConfirmDialog, Modal } from '@/shared/components/Modal/Modal'
import { EmptyState, ErrorState, Skeleton } from '@/shared/components/States/States'
import { i18n } from '@/shared/i18n'
import { errorMessage } from '@/shared/i18n/errors'
import { useCloudscapeStrings } from '@/shared/i18n/CloudscapeI18n'
import { useEnvironment } from '@/shared/hooks/useEnvironment'
import { useFeedbackMutation } from '@/shared/hooks/useFeedbackMutation'
import { useTableCollection } from '@/shared/hooks/useTableCollection'
import { OperationResult } from '@/shared/components/OperationFlow/OperationFlow'
import { DAY_LABEL, KIND_LABEL, RUN_LABEL, formatDays, formatInZone } from '@/shared/lib/format'
import { useSession } from '@/features/auth/lib/session'
import { TIME_HINT } from '@/shared/lib/brand'

/** Fusos mais usados; o campo aceita qualquer nome IANA. */
export const COMMON_TIMEZONES = [
  'America/Sao_Paulo',
  'America/Manaus',
  'America/Fortaleza',
  'America/Recife',
  'America/Belem',
  'America/Cuiaba',
  'America/Rio_Branco',
  'America/Noronha',
  'America/New_York',
  'America/Chicago',
  'America/Los_Angeles',
  'Europe/Lisbon',
  'Europe/London',
  'Europe/Madrid',
  'UTC',
]

const projectName = (projects: Project[] | undefined, id: string) => {
  const p = projects?.find((x) => x.id === id)
  return p ? (p.display_name ?? p.name) : '—'
}

function windowsLabel(windows: ScheduleWindow[]): string {
  return windows.map((w) => `${w.start}–${w.end}`).join(', ')
}

// ---------- ambiente ----------

/** ID → nome do ambiente. */
type EnvironmentNames = Map<string, string>

/** Ambiente de cada serviço gerenciado (ID da instância → nome do ambiente). */
function instanceEnvironments(data: Dashboard | undefined): EnvironmentNames {
  return new Map(
    (data?.projects ?? []).flatMap((p) => p.environments.flatMap((e) => e.instances.map((i) => [i.id, e.environment.name] as const))),
  )
}

/** Ambientes que uma agenda atinge: `null` quando vale para todos os ambientes do projeto. */
function scheduleEnvironments(
  view: ScheduleView,
  environmentName: EnvironmentNames,
  instanceEnvironment: EnvironmentNames,
): string[] | null {
  const target = view.schedule.target
  if (target.type === 'project') {
    if (!target.environment_id) return null
    const name = environmentName.get(target.environment_id)
    return name ? [name] : []
  }
  return [...new Set(target.instance_ids.map((id) => instanceEnvironment.get(id)).filter((n): n is string => Boolean(n)))]
}

/** Ambientes que uma ação pontual atinge: `null` quando vale para todos. */
function actionEnvironments(target: ActionTarget, instanceEnvironment: EnvironmentNames): string[] | null {
  if (target.type !== 'instances') return target.environment_name ? [target.environment_name] : null
  return [...new Set(target.instance_ids.map((id) => instanceEnvironment.get(id)).filter((n): n is string => Boolean(n)))]
}

/** A agenda/ação aparece no ambiente selecionado quando o atinge (ou atinge todos). */
const touches = (names: string[] | null, selected: string | null) => selected === null || names === null || names.includes(selected)

// ---------- editor ----------

interface Draft {
  project_id: string
  name: string
  timezone: string
  days: number[]
  windows: ScheduleWindow[]
  targetType: 'project' | 'instances'
  environment_id: string
  instance_ids: string[]
}

function draftFrom(view: ScheduleView | null, defaultTimezone: string, projectId: string): Draft {
  if (!view) {
    return {
      project_id: projectId,
      name: '',
      timezone: defaultTimezone,
      days: [0, 1, 2, 3, 4],
      windows: [{ start: '07:00', end: '12:00' }],
      targetType: 'project',
      environment_id: '',
      instance_ids: [],
    }
  }
  const s = view.schedule
  return {
    project_id: s.project_id,
    name: s.name,
    timezone: s.timezone,
    days: s.days,
    windows: s.windows,
    targetType: s.target.type,
    environment_id: s.target.type === 'project' ? (s.target.environment_id ?? '') : '',
    instance_ids: s.target.type === 'instances' ? s.target.instance_ids : [],
  }
}

/** Erros que impedem enviar o formulário. */
export function draftErrors(d: Draft): string[] {
  const errors: string[] = []
  const t = i18n.getFixedT(null, 'schedules')
  if (!d.project_id) errors.push(t('errors.project'))
  if (!d.name.trim()) errors.push(t('errors.name'))
  if (d.days.length === 0) errors.push(t('errors.days'))
  if (d.windows.length === 0) errors.push(t('errors.windows'))
  d.windows.forEach((w, i) => {
    if (!/^\d{2}:\d{2}$/.test(w.start) || !/^\d{2}:\d{2}$/.test(w.end)) errors.push(t('errors.incomplete', { n: i + 1 }))
    else if (w.start === w.end) errors.push(t('errors.same', { n: i + 1 }))
  })
  if (d.targetType === 'instances' && d.instance_ids.length === 0) errors.push(t('errors.instances'))
  return errors
}

function toInput(d: Draft): ScheduleInput {
  return {
    project_id: d.project_id,
    name: d.name.trim(),
    timezone: d.timezone.trim(),
    days: [...d.days].sort((a, b) => a - b),
    windows: d.windows,
    target:
      d.targetType === 'project'
        ? { type: 'project', environment_id: d.environment_id || null }
        : { type: 'instances', instance_ids: d.instance_ids },
  }
}

export function ScheduleEditor({
  view,
  projects,
  defaultTimezone,
  onSaved,
  onClose,
}: {
  view: ScheduleView | null
  projects: Project[]
  defaultTimezone: string
  onSaved: (saved: ScheduleView) => void
  onClose: () => void
}) {
  const { t } = useTranslation('schedules')
  const scope = useEnvironment()
  const [draft, setDraft] = useState<Draft>(() => draftFrom(view, defaultTimezone, projects[0]?.id ?? ''))
  const [touched, setTouched] = useState(false)
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }))

  const environments = useQuery({
    queryKey: ['environments', draft.project_id],
    queryFn: () => api.environments(draft.project_id),
    enabled: Boolean(draft.project_id),
  })
  // Agenda nova usa o ambiente do cabeçalho (o ID dele neste projeto); a edição mantém o ambiente já gravado.
  const headerEnv = scope.name !== null ? environments.data?.environments.find((e) => e.name === scope.name) : undefined
  const effective: Draft = view ? draft : { ...draft, environment_id: headerEnv?.id ?? '' }
  const missingEnv = !view && scope.name !== null && draft.targetType === 'project' && environments.isSuccess && !headerEnv
  const errors = [...draftErrors(effective), ...(missingEnv ? [t('errors.environment', { name: scope.name })] : [])]
  const envLabel = effective.environment_id
    ? (environments.data?.environments.find((e) => e.id === effective.environment_id)?.name ?? scope.name ?? '')
    : t('editor.allEnvs')
  const instances = useQuery({
    queryKey: ['instances', draft.project_id],
    queryFn: () => api.instances(draft.project_id),
    enabled: Boolean(draft.project_id),
  })

  const save = useFeedbackMutation({
    mutationFn: (input: ScheduleInput) =>
      view ? api.updateSchedule(view.schedule.id, input) : api.createSchedule(input),
    success: view ? t('editor.updated') : t('editor.created'),
    invalidate: [[]],
    onSuccess: (saved) => onSaved(saved),
  })

  function submit(e: FormEvent) {
    e.preventDefault()
    setTouched(true)
    if (errors.length > 0 || (!view && scope.name !== null && draft.targetType === 'project' && !headerEnv)) return
    save.mutate(toInput(effective))
  }

  const conflicts =
    save.error instanceof ApiError && Array.isArray(save.error.details?.conflicts)
      ? (save.error.details.conflicts as number[])
      : []

  const toggleDay = (day: number) =>
    set({ days: draft.days.includes(day) ? draft.days.filter((d) => d !== day) : [...draft.days, day] })
  const setWindow = (i: number, patch: Partial<ScheduleWindow>) =>
    set({ windows: draft.windows.map((w, j) => (j === i ? { ...w, ...patch } : w)) })
  const toggleInstance = (id: string) =>
    set({
      instance_ids: draft.instance_ids.includes(id)
        ? draft.instance_ids.filter((x) => x !== id)
        : [...draft.instance_ids, id],
    })
  const projectOptions = projects.map((p) => ({ value: p.id, label: p.display_name ?? p.name }))
  // Serviços do ambiente selecionado; os já marcados (edição) continuam visíveis.
  const offeredInstances = (instances.data?.instances ?? []).filter(
    (v) => scope.matches(v.environment.name) || draft.instance_ids.includes(v.instance.id),
  )

  return (
    <Modal
      title={view ? t('editor.titleEdit') : t('editor.titleNew')}
      onClose={onClose}
      size="large"
      footer={
        <>
          <Button variant="link" onClick={onClose}>
            {t('ui.cancel', { ns: 'common' })}
          </Button>
          <Button variant="primary" form="schedule-form" formAction="submit" loading={save.isPending}>
            {view ? t('editor.save') : t('editor.create')}
          </Button>
        </>
      }
    >
      <form id="schedule-form" onSubmit={submit} aria-label={t('editor.label')}>
        <Form>
          <SpaceBetween size="l">
            <SpaceBetween size="m">
              <FormField stretch label={t('editor.name')}>
                <Input value={draft.name} placeholder={t('editor.namePlaceholder')} onChange={(e) => set({ name: e.detail.value })} />
              </FormField>
              <FormField stretch label={t('editor.project')}>
                <Select
                  selectedOption={projectOptions.find((o) => o.value === draft.project_id) ?? null}
                  options={projectOptions}
                  disabled={Boolean(view)}
                  onChange={(e) => set({ project_id: e.detail.selectedOption.value ?? '', environment_id: '', instance_ids: [] })}
                />
              </FormField>
              <FormField stretch label={t('editor.timezone')}>
                <Autosuggest
                  value={draft.timezone}
                  options={COMMON_TIMEZONES.map((tz) => ({ value: tz }))}
                  enteredTextLabel={(v) => v}
                  onChange={(e) => set({ timezone: e.detail.value })}
                />
              </FormField>
            </SpaceBetween>

            <FormField stretch label={t('editor.target')}>
              <RadioGroup
                value={draft.targetType}
                onChange={(e) => set({ targetType: e.detail.value as Draft['targetType'] })}
                items={[
                  { value: 'project', label: t('editor.wholeProject') },
                  { value: 'instances', label: t('editor.selectedServices') },
                ]}
              />
            </FormField>
            {draft.targetType === 'project' ? (
              <FormField
                stretch
                label={t('editor.environment')}
                description={`${view ? t('editor.envKept') : t('environment.fromHeader', { ns: 'common' })} ${t('editor.envHint')}`}
              >
                <Box data-testid="schedule-environment" variant="code">
                  {envLabel}
                </Box>
              </FormField>
            ) : (
              <SpaceBetween size="xs">
                <div role="group" aria-label={t('editor.services')}>
                  <SpaceBetween size="xs">
                    {offeredInstances.map((v) => (
                      <Checkbox
                        key={v.instance.id}
                        checked={draft.instance_ids.includes(v.instance.id)}
                        onChange={() => toggleInstance(v.instance.id)}
                        description={v.environment.name}
                      >
                        {v.service.name}
                      </Checkbox>
                    ))}
                  </SpaceBetween>
                </div>
                {instances.data && offeredInstances.length === 0 && <Box color="text-body-secondary">{t('editor.noServices')}</Box>}
              </SpaceBetween>
            )}

            <FormField stretch label={t('editor.daysTitle')}>
              <div role="group" aria-label={t('editor.weekdays')}>
                <SpaceBetween direction="horizontal" size="xs">
                  {DAY_LABEL.map((label, day) => (
                    <ToggleButton key={day} pressed={draft.days.includes(day)} onChange={() => toggleDay(day)}>
                      {label}
                    </ToggleButton>
                  ))}
                </SpaceBetween>
              </div>
            </FormField>

            <FormField stretch label={t('editor.onTimes')} description={t('editor.windowHint')}>
              <SpaceBetween size="xs">
                {draft.windows.map((w, i) => (
                  <div key={i} data-testid="window-row">
                    <SpaceBetween direction="horizontal" size="xs" alignItems="center">
                      <Box color="text-body-secondary">{t('editor.window', { n: i + 1 })}</Box>
                      <TimeInput
                        format="hh:mm"
                        use24Hour
                        placeholder={TIME_HINT}
                        ariaLabel={t('editor.startOf', { n: i + 1 })}
                        invalid={conflicts.includes(i + 1)}
                        value={w.start}
                        onChange={(e) => setWindow(i, { start: e.detail.value })}
                      />
                      <Box color="text-body-secondary">{t('editor.until')}</Box>
                      <TimeInput
                        format="hh:mm"
                        use24Hour
                        placeholder={TIME_HINT}
                        ariaLabel={t('editor.endOf', { n: i + 1 })}
                        invalid={conflicts.includes(i + 1)}
                        value={w.end}
                        onChange={(e) => setWindow(i, { end: e.detail.value })}
                      />
                      {w.end < w.start && <Box color="text-body-secondary">{t('editor.nextDay')}</Box>}
                      <Button
                        variant="inline-link"
                        formAction="none"
                        ariaLabel={t('editor.removeWindow', { n: i + 1 })}
                        onClick={() => set({ windows: draft.windows.filter((_, j) => j !== i) })}
                      >
                        {t('editor.remove')}
                      </Button>
                    </SpaceBetween>
                  </div>
                ))}
                <div>
                  <Button formAction="none" onClick={() => set({ windows: [...draft.windows, { start: '13:00', end: '18:00' }] })}>
                    {t('editor.addWindow')}
                  </Button>
                </div>
              </SpaceBetween>
            </FormField>

            {touched && errors.length > 0 && (
              <Alert type="error">
                <span role="alert">{errors.join(' ')}</span>
              </Alert>
            )}
            <ErrorState error={save.error} />
          </SpaceBetween>
        </Form>
      </form>
    </Modal>
  )
}

// ---------- detalhe ----------

const RUN_TYPE: Record<RunStatus, StatusIndicatorProps.Type> = {
  pending: 'pending',
  executed: 'success',
  late: 'warning',
  skipped: 'stopped',
  missed: 'warning',
  failed: 'error',
}

export function ScheduleDetail({ view, onClose }: { view: ScheduleView; onClose: () => void }) {
  const { t } = useTranslation('schedules')
  const runs = useQuery({ queryKey: ['schedule-runs', view.schedule.id], queryFn: () => api.scheduleRuns(view.schedule.id) })
  const [operation, setOperation] = useState<string | null>(null)
  const tz = view.schedule.timezone
  if (operation) return <OperationResult operationId={operation} onClose={() => setOperation(null)} />
  return (
    <Modal
      title={view.schedule.name}
      onClose={onClose}
      size="large"
      footer={
        <Button variant="primary" onClick={onClose}>
          {t('ui.close', { ns: 'common' })}
        </Button>
      }
    >
      <SpaceBetween size="l">
        <Box color="text-body-secondary">
          {formatDays(view.schedule.days)} · {windowsLabel(view.schedule.windows)} · {tz}
        </Box>
        <Table
          variant="embedded"
          ariaLabels={{ tableLabel: t('detail.next') }}
          header={<Header variant="h3">{t('detail.next')}</Header>}
          items={view.next_runs}
          trackBy={(o) => o.at + o.action}
          empty={<Box color="text-body-secondary">{t('detail.pausedNone')}</Box>}
          columnDefinitions={[
            { id: 'action', header: t('detail.action'), cell: (o) => <span data-testid="next-run">{KIND_LABEL[o.action]}</span> },
            { id: 'at', header: t('detail.time'), cell: (o) => <Box variant="code">{formatInZone(o.at, tz)}</Box> },
          ]}
        />
        <SpaceBetween size="xs">
          <ErrorState error={runs.error} />
          <Table
            variant="embedded"
            loading={runs.isPending}
            loadingText={t('loading')}
            ariaLabels={{ tableLabel: t('detail.table') }}
            header={<Header variant="h3">{t('detail.last')}</Header>}
            items={runs.data?.items ?? []}
            trackBy="id"
            empty={<Box color="text-body-secondary">{t('detail.noRuns')}</Box>}
            columnDefinitions={[
              { id: 'time', header: t('detail.time'), cell: (r) => <Box variant="code">{formatInZone(r.scheduled_for, tz)}</Box> },
              { id: 'action', header: t('detail.action'), cell: (r) => KIND_LABEL[r.action] },
              {
                id: 'status',
                header: t('detail.status'),
                cell: (r) => (
                  <SpaceBetween size="xxs">
                    <StatusIndicator type={RUN_TYPE[r.status]}>{RUN_LABEL[r.status]}</StatusIndicator>
                    {r.message && (
                      <Box variant="small" color="text-body-secondary">
                        {r.message}
                      </Box>
                    )}
                  </SpaceBetween>
                ),
              },
              {
                id: 'operation',
                header: <span />,
                cell: (r) =>
                  r.operation_id ? (
                    <Button variant="inline-link" onClick={() => setOperation(r.operation_id)}>
                      {t('detail.viewOperation')}
                    </Button>
                  ) : null,
              },
            ]}
          />
        </SpaceBetween>
      </SpaceBetween>
    </Modal>
  )
}

// ---------- ações agendadas pontuais ----------

/** Ações pendentes criadas pelo console (`stop all --at 18:00`), com cancelamento. */
export function PendingActions() {
  const { t } = useTranslation('schedules')
  const canCancel = useSession().can('operator')
  const scope = useEnvironment()
  const dashboard = useQuery({ queryKey: ['dashboard'], queryFn: api.dashboard })
  const actions = useQuery({
    queryKey: ['scheduled-actions', 'pending'],
    queryFn: () => api.scheduledActions('pending'),
    refetchInterval: 60_000,
  })
  const cancel = useFeedbackMutation({
    mutationFn: (id: string) => api.cancelScheduledAction(id),
    success: t('pending.cancelled'),
    invalidate: [['scheduled-actions']],
  })
  const byInstance = useMemo(() => instanceEnvironments(dashboard.data), [dashboard.data])
  const items = (actions.data?.items ?? []).filter((a) => touches(actionEnvironments(a.target, byInstance), scope.name))
  if ((!actions.data && !actions.error) || !scope.ready) return <Skeleton label={t('pending.loading')} />
  return (
    <section aria-label={t('pending.label')}>
      <SpaceBetween size="m">
        <Box color="text-body-secondary">
          <Trans t={t} i18nKey="pending.hint" components={{ 1: <code /> }} />
        </Box>
        <ErrorState error={actions.error ?? cancel.error} />
        <Table
          variant="container"
          ariaLabels={{ tableLabel: t('pending.label') }}
          header={<Header variant="h2" counter={`(${items.length})`}>{t('pending.label')}</Header>}
          items={items}
          trackBy="id"
          empty={<EmptyState title={t('pending.none')} />}
          columnDefinitions={[
            { id: 'action', header: t('pending.action'), cell: (a) => <span data-testid="pending-action">{KIND_LABEL[a.kind]}</span> },
            { id: 'target', header: t('pending.target'), cell: (a) => a.label },
            { id: 'when', header: t('pending.when'), cell: (a) => <Box variant="code">{formatInZone(a.run_at, actions.data!.default_timezone)}</Box> },
            { id: 'note', header: t('pending.note'), cell: (a) => a.note ?? '' },
            {
              id: 'cancel',
              header: <span />,
              cell: (a) =>
                canCancel ? (
                  <Button variant="inline-link" disabled={cancel.isPending} onClick={() => cancel.mutate(a.id)}>
                    {t('pending.cancel')}
                  </Button>
                ) : null,
            },
          ]}
        />
      </SpaceBetween>
    </section>
  )
}

// ---------- lista ----------

export function Schedules() {
  const { t } = useTranslation('schedules')
  const strings = useCloudscapeStrings()
  const schedules = useQuery({ queryKey: ['schedules'], queryFn: () => api.schedules() })
  const projects = useQuery({ queryKey: ['projects'], queryFn: api.projects })
  const scope = useEnvironment()
  const dashboard = useQuery({ queryKey: ['dashboard'], queryFn: api.dashboard })
  const [editing, setEditing] = useState<ScheduleView | 'new' | null>(null)
  const [detail, setDetail] = useState<ScheduleView | null>(null)
  const [removing, setRemoving] = useState<ScheduleView | null>(null)
  const [warnings, setWarnings] = useState<string[]>([])
  const [params, setParams] = useSearchParams()
  const tab = params.get('aba') === 'acoes' ? 'actions' : 'schedules'
  const pending = useQuery({
    queryKey: ['scheduled-actions', 'pending'],
    queryFn: () => api.scheduledActions('pending'),
    refetchInterval: 60_000,
  })

  const session = useSession()
  const canOperate = session.can('operator')
  const canManage = session.can('admin')
  const toggle = useFeedbackMutation({
    mutationFn: (view: ScheduleView) =>
      view.schedule.enabled ? api.pauseSchedule(view.schedule.id) : api.resumeSchedule(view.schedule.id),
    success: (_, view) => (view.schedule.enabled ? t('pausedDone') : t('resumedDone')),
    invalidate: [['schedules']],
  })
  const remove = useFeedbackMutation({
    mutationFn: (id: string) => api.deleteSchedule(id),
    success: t('deleted'),
    invalidate: [[]],
    onSuccess: () => setRemoving(null),
  })

  // Nome dos ambientes-alvo: mesmas consultas (e cache) do editor e do detalhe do projeto.
  const projectIds = [...new Set((schedules.data?.schedules ?? []).map((v) => v.schedule.project_id))]
  const environmentLists = useQueries({
    queries: projectIds.map((id) => ({ queryKey: ['environments', id], queryFn: () => api.environments(id) })),
  })
  const environmentName = new Map(environmentLists.flatMap((q) => (q.data?.environments ?? []).map((e) => [e.id, e.name] as const)))
  const byInstance = useMemo(() => instanceEnvironments(dashboard.data), [dashboard.data])
  const scopeReady = scope.ready && environmentLists.every((q) => !q.isPending)
  const targetsOf = (v: ScheduleView) => scheduleEnvironments(v, environmentName, byInstance)
  const list = scopeReady ? (schedules.data?.schedules ?? []).filter((v) => touches(targetsOf(v), scope.name)) : []
  const projectList = useMemo(() => projects.data?.projects ?? [], [projects.data])
  const { items, filteredItemsCount, collectionProps, filterProps, paginationProps, actions } = useTableCollection('schedules', list, {
    filtering: { filteringFunction: (v, text) => v.schedule.name.toLowerCase().includes(text.trim().toLowerCase()) },
    selection: {},
  })
  const selected = collectionProps.selectedItems?.[0]
  const newButton = (
    <Button variant="primary" disabled={projectList.length === 0} onClick={() => setEditing('new')}>
      {t('new')}
    </Button>
  )

  const schedulesTab = (
    <SpaceBetween size="m">
      <ErrorState error={schedules.error ?? toggle.error} />
      {warnings.length > 0 && (
        <Alert type="warning" dismissible onDismiss={() => setWarnings([])} dismissAriaLabel={t('dismiss')}>
          <span role="status">{t('warnings', { warnings: warnings.join(' ') })}</span>
        </Alert>
      )}
      {(schedules.isPending || (schedules.data && !scopeReady)) && <Skeleton label={t('loading')} />}
      {schedules.data && scopeReady && list.length === 0 && (
        <EmptyState title={t('emptyTitle')} action={canManage ? newButton : undefined}>
          {canManage ? t('emptyAdmin') : t('emptyViewer')}
        </EmptyState>
      )}
      {list.length > 0 && (
        <Table
          {...collectionProps}
          variant="container"
          selectionType="single"
          trackBy={(v) => v.schedule.id}
          items={items}
          ariaLabels={{
            tableLabel: t('table'),
            selectionGroupLabel: t('table'),
            itemSelectionLabel: (_, v) => v.schedule.name,
            allItemsSelectionLabel: () => t('table'),
          }}
          header={
            <Header
              variant="h2"
              counter={`(${list.length})`}
              actions={
                (canOperate || canManage) && (
                  <ButtonDropdown
                    disabled={!selected}
                    items={[
                      ...(canOperate
                        ? [{ id: 'toggle', text: selected?.schedule.enabled ? t('pause') : t('resume') }]
                        : []),
                      ...(canManage
                        ? [
                            { id: 'edit', text: t('edit') },
                            { id: 'delete', text: t('delete') },
                          ]
                        : []),
                    ]}
                    onItemClick={(e) => {
                      if (!selected) return
                      if (e.detail.id === 'toggle') toggle.mutate(selected)
                      else if (e.detail.id === 'edit') setEditing(selected)
                      else if (e.detail.id === 'delete') setRemoving(selected)
                    }}
                  >
                    {t('actions')}
                  </ButtonDropdown>
                )
              }
            >
              {t('table')}
            </Header>
          }
          filter={<TextFilter {...filterProps} {...strings.textFilter} countText={strings.textFilter.countText(filteredItemsCount ?? 0)} />}
          pagination={<Pagination {...paginationProps} />}
          empty={<EmptyState title={t('table')} action={<Button onClick={() => actions.setFiltering('')}>{strings.textFilter.filteringClearAriaLabel}</Button>} />}
          footer={<Box color="text-body-secondary" variant="small">{t('note')}</Box>}
          columnDefinitions={[
            {
              id: 'name',
              header: t('schedule'),
              cell: (view) => (
                <span data-testid="schedule-row">
                  <Button variant="inline-link" onClick={() => setDetail(view)}>
                    {view.schedule.name}
                  </Button>
                </span>
              ),
            },
            { id: 'project', header: t('project'), cell: (v) => projectName(projectList, v.schedule.project_id) },
            {
              id: 'environment',
              header: t('editor.environment'),
              cell: (v) => targetsOf(v)?.join(', ') || t('editor.allEnvs'),
            },
            { id: 'days', header: t('days'), cell: (v) => formatDays(v.schedule.days) },
            { id: 'windows', header: t('windows'), cell: (v) => <Box variant="code">{windowsLabel(v.schedule.windows)}</Box> },
            {
              id: 'next',
              header: t('nextRun'),
              cell: (v) => {
                const next = v.next_runs[0]
                return next ? (
                  <>
                    {KIND_LABEL[next.action]} · <Box variant="code">{formatInZone(next.at, v.schedule.timezone)}</Box>
                  </>
                ) : (
                  '—'
                )
              },
            },
            {
              id: 'status',
              header: t('status'),
              cell: (v) => (
                <SpaceBetween size="xxs">
                  <StatusIndicator type={v.schedule.enabled ? 'success' : 'stopped'}>{v.schedule.enabled ? t('active') : t('paused')}</StatusIndicator>
                  {v.schedule.paused_reason && (
                    <Box variant="small" color="text-body-secondary">
                      {v.schedule.paused_reason}
                    </Box>
                  )}
                </SpaceBetween>
              ),
            },
          ]}
        />
      )}
    </SpaceBetween>
  )

  return (
    <ContentLayout
      header={
        <Header variant="h1" description={t('subtitle')} actions={tab === 'schedules' && canManage ? newButton : undefined}>
          {t('title')}
        </Header>
      }
    >
      <Tabs
        ariaLabel={t('sections')}
        activeTabId={tab}
        onChange={(e) => setParams(e.detail.activeTabId === 'actions' ? { aba: 'acoes' } : {}, { replace: true })}
        tabs={[
          {
            id: 'schedules',
            label: schedules.data && scopeReady ? `${t('tabSchedules')} (${list.length})` : t('tabSchedules'),
            content: tab === 'schedules' ? schedulesTab : null,
          },
          {
            id: 'actions',
            label: pending.data ? `${t('tabActions')} (${pending.data.items.length})` : t('tabActions'),
            content: tab === 'actions' ? <PendingActions /> : null,
          },
        ]}
      />
      {editing && (
        <ScheduleEditor
          view={editing === 'new' ? null : editing}
          projects={projectList}
          defaultTimezone={schedules.data?.default_timezone ?? 'America/Sao_Paulo'}
          onSaved={(saved) => {
            setWarnings(saved.warnings)
            setEditing(null)
          }}
          onClose={() => setEditing(null)}
        />
      )}
      {detail && <ScheduleDetail view={detail} onClose={() => setDetail(null)} />}
      {removing && (
        <ConfirmDialog
          title={t('deleteTitle')}
          message={
            <p>
              <Trans t={t} i18nKey="deleteMessage" values={{ name: removing.schedule.name }} components={{ 1: <strong /> }} />
            </p>
          }
          confirmLabel={t('delete')}
          danger
          busy={remove.isPending}
          error={remove.error ? errorMessage(remove.error) : undefined}
          onConfirm={() => remove.mutate(removing.schedule.id)}
          onClose={() => setRemoving(null)}
        />
      )}
    </ContentLayout>
  )
}
