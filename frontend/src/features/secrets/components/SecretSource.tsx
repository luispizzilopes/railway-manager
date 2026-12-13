// Detalhe de uma fonte de segredo: vínculos, agenda, rotação/reaplicação com plano e
// confirmação, acompanhamento por vínculo e histórico.

import Alert from '@cloudscape-design/components/alert'
import Box from '@cloudscape-design/components/box'
import Button from '@cloudscape-design/components/button'
import Container from '@cloudscape-design/components/container'
import ContentLayout from '@cloudscape-design/components/content-layout'
import Form from '@cloudscape-design/components/form'
import FormField from '@cloudscape-design/components/form-field'
import Header from '@cloudscape-design/components/header'
import Input from '@cloudscape-design/components/input'
import RadioGroup from '@cloudscape-design/components/radio-group'
import Select, { type SelectProps } from '@cloudscape-design/components/select'
import SpaceBetween from '@/shared/components/SpaceBetween/SpaceBetween'
import Table from '@cloudscape-design/components/table'
import Textarea from '@cloudscape-design/components/textarea'
import Toggle from '@cloudscape-design/components/toggle'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { type FormEvent, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useParams } from 'react-router'

import { useBreadcrumbTail } from '@/app/layout/breadcrumbs'
import { api } from '@/shared/api/client'
import type {
  BindingMode,
  BindingView,
  RotationKind,
  SecretCharset,
  SecretField,
  SecretPlan,
  SourceDetail,
  SourceTarget,
} from '@/shared/api/types'
import { ConfirmDialog, Modal } from '@/shared/components/Modal/Modal'
import { RouterLink } from '@/shared/components/RouterLink/RouterLink'
import { ServiceStatus } from '@/shared/components/ServiceStatus/ServiceStatus'
import { EmptyState, ErrorState, Skeleton } from '@/shared/components/States/States'
import { EnvironmentMismatch } from '@/shared/components/EnvironmentNotice/EnvironmentNotice'
import { useEnvironment } from '@/shared/hooks/useEnvironment'
import { useFeedbackMutation } from '@/shared/hooks/useFeedbackMutation'
import { errorMessage } from '@/shared/i18n/errors'
import { formatDateTime, relativeTime } from '@/shared/lib/format'
import { useSession } from '@/features/auth/lib/session'
import { FIELDS, MODES, maskedPreview, templateProblem, usesReference, validLength, validVariableName } from '@/features/secrets/lib/secrets'
import { GeneratorFields, StatusChip, TargetLabel } from './Secrets'

const pick = (options: SelectProps.Option[], value: string) => options.find((o) => o.value === value) ?? null

function BindingDialog({
  source,
  binding,
  onClose,
}: {
  source: SourceDetail
  binding?: BindingView
  onClose: () => void
}) {
  const { t } = useTranslation('secrets')
  const kind: SourceTarget['kind'] = source.target.kind
  const scope = useEnvironment()
  const projects = useQuery({ queryKey: ['projects'], queryFn: api.projects })
  const [project, setProject] = useState(binding ? '' : source.project_id)
  const instances = useQuery({
    queryKey: ['instances', project || 'all'],
    queryFn: async () => {
      if (project) return (await api.instances(project)).instances
      const all = await Promise.all((projects.data?.projects ?? []).map((p) => api.instances(p.id)))
      return all.flatMap((r) => r.instances)
    },
    enabled: Boolean(project) || Boolean(projects.data),
  })
  const [instance, setInstance] = useState(binding?.service_instance_id ?? '')
  const [variable, setVariable] = useState(binding?.variable_name ?? '')
  const [mode, setMode] = useState<BindingMode>(binding?.mode ?? 'template')
  const [field, setField] = useState<SecretField>(binding?.field ?? FIELDS[kind][0])
  const [template, setTemplate] = useState(binding?.template ?? '')

  const save = useFeedbackMutation({
    mutationFn: () => {
      const input = {
        service_instance_id: instance,
        variable_name: variable.trim(),
        mode,
        field: mode === 'template' ? null : field,
        template: mode === 'template' ? template : null,
      }
      return binding ? api.updateSecretBinding(binding.id, input) : api.addSecretBinding(source.id, input)
    },
    success: t('binding.saved'),
    invalidate: [['secret-source', source.id], ['secret-sources']],
    onSuccess: onClose,
  })

  const nameInvalid = variable.length > 0 && !validVariableName(variable)
  const problem = mode === 'template' ? templateProblem(template, kind) : null
  const problemText =
    problem && template.length > 0
      ? problem.problem === 'unknown'
        ? t('binding.unknownPlaceholder', { name: problem.name })
        : t('binding.noPlaceholder')
      : undefined
  const ready = instance && variable && !nameInvalid && !problem

  function submit(e: FormEvent) {
    e.preventDefault()
    save.mutate()
  }

  const projectOptions: SelectProps.Option[] = [
    ...(binding ? [{ value: '', label: t('binding.allProjects') }] : []),
    ...(projects.data?.projects ?? []).map((pr) => ({ value: pr.id, label: pr.display_name ?? pr.name })),
  ]
  const choose: SelectProps.Option = { value: '', label: t('create.choose') }
  // Serviços do ambiente do cabeçalho; o já vinculado (edição) continua na lista.
  const offered = (instances.data ?? []).filter((v) => scope.matches(v.environment.name) || v.instance.id === binding?.service_instance_id)
  const instanceOptions: SelectProps.Option[] = [
    choose,
    ...offered.map((v) => ({
      value: v.instance.id,
      label: t('binding.instanceOption', { service: v.service.name, environment: v.environment.name }),
    })),
  ]
  const fieldOptions: SelectProps.Option[] = FIELDS[kind].map((f) => ({ value: f, label: t(`field.${f}`) }))

  return (
    <Modal title={binding ? t('binding.editTitle') : t('binding.addTitle')} onClose={onClose} size="large">
      <form onSubmit={submit} aria-label={t('binding.label')}>
        <Form
          actions={
            <Button variant="primary" formAction="submit" loading={save.isPending} disabled={!ready}>
              {t('binding.submit')}
            </Button>
          }
        >
          <SpaceBetween size="m">
            <FormField stretch label={t('binding.project')}>
              <Select
                selectedOption={pick(projectOptions, project)}
                options={projectOptions}
                onChange={(e) => {
                  setProject(e.detail.selectedOption.value ?? '')
                  setInstance('')
                }}
              />
            </FormField>
            <FormField stretch label={t('binding.instance')} description={t('binding.instanceHint')}>
              <Select selectedOption={pick(instanceOptions, instance) ?? choose} options={instanceOptions} onChange={(e) => setInstance(e.detail.selectedOption.value ?? '')} />
            </FormField>
            <FormField stretch label={t('binding.variable')} description={t('binding.variableHint')} errorText={nameInvalid ? t('binding.variableInvalid') : undefined}>
              <Input value={variable} autoComplete={false} spellcheck={false} invalid={nameInvalid} onChange={(e) => setVariable(e.detail.value)} />
            </FormField>
            <FormField stretch label={t('binding.mode')} description={t(`modeHint.${mode}`)}>
              <RadioGroup value={mode} onChange={(e) => setMode(e.detail.value as BindingMode)} items={MODES.map((m) => ({ value: m, label: t(`mode.${m}`) }))} />
            </FormField>
            {mode === 'template' ? (
              <>
                <FormField stretch label={t('binding.template')} description={t('binding.templateHint')} errorText={problemText}>
                  <Textarea rows={3} spellcheck={false} value={template} invalid={Boolean(problemText)} onChange={(e) => setTemplate(e.detail.value)} />
                </FormField>
                <div role="group" aria-label={t('binding.placeholders')}>
                  <SpaceBetween direction="horizontal" size="xs">
                    {FIELDS[kind].map((f) => (
                      <Button key={f} formAction="none" onClick={() => setTemplate((v) => `${v}{{${f}}}`)}>
                        {`{{${f}}}`}
                      </Button>
                    ))}
                  </SpaceBetween>
                </div>
                {template && (
                  <div>
                    <Box color="text-body-secondary">{t('binding.preview')}</Box>
                    <Box variant="code">
                      <span data-testid="template-preview">{maskedPreview(template)}</span>
                    </Box>
                  </div>
                )}
                {usesReference(template) && (
                  <Alert type="warning">
                    <span role="status">{t('binding.referenceWarning')}</span>
                  </Alert>
                )}
              </>
            ) : (
              <FormField stretch label={t('binding.field')}>
                <Select selectedOption={pick(fieldOptions, field)} options={fieldOptions} onChange={(e) => setField(e.detail.selectedOption.value as SecretField)} />
              </FormField>
            )}
          </SpaceBetween>
        </Form>
      </form>
    </Modal>
  )
}

function ScheduleForm({ source }: { source: SourceDetail }) {
  const { t } = useTranslation('secrets')
  const [enabled, setEnabled] = useState(source.schedule?.enabled ?? false)
  const [days, setDays] = useState(String(source.schedule?.interval_days ?? 30))
  const save = useFeedbackMutation({
    mutationFn: () => api.updateSecretSource(source.id, { schedule: { interval_days: Number(days), enabled } }),
    success: t('schedule.saved'),
    invalidate: [['secret-source', source.id], ['secret-sources']],
  })
  const valid = Number.isInteger(Number(days)) && Number(days) >= 1 && Number(days) <= 365

  function submit(e: FormEvent) {
    e.preventDefault()
    save.mutate()
  }

  return (
    <form onSubmit={submit} aria-label={t('schedule.label')}>
      <Form
        actions={
          <Button variant="primary" formAction="submit" loading={save.isPending} disabled={!valid}>
            {t('schedule.submit')}
          </Button>
        }
      >
        <SpaceBetween size="m">
          <Toggle checked={enabled} onChange={(e) => setEnabled(e.detail.checked)}>
            {t('schedule.enabled')}
          </Toggle>
          <FormField stretch label={t('schedule.interval')} description={t('schedule.intervalHint')} errorText={valid ? undefined : t('schedule.intervalInvalid')}>
            <Input type="number" inputMode="numeric" value={days} invalid={!valid} onChange={(e) => setDays(e.detail.value)} />
          </FormField>
          {source.schedule?.enabled && source.schedule.next_rotation_at && (
            <Box color="text-body-secondary">{t('schedule.next', { when: formatDateTime(source.schedule.next_rotation_at) })}</Box>
          )}
        </SpaceBetween>
      </Form>
    </form>
  )
}

function GeneratorForm({ source, length, charset }: { source: string; length: number; charset: SecretCharset }) {
  const { t } = useTranslation('secrets')
  const [len, setLen] = useState(String(length))
  const [chars, setChars] = useState<SecretCharset>(charset)
  const save = useFeedbackMutation({
    mutationFn: () => api.updateSecretSource(source, { secret_length: Number(len), secret_charset: chars }),
    success: t('generator.saved'),
    invalidate: [['secret-source', source], ['secret-sources']],
  })

  function submit(e: FormEvent) {
    e.preventDefault()
    save.mutate()
  }

  return (
    <form onSubmit={submit} aria-label={t('generator.title')}>
      <Form
        actions={
          <Button variant="primary" formAction="submit" loading={save.isPending} disabled={!validLength(len)}>
            {t('generator.submit')}
          </Button>
        }
      >
        <SpaceBetween size="m">
          <Box color="text-body-secondary">{t('generator.body')}</Box>
          <GeneratorFields length={len} charset={chars} onLength={setLen} onCharset={setChars} />
        </SpaceBetween>
      </Form>
    </form>
  )
}

function PlanDialog({
  plan,
  busy,
  error,
  onConfirm,
  onClose,
}: {
  plan: SecretPlan
  busy: boolean
  error: string | null
  onConfirm: () => void
  onClose: () => void
}) {
  const { t } = useTranslation('secrets')
  const rotate = plan.kind === 'rotate'
  type Row = { id: string; testid: string; service: string; context: string; variable: string; redeploy: string; warning?: string | null }
  const rows: Row[] = [
    ...(plan.source
      ? [{ id: 'source', testid: 'plan-source', service: plan.source.service_name, context: t('plan.origin'), variable: plan.source.variable_name, redeploy: t(`redeploy.${plan.source.redeploy}`) }]
      : []),
    ...plan.bindings.map((b) => ({
      id: b.binding_id,
      testid: 'plan-binding',
      service: b.service_name,
      context: b.environment_name,
      variable: b.variable_name,
      redeploy: t(`redeploy.${b.redeploy}`),
      warning: b.warning,
    })),
  ]
  return (
    <ConfirmDialog
      title={rotate ? t('plan.rotateTitle') : t('plan.reapplyTitle')}
      confirmLabel={rotate ? t('plan.rotateConfirm') : t('plan.reapplyConfirm')}
      danger={rotate}
      busy={busy}
      error={error}
      onConfirm={onConfirm}
      onClose={onClose}
      message={
        <SpaceBetween size="m">
          <p>{rotate ? t('plan.rotateBody') : t('plan.reapplyBody')}</p>
          {plan.warnings.map((w) => (
            <Alert key={w} type="warning">
              <span role="status">{w}</span>
            </Alert>
          ))}
          {rows.length > 0 && (
            <Table
              variant="embedded"
              ariaLabels={{ tableLabel: t('plan.label') }}
              items={rows}
              trackBy="id"
              columnDefinitions={[
                {
                  id: 'consumer',
                  header: t('bindings.consumer'),
                  cell: (r) => (
                    <span data-testid={r.testid}>
                      {r.service} <Box variant="span" color="text-body-secondary">· {r.context}</Box>
                    </span>
                  ),
                },
                { id: 'variable', header: t('bindings.variable'), cell: (r) => <Box variant="code">{r.variable}</Box> },
                {
                  id: 'after',
                  header: t('plan.after'),
                  cell: (r) => (
                    <SpaceBetween size="xxs">
                      {r.redeploy}
                      {r.warning && (
                        <Box variant="small" color="text-body-secondary">
                          {r.warning}
                        </Box>
                      )}
                    </SpaceBetween>
                  ),
                },
              ]}
            />
          )}
          <Box color="text-body-secondary">{t('plan.expires', { when: formatDateTime(plan.expires_at) })}</Box>
        </SpaceBetween>
      }
    />
  )
}

function RotationProgress({ id, onReapply }: { id: string; onReapply: () => void }) {
  const { t } = useTranslation('secrets')
  const queryClient = useQueryClient()
  const rotation = useQuery({
    queryKey: ['secret-rotation', id],
    queryFn: async () => {
      const detail = await api.secretRotation(id)
      if (detail.done) {
        void queryClient.invalidateQueries({ queryKey: ['secret-source'] })
        void queryClient.invalidateQueries({ queryKey: ['secret-rotations'] })
      }
      return detail
    },
    refetchInterval: (q) => (q.state.data?.done ? false : 1000),
  })
  const data = rotation.data
  if (!data) {
    return (
      <Container>
        <Skeleton label={t('progress.running')} />
      </Container>
    )
  }
  const failed = data.rotation.status === 'partially_failed' || data.rotation.status === 'failed' || data.rotation.status === 'interrupted'
  return (
    <section aria-label={t('progress.label')} data-testid="rotation-progress">
      <Container
        header={
          <Header
            variant="h2"
            info={<StatusChip status={data.rotation.status} />}
            actions={data.done && failed ? <Button onClick={onReapply}>{t('actions.reapply')}</Button> : undefined}
          >
            {data.done ? t('progress.done') : t('progress.running')}
          </Header>
        }
      >
        <SpaceBetween size="m">
          {data.rotation.error_message && (
            <Alert type="error">
              <span role="alert">{data.rotation.error_message}</span>
            </Alert>
          )}
          {data.items.length > 0 && (
            <Table
              variant="embedded"
              ariaLabels={{ tableLabel: t('progress.items') }}
              items={data.items}
              trackBy="id"
              columnDefinitions={[
                {
                  id: 'consumer',
                  header: t('bindings.consumer'),
                  cell: (i) => (
                    <span data-testid="rotation-item">
                      {i.service_name} <Box variant="span" color="text-body-secondary">· {i.binding_id ? i.environment_name : t('plan.origin')}</Box>
                    </span>
                  ),
                },
                { id: 'variable', header: t('bindings.variable'), cell: (i) => <Box variant="code">{i.variable_name}</Box> },
                { id: 'write', header: t('progress.write'), cell: (i) => <StatusChip status={i.write_result} /> },
                {
                  id: 'redeploy',
                  header: t('progress.redeploy'),
                  cell: (i) => (
                    <SpaceBetween size="xxs">
                      <StatusChip status={i.redeploy_result} />
                      {i.error_message && (
                        <Box variant="small" color="text-body-secondary">
                          {i.error_message}
                        </Box>
                      )}
                    </SpaceBetween>
                  ),
                },
              ]}
            />
          )}
        </SpaceBetween>
      </Container>
    </section>
  )
}

function History({ source }: { source: string }) {
  const { t } = useTranslation('secrets')
  const history = useQuery({ queryKey: ['secret-rotations', source], queryFn: () => api.secretRotations(source) })
  return (
    <SpaceBetween size="xs">
      <ErrorState error={history.error} onRetry={() => void history.refetch()} />
      <Table
        variant="embedded"
        loading={history.isPending}
        loadingText={t('history.title')}
        ariaLabels={{ tableLabel: t('history.label') }}
        items={history.data?.items ?? []}
        trackBy="id"
        empty={<Box color="text-body-secondary">{t('history.empty')}</Box>}
        columnDefinitions={[
          {
            id: 'when',
            header: t('history.when'),
            cell: (r) => (
              <span data-testid="rotation-history-row" title={formatDateTime(r.created_at)}>
                {relativeTime(r.created_at)}
              </span>
            ),
          },
          { id: 'kind', header: t('history.kind'), cell: (r) => t(`rotationKind.${r.kind}`) },
          { id: 'origin', header: t('history.origin'), cell: (r) => (r.trigger === 'schedule' ? t('history.scheduler') : r.requested_by) },
          {
            id: 'status',
            header: t('history.status'),
            cell: (r) => (
              <SpaceBetween size="xxs">
                <StatusChip status={r.status} />
                {r.error_message && (
                  <Box variant="small" color="text-body-secondary">
                    {r.error_message}
                  </Box>
                )}
              </SpaceBetween>
            ),
          },
        ]}
      />
    </SpaceBetween>
  )
}

export function SecretSource() {
  const { t } = useTranslation('secrets')
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const allowed = useSession().can('admin')
  const environment = useEnvironment()
  const source = useQuery({ queryKey: ['secret-source', id], queryFn: () => api.secretSource(id), enabled: allowed })
  const [editing, setEditing] = useState<BindingView | 'new' | null>(null)
  const [removing, setRemoving] = useState<BindingView | 'source' | null>(null)
  const [plan, setPlan] = useState<SecretPlan | null>(null)
  const [rotation, setRotation] = useState<string | null>(null)
  useBreadcrumbTail(source.data?.display_name)

  const planMutation = useFeedbackMutation({
    mutationFn: (kind: RotationKind) => api.planSecretRotation(id, kind),
    onSuccess: setPlan,
  })
  const execute = useFeedbackMutation({
    mutationFn: (planId: string) => api.executeSecretRotation(planId),
    onSuccess: ({ rotation_id }) => {
      setPlan(null)
      setRotation(rotation_id)
    },
  })
  const remove = useFeedbackMutation({
    mutationFn: () => (removing === 'source' ? api.removeSecretSource(id) : api.removeSecretBinding((removing as BindingView).id)),
    success: () => (removing === 'source' ? t('actions.removed') : t('binding.removed')),
    invalidate: [['secret-sources'], ['secret-source', id]],
    onSuccess: () => {
      if (removing === 'source') navigate(`/secrets/projects/${s?.project_id ?? ''}`)
      setRemoving(null)
    },
  })

  if (!allowed) return <Box color="text-body-secondary">{t('denied')}</Box>
  if (source.error) return <ErrorState error={source.error} onRetry={() => void source.refetch()} />
  const s = source.data
  if (!s) return <Skeleton />
  // Fonte de outro ambiente (link ou troca no cabeçalho): nada dela é mostrado até trocar.
  if (!environment.matches(s.environment_name)) return <EnvironmentMismatch name={s.environment_name} />

  return (
    <ContentLayout
      header={
        <Header
          variant="h1"
          description={
            <>
              <TargetLabel target={s.target} /> · <RouterLink to={`/secrets/projects/${s.project_id}`}>{s.project_name}</RouterLink> · {s.environment_name}
            </>
          }
          actions={
            <SpaceBetween direction="horizontal" size="xs">
              <Button onClick={() => setRemoving('source')}>{t('actions.remove')}</Button>
              <Button onClick={() => planMutation.mutate('reapply')} loading={planMutation.isPending && planMutation.variables === 'reapply'}>
                {t('actions.reapply')}
              </Button>
              <Button variant="primary" onClick={() => planMutation.mutate('rotate')} loading={planMutation.isPending && planMutation.variables === 'rotate'}>
                {t('actions.rotate')}
              </Button>
            </SpaceBetween>
          }
        >
          {s.display_name}
        </Header>
      }
    >
      <SpaceBetween size="l">
        {rotation && <RotationProgress key={rotation} id={rotation} onReapply={() => planMutation.mutate('reapply')} />}

        <section aria-label={t('bindings.title')}>
          <Table
            variant="container"
            ariaLabels={{ tableLabel: t('bindings.title') }}
            header={
              <Header variant="h2" counter={`(${s.bindings.length})`} actions={<Button onClick={() => setEditing('new')}>{t('bindings.add')}</Button>}>
                {t('bindings.title')}
              </Header>
            }
            items={s.bindings}
            trackBy="id"
            empty={<EmptyState title={t('bindings.emptyTitle')}>{t('bindings.emptyBody')}</EmptyState>}
            columnDefinitions={[
              {
                id: 'consumer',
                header: t('bindings.consumer'),
                cell: (b) => (
                  <span data-testid="binding-row">
                    {b.service_name} <Box variant="span" color="text-body-secondary">· {b.project_name} · {b.environment_name}</Box>
                  </span>
                ),
              },
              { id: 'variable', header: t('bindings.variable'), cell: (b) => <Box variant="code">{b.variable_name}</Box> },
              { id: 'mode', header: t('bindings.mode'), cell: (b) => t(`mode.${b.mode}`) },
              { id: 'value', header: t('bindings.value'), cell: (b) => <Box variant="code">{b.template ? maskedPreview(b.template) : b.field && t(`field.${b.field}`)}</Box> },
              { id: 'state', header: t('bindings.state'), cell: (b) => <ServiceStatus state={b.observed_state} /> },
              {
                id: 'actions',
                header: <span>{t('bindings.actions')}</span>,
                cell: (b) => (
                  <SpaceBetween direction="horizontal" size="xs">
                    <Button variant="inline-link" onClick={() => setEditing(b)}>
                      {t('bindings.edit')}
                    </Button>
                    <Button variant="inline-link" onClick={() => setRemoving(b)}>
                      {t('bindings.remove')}
                    </Button>
                  </SpaceBetween>
                ),
              },
            ]}
          />
        </section>

        {s.target.kind === 'custom' && (
          <section aria-label={t('generator.title')}>
            <Container header={<Header variant="h2">{t('generator.title')}</Header>}>
              <GeneratorForm key={s.updated_at} source={s.id} length={s.target.generator.length} charset={s.target.generator.charset} />
            </Container>
          </section>
        )}

        <section aria-label={t('schedule.title')}>
          <Container header={<Header variant="h2">{t('schedule.title')}</Header>}>
            <ScheduleForm key={s.updated_at} source={s} />
          </Container>
        </section>

        <section aria-label={t('history.title')}>
          <Container header={<Header variant="h2">{t('history.title')}</Header>}>
            <History source={s.id} />
          </Container>
        </section>
      </SpaceBetween>

      {editing && <BindingDialog source={s} binding={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />}
      {plan && (
        <PlanDialog
          plan={plan}
          busy={execute.isPending}
          error={execute.error ? errorMessage(execute.error) : null}
          onConfirm={() => execute.mutate(plan.id)}
          onClose={() => setPlan(null)}
        />
      )}
      {removing && (
        <ConfirmDialog
          title={removing === 'source' ? t('actions.removeTitle') : t('binding.removeTitle')}
          message={removing === 'source' ? t('actions.removeBody', { name: s.display_name }) : t('binding.removeBody', { variable: removing.variable_name, service: removing.service_name })}
          confirmLabel={t('actions.remove')}
          danger
          busy={remove.isPending}
          onConfirm={() => remove.mutate()}
          onClose={() => setRemoving(null)}
        />
      )}
    </ContentLayout>
  )
}
