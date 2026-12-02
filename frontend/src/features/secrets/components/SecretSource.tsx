// Detalhe de uma fonte de segredo: vínculos, agenda, rotação/reaplicação com plano e
// confirmação, acompanhamento por vínculo e histórico.

import { useQuery, useQueryClient } from '@tanstack/react-query'
import { type FormEvent, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate, useParams } from 'react-router'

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
import { StateChip } from '@/shared/components/StateChip/StateChip'
import { Button } from '@/shared/ui/Button/Button'
import { EmptyState, ErrorState, Skeleton } from '@/shared/ui/Feedback/Feedback'
import { Checkbox, Field, Input, RadioGroup, Select, Textarea } from '@/shared/ui/Field/Field'
import { Table } from '@/shared/ui/Table/Table'
import { useFeedbackMutation } from '@/shared/hooks/useFeedbackMutation'
import { errorMessage } from '@/shared/i18n/errors'
import { formatDateTime, relativeTime } from '@/shared/lib/format'
import { useSession } from '@/features/auth/lib/session'
import { FIELDS, MODES, maskedPreview, templateProblem, usesReference, validLength, validVariableName } from '@/features/secrets/lib/secrets'
import { GeneratorFields, StatusChip, TargetLabel } from './Secrets'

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

  return (
    <Modal title={binding ? t('binding.editTitle') : t('binding.addTitle')} onClose={onClose}>
      <form className="stack" onSubmit={submit} aria-label={t('binding.label')}>
        <Field label={t('binding.project')}>
          {(p) => (
            <Select
              {...p}
              value={project}
              onChange={(e) => {
                setProject(e.target.value)
                setInstance('')
              }}
            >
              {binding && <option value="">{t('binding.allProjects')}</option>}
              {projects.data?.projects.map((pr) => (
                <option key={pr.id} value={pr.id}>
                  {pr.display_name ?? pr.name}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label={t('binding.instance')} hint={t('binding.instanceHint')}>
          {(p) => (
            <Select {...p} value={instance} onChange={(e) => setInstance(e.target.value)} required>
              <option value="">{t('create.choose')}</option>
              {instances.data?.map((v) => (
                <option key={v.instance.id} value={v.instance.id}>
                  {t('binding.instanceOption', { service: v.service.name, environment: v.environment.name })}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label={t('binding.variable')} hint={t('binding.variableHint')} error={nameInvalid ? t('binding.variableInvalid') : undefined}>
          {(p) => (
            <Input {...p} className="mono" value={variable} autoComplete="off" spellCheck={false} onChange={(e) => setVariable(e.target.value)} required />
          )}
        </Field>
        <RadioGroup
          legend={t('binding.mode')}
          name="binding-mode"
          value={mode}
          options={MODES.map((m) => ({ value: m, label: t(`mode.${m}`) }))}
          onChange={setMode}
        />
        <p className="subtle">{t(`modeHint.${mode}`)}</p>
        {mode === 'template' ? (
          <>
            <Field label={t('binding.template')} hint={t('binding.templateHint')} error={problemText}>
              {(p) => (
                <Textarea {...p} className="mono" rows={3} spellCheck={false} value={template} onChange={(e) => setTemplate(e.target.value)} required />
              )}
            </Field>
            <div className="row secret-placeholders" aria-label={t('binding.placeholders')}>
              {FIELDS[kind].map((f) => (
                <Button key={f} size="sm" onClick={() => setTemplate((v) => `${v}{{${f}}}`)}>
                  {`{{${f}}}`}
                </Button>
              ))}
            </div>
            {template && (
              <div className="secret-preview">
                <span className="subtle">{t('binding.preview')}</span>
                <code className="mono" data-testid="template-preview">
                  {maskedPreview(template)}
                </code>
              </div>
            )}
            {usesReference(template) && (
              <div className="alert alert-warn" role="status">
                <span>{t('binding.referenceWarning')}</span>
              </div>
            )}
          </>
        ) : (
          <Field label={t('binding.field')}>
            {(p) => (
              <Select {...p} value={field} onChange={(e) => setField(e.target.value as SecretField)}>
                {FIELDS[kind].map((f) => (
                  <option key={f} value={f}>
                    {t(`field.${f}`)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        )}
        <div className="row">
          <Button type="submit" variant="primary" loading={save.isPending} disabled={!ready}>
            {t('binding.submit')}
          </Button>
        </div>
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
    <form className="stack" onSubmit={submit} aria-label={t('schedule.label')}>
      <Checkbox label={t('schedule.enabled')} checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
      <Field label={t('schedule.interval')} hint={t('schedule.intervalHint')} error={valid ? undefined : t('schedule.intervalInvalid')}>
        {(p) => <Input {...p} type="number" min={1} max={365} value={days} onChange={(e) => setDays(e.target.value)} />}
      </Field>
      {source.schedule?.enabled && source.schedule.next_rotation_at && (
        <p className="muted">{t('schedule.next', { when: formatDateTime(source.schedule.next_rotation_at) })}</p>
      )}
      <div className="row">
        <Button type="submit" loading={save.isPending} disabled={!valid}>
          {t('schedule.submit')}
        </Button>
      </div>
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
    <form className="stack" onSubmit={submit} aria-label={t('generator.title')}>
      <p className="muted">{t('generator.body')}</p>
      <GeneratorFields length={len} charset={chars} onLength={setLen} onCharset={setChars} />
      <div className="row">
        <Button type="submit" loading={save.isPending} disabled={!validLength(len)}>
          {t('generator.submit')}
        </Button>
      </div>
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
        <div className="stack">
          <p>{rotate ? t('plan.rotateBody') : t('plan.reapplyBody')}</p>
          {plan.warnings.map((w) => (
            <div key={w} className="alert alert-warn" role="status">
              <span>{w}</span>
            </div>
          ))}
          {(plan.bindings.length > 0 || plan.source) && (
            <Table label={t('plan.label')}>
              <thead>
                <tr>
                  <th>{t('bindings.consumer')}</th>
                  <th>{t('bindings.variable')}</th>
                  <th>{t('plan.after')}</th>
                </tr>
              </thead>
              <tbody>
                {plan.source && (
                  <tr data-testid="plan-source">
                    <td>
                      {plan.source.service_name} <span className="subtle">· {t('plan.origin')}</span>
                    </td>
                    <td className="mono">{plan.source.variable_name}</td>
                    <td>{t(`redeploy.${plan.source.redeploy}`)}</td>
                  </tr>
                )}
                {plan.bindings.map((b) => (
                  <tr key={b.binding_id} data-testid="plan-binding">
                    <td>
                      {b.service_name} <span className="subtle">· {b.environment_name}</span>
                    </td>
                    <td className="mono">{b.variable_name}</td>
                    <td>
                      {t(`redeploy.${b.redeploy}`)}
                      {b.warning && <div className="subtle">{b.warning}</div>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
          <p className="subtle">{t('plan.expires', { when: formatDateTime(plan.expires_at) })}</p>
        </div>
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
      <section className="card">
        <div className="card-body">
          <Skeleton lines={2} label={t('progress.running')} />
        </div>
      </section>
    )
  }
  const failed = data.rotation.status === 'partially_failed' || data.rotation.status === 'failed' || data.rotation.status === 'interrupted'
  return (
    <section className="card" aria-label={t('progress.label')} data-testid="rotation-progress">
      <div className="card-head">
        <h3>{data.done ? t('progress.done') : t('progress.running')}</h3>
        <StatusChip status={data.rotation.status} />
        <span className="spacer" />
        {data.done && failed && (
          <Button size="sm" onClick={onReapply}>
            {t('actions.reapply')}
          </Button>
        )}
      </div>
      {data.rotation.error_message && (
        <div className="card-body">
          <div className="alert alert-danger" role="alert">
            <span>{data.rotation.error_message}</span>
          </div>
        </div>
      )}
      {data.items.length > 0 && (
        <Table label={t('progress.items')}>
          <thead>
            <tr>
              <th>{t('bindings.consumer')}</th>
              <th>{t('bindings.variable')}</th>
              <th>{t('progress.write')}</th>
              <th>{t('progress.redeploy')}</th>
            </tr>
          </thead>
          <tbody>
            {data.items.map((i) => (
              <tr key={i.id} data-testid="rotation-item">
                <td>
                  {i.service_name} <span className="subtle">· {i.binding_id ? i.environment_name : t('plan.origin')}</span>
                </td>
                <td className="mono">{i.variable_name}</td>
                <td>
                  <StatusChip status={i.write_result} />
                </td>
                <td>
                  <StatusChip status={i.redeploy_result} />
                  {i.error_message && <div className="subtle">{i.error_message}</div>}
                </td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </section>
  )
}

function History({ source }: { source: string }) {
  const { t } = useTranslation('secrets')
  const history = useQuery({ queryKey: ['secret-rotations', source], queryFn: () => api.secretRotations(source) })
  if (!history.data || history.data.items.length === 0) {
    return (
      <div className="card-body">
        {history.error ? (
          <ErrorState error={history.error} onRetry={() => void history.refetch()} />
        ) : history.data ? (
          <p className="muted">{t('history.empty')}</p>
        ) : (
          <Skeleton lines={2} />
        )}
      </div>
    )
  }
  return (
    <Table label={t('history.label')}>
      <thead>
        <tr>
          <th>{t('history.when')}</th>
          <th>{t('history.kind')}</th>
          <th>{t('history.origin')}</th>
          <th>{t('history.status')}</th>
        </tr>
      </thead>
      <tbody>
        {history.data.items.map((r) => (
          <tr key={r.id} data-testid="rotation-history-row">
            <td title={formatDateTime(r.created_at)}>{relativeTime(r.created_at)}</td>
            <td>{t(`rotationKind.${r.kind}`)}</td>
            <td>{r.trigger === 'schedule' ? t('history.scheduler') : r.requested_by}</td>
            <td>
              <StatusChip status={r.status} />
              {r.error_message && <div className="subtle">{r.error_message}</div>}
            </td>
          </tr>
        ))}
      </tbody>
    </Table>
  )
}

export function SecretSource() {
  const { t } = useTranslation('secrets')
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const allowed = useSession().can('admin')
  const source = useQuery({ queryKey: ['secret-source', id], queryFn: () => api.secretSource(id), enabled: allowed })
  const [editing, setEditing] = useState<BindingView | 'new' | null>(null)
  const [removing, setRemoving] = useState<BindingView | 'source' | null>(null)
  const [plan, setPlan] = useState<SecretPlan | null>(null)
  const [rotation, setRotation] = useState<string | null>(null)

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

  if (!allowed) return <p className="muted">{t('denied')}</p>
  if (source.error) return <ErrorState error={source.error} onRetry={() => void source.refetch()} />
  const s = source.data
  if (!s) return <Skeleton lines={5} />

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{s.display_name}</h1>
          <p className="muted">
            <TargetLabel target={s.target} /> · <Link to={`/secrets/projects/${s.project_id}`}>{s.project_name}</Link> · {s.environment_name}
          </p>
        </div>
        <div className="row">
          <Button variant="primary" onClick={() => planMutation.mutate('rotate')} loading={planMutation.isPending && planMutation.variables === 'rotate'}>
            {t('actions.rotate')}
          </Button>
          <Button onClick={() => planMutation.mutate('reapply')} loading={planMutation.isPending && planMutation.variables === 'reapply'}>
            {t('actions.reapply')}
          </Button>
          <Button variant="danger" onClick={() => setRemoving('source')}>
            {t('actions.remove')}
          </Button>
        </div>
      </div>

      <div className="stack">
        {rotation && <RotationProgress key={rotation} id={rotation} onReapply={() => planMutation.mutate('reapply')} />}

        <section className="card" aria-label={t('bindings.title')}>
          <div className="card-head">
            <h3>{t('bindings.title')}</h3>
            <span className="spacer" />
            <Button size="sm" onClick={() => setEditing('new')}>
              {t('bindings.add')}
            </Button>
          </div>
          {s.bindings.length === 0 ? (
            <div className="card-body">
              <EmptyState title={t('bindings.emptyTitle')}>{t('bindings.emptyBody')}</EmptyState>
            </div>
          ) : (
            <Table label={t('bindings.title')}>
              <thead>
                <tr>
                  <th>{t('bindings.consumer')}</th>
                  <th>{t('bindings.variable')}</th>
                  <th>{t('bindings.mode')}</th>
                  <th>{t('bindings.value')}</th>
                  <th>{t('bindings.state')}</th>
                  <th>
                    <span className="visually-hidden">{t('bindings.actions')}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {s.bindings.map((b) => (
                  <tr key={b.id} data-testid="binding-row">
                    <td>
                      {b.service_name} <span className="subtle">· {b.project_name} · {b.environment_name}</span>
                    </td>
                    <td className="mono">{b.variable_name}</td>
                    <td>{t(`mode.${b.mode}`)}</td>
                    <td className="mono secret-template">{b.template ? maskedPreview(b.template) : b.field && t(`field.${b.field}`)}</td>
                    <td>
                      <StateChip state={b.observed_state} />
                    </td>
                    <td>
                      <span className="row">
                        <Button size="sm" variant="ghost" onClick={() => setEditing(b)}>
                          {t('bindings.edit')}
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => setRemoving(b)}>
                          {t('bindings.remove')}
                        </Button>
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </section>

        {s.target.kind === 'custom' && (
          <section className="card" aria-label={t('generator.title')}>
            <div className="card-head">
              <h3>{t('generator.title')}</h3>
            </div>
            <div className="card-body">
              <GeneratorForm key={s.updated_at} source={s.id} length={s.target.generator.length} charset={s.target.generator.charset} />
            </div>
          </section>
        )}

        <section className="card" aria-label={t('schedule.title')}>
          <div className="card-head">
            <h3>{t('schedule.title')}</h3>
          </div>
          <div className="card-body">
            <ScheduleForm key={s.updated_at} source={s} />
          </div>
        </section>

        <section className="card" aria-label={t('history.title')}>
          <div className="card-head">
            <h3>{t('history.title')}</h3>
          </div>
          <History source={s.id} />
        </section>
      </div>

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
    </>
  )
}
