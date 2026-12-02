// Tela Segredos: fontes rotacionáveis (bancos e buckets) com vínculos, última e
// próxima rotação. Só admin e master; o backend nunca devolve valores de segredo.

import { useQuery } from '@tanstack/react-query'
import { type FormEvent, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from 'react-router'

import { api } from '@/shared/api/client'
import type { DatabaseEngine, EnvironmentCandidates, RotationStatus, SourceSummary, SourceTarget, StepResult } from '@/shared/api/types'
import { Modal } from '@/shared/components/Modal/Modal'
import { Button } from '@/shared/ui/Button/Button'
import { EmptyState, ErrorState, Skeleton } from '@/shared/ui/Feedback/Feedback'
import { Field, Input, RadioGroup, Select } from '@/shared/ui/Field/Field'
import { Table } from '@/shared/ui/Table/Table'
import { useFeedbackMutation } from '@/shared/hooks/useFeedbackMutation'
import { formatDateTime, relativeTime } from '@/shared/lib/format'
import { useSession } from '@/features/auth/lib/session'

const ENGINES: DatabaseEngine[] = ['postgres', 'mysql', 'redis', 'mongo']

/** "Banco Postgres" ou "Bucket". */
export function TargetLabel({ target }: { target: SourceTarget }) {
  const { t } = useTranslation('secrets')
  return <>{target.kind === 'database' ? t('kind.databaseEngine', { engine: t(`engine.${target.engine}`) }) : t('kind.bucket')}</>
}

export function StatusChip({ status }: { status: RotationStatus | StepResult }) {
  const { t } = useTranslation('secrets')
  return <span className={`result result-${status}`}>{t(`status.${status}`)}</span>
}

function NextRotation({ source }: { source: SourceSummary }) {
  const { t } = useTranslation('secrets')
  const s = source.schedule
  return s?.enabled ? (
    <span title={formatDateTime(s.next_rotation_at)}>{relativeTime(s.next_rotation_at)}</span>
  ) : (
    <span className="subtle">{s ? t('list.paused') : t('list.noSchedule')}</span>
  )
}

function CreateSourceForm({ onDone }: { onDone: (id: string) => void }) {
  const { t } = useTranslation('secrets')
  const projects = useQuery({ queryKey: ['projects'], queryFn: api.projects })
  const [project, setProject] = useState('')
  const candidates = useQuery({
    queryKey: ['secret-candidates', project],
    queryFn: () => api.secretCandidates(project),
    enabled: Boolean(project),
  })
  const [env, setEnv] = useState('')
  const [kind, setKind] = useState<SourceTarget['kind']>('database')
  const [target, setTarget] = useState('')
  const [engine, setEngine] = useState<DatabaseEngine | ''>('')
  const [name, setName] = useState('')

  const environment: EnvironmentCandidates | undefined = candidates.data?.find((e) => e.railway_environment_id === env)
  const create = useFeedbackMutation({
    mutationFn: () =>
      api.createSecretSource({
        project_id: project,
        railway_environment_id: env,
        display_name: name.trim() || null,
        kind,
        ...(kind === 'database' ? { railway_service_id: target, engine: engine || undefined } : { railway_bucket_id: target }),
      }),
    success: t('create.done'),
    invalidate: [['secret-sources']],
    onSuccess: (source) => onDone(source.id),
  })

  function pickTarget(id: string) {
    setTarget(id)
    const db = environment?.databases.find((d) => d.railway_service_id === id)
    setEngine(db?.suggested_engine ?? '')
  }

  function submit(e: FormEvent) {
    e.preventDefault()
    create.mutate()
  }

  const ready = project && env && target && (kind === 'bucket' || engine)
  return (
    <form className="stack" onSubmit={submit} aria-label={t('create.label')}>
      <Field label={t('create.project')}>
        {(p) => (
          <Select
            {...p}
            value={project}
            onChange={(e) => {
              setProject(e.target.value)
              setEnv('')
              setTarget('')
            }}
            required
          >
            <option value="">{t('create.choose')}</option>
            {projects.data?.projects.map((pr) => (
              <option key={pr.id} value={pr.id}>
                {pr.display_name ?? pr.name}
              </option>
            ))}
          </Select>
        )}
      </Field>
      <ErrorState error={candidates.error} onRetry={() => void candidates.refetch()} retrying={candidates.isFetching} />
      {project && candidates.isPending && <Skeleton lines={2} />}
      {candidates.data && (
        <Field label={t('create.environment')}>
          {(p) => (
            <Select
              {...p}
              value={env}
              onChange={(e) => {
                setEnv(e.target.value)
                setTarget('')
              }}
              required
            >
              <option value="">{t('create.choose')}</option>
              {candidates.data.map((e) => (
                <option key={e.railway_environment_id} value={e.railway_environment_id}>
                  {e.name}
                </option>
              ))}
            </Select>
          )}
        </Field>
      )}
      {environment && (
        <>
          <RadioGroup
            legend={t('create.kind')}
            name="secret-kind"
            value={kind}
            options={[
              { value: 'database', label: t('kind.database') },
              { value: 'bucket', label: t('kind.bucket') },
            ]}
            onChange={(k) => {
              setKind(k)
              setTarget('')
            }}
          />
          {kind === 'database' ? (
            <>
              <Field label={t('create.service')} hint={t('create.serviceHint')}>
                {(p) => (
                  <Select {...p} value={target} onChange={(e) => pickTarget(e.target.value)} required>
                    <option value="">{t('create.choose')}</option>
                    {environment.databases.map((d) => (
                      <option key={d.railway_service_id} value={d.railway_service_id}>
                        {d.suggested_engine ? t('create.serviceWithEngine', { name: d.name, engine: t(`engine.${d.suggested_engine}`) }) : d.name}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
              <Field label={t('create.engine')} hint={t('create.engineHint')}>
                {(p) => (
                  <Select {...p} value={engine} onChange={(e) => setEngine(e.target.value as DatabaseEngine)} required>
                    <option value="">{t('create.choose')}</option>
                    {ENGINES.map((en) => (
                      <option key={en} value={en}>
                        {t(`engine.${en}`)}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
            </>
          ) : (
            <Field label={t('create.bucket')}>
              {(p) =>
                environment.buckets.length === 0 ? (
                  <p className="muted">{t('create.noBuckets')}</p>
                ) : (
                  <Select {...p} value={target} onChange={(e) => setTarget(e.target.value)} required>
                    <option value="">{t('create.choose')}</option>
                    {environment.buckets.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </Select>
                )
              }
            </Field>
          )}
          <Field label={t('create.name')} hint={t('create.nameHint')}>
            {(p) => <Input {...p} value={name} onChange={(e) => setName(e.target.value)} />}
          </Field>
        </>
      )}
      <div className="row">
        <Button type="submit" variant="primary" loading={create.isPending} disabled={!ready}>
          {t('create.submit')}
        </Button>
      </div>
    </form>
  )
}

export function Secrets() {
  const { t } = useTranslation('secrets')
  const navigate = useNavigate()
  const allowed = useSession().can('admin')
  const [creating, setCreating] = useState(false)
  const sources = useQuery({ queryKey: ['secret-sources'], queryFn: api.secretSources, enabled: allowed })

  if (!allowed) return <p className="muted">{t('denied')}</p>
  const list = sources.data
  return (
    <>
      <div className="page-head">
        <div>
          <h1>{t('title')}</h1>
          <p className="muted">{t('subtitle')}</p>
        </div>
        <div className="row">
          <Button variant="primary" onClick={() => setCreating(true)}>
            {t('create.open')}
          </Button>
        </div>
      </div>

      <div className="stack">
        <ErrorState error={sources.error} onRetry={() => void sources.refetch()} retrying={sources.isFetching} />
        {sources.isPending && (
          <div className="card">
            <Skeleton lines={4} />
          </div>
        )}
        {list && list.length === 0 && (
          <div className="card">
            <EmptyState
              title={t('empty.title')}
              action={
                <Button variant="primary" onClick={() => setCreating(true)}>
                  {t('create.open')}
                </Button>
              }
            >
              {t('empty.body')}
            </EmptyState>
          </div>
        )}
        {list && list.length > 0 && (
          <section className="card">
            <Table label={t('list.label')}>
              <thead>
                <tr>
                  <th>{t('list.source')}</th>
                  <th>{t('list.where')}</th>
                  <th>{t('list.kind')}</th>
                  <th className="num">{t('list.bindings')}</th>
                  <th>{t('list.last')}</th>
                  <th>{t('list.next')}</th>
                </tr>
              </thead>
              <tbody>
                {list.map((s) => (
                  <tr key={s.id} data-testid="secret-source-row">
                    <td>
                      <Link to={`/secrets/${s.id}`}>{s.display_name}</Link>
                    </td>
                    <td>
                      {s.project_name} <span className="subtle">· {s.environment_name}</span>
                    </td>
                    <td>
                      <TargetLabel target={s.target} />
                    </td>
                    <td className="num">{s.binding_count}</td>
                    <td>
                      {s.last_rotation ? (
                        <span className="row">
                          <StatusChip status={s.last_rotation.status} />
                          <span className="subtle" title={formatDateTime(s.last_rotation.created_at)}>
                            {relativeTime(s.last_rotation.created_at)}
                          </span>
                        </span>
                      ) : (
                        <span className="subtle">{t('list.never')}</span>
                      )}
                    </td>
                    <td>
                      <NextRotation source={s} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </section>
        )}
      </div>

      {creating && (
        <Modal title={t('create.title')} onClose={() => setCreating(false)}>
          <CreateSourceForm
            onDone={(id) => {
              setCreating(false)
              navigate(`/secrets/${id}`)
            }}
          />
        </Modal>
      )}
    </>
  )
}
