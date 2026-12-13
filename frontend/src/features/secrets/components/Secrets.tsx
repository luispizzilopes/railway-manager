// Tela Segredos: projetos gerenciados e, dentro de cada um, as fontes rotacionáveis
// (bancos e buckets). Só admin e master; o backend nunca devolve valores de segredo.

import Box from '@cloudscape-design/components/box'
import Button from '@cloudscape-design/components/button'
import ContentLayout from '@cloudscape-design/components/content-layout'
import Form from '@cloudscape-design/components/form'
import FormField from '@cloudscape-design/components/form-field'
import Header from '@cloudscape-design/components/header'
import Input from '@cloudscape-design/components/input'
import RadioGroup from '@cloudscape-design/components/radio-group'
import Select, { type SelectProps } from '@cloudscape-design/components/select'
import SpaceBetween from '@/shared/components/SpaceBetween/SpaceBetween'
import StatusIndicator, { type StatusIndicatorProps } from '@cloudscape-design/components/status-indicator'
import Table from '@cloudscape-design/components/table'
import { useQuery } from '@tanstack/react-query'
import { type FormEvent, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useParams } from 'react-router'

import { api } from '@/shared/api/client'
import type {
  DatabaseEngine,
  EnvironmentCandidates,
  RotationStatus,
  SecretCharset,
  SecretRotation,
  SourceSummary,
  SourceTarget,
  StepResult,
} from '@/shared/api/types'
import { Modal } from '@/shared/components/Modal/Modal'
import { RouterLink } from '@/shared/components/RouterLink/RouterLink'
import { EmptyState, ErrorState, Skeleton } from '@/shared/components/States/States'
import { useEnvironment } from '@/shared/hooks/useEnvironment'
import { useFeedbackMutation } from '@/shared/hooks/useFeedbackMutation'
import { formatDateTime, relativeTime } from '@/shared/lib/format'
import { useBreadcrumbTail } from '@/app/layout/breadcrumbs'
import { useSession } from '@/features/auth/lib/session'
import { BatchProgress, RotateAllButton, type Started } from './RotateAll'
import { LENGTH_DEFAULT, LENGTH_MAX, LENGTH_MIN, validLength, validVariableName } from '@/features/secrets/lib/secrets'

const ENGINES: DatabaseEngine[] = ['postgres', 'mysql', 'redis', 'mongo']

/** "Banco Postgres", "Bucket" ou "Personalizada · JWT_SECRET". */
export function TargetLabel({ target }: { target: SourceTarget }) {
  const { t } = useTranslation('secrets')
  const label =
    target.kind === 'database'
      ? t('kind.databaseEngine', { engine: t(`engine.${target.engine}`) })
      : target.kind === 'custom'
        ? t('kind.customVariable', { variable: target.variable_name })
        : t('kind.bucket')
  return <>{label}</>
}

const STATUS_TYPE: Record<RotationStatus | StepResult, StatusIndicatorProps.Type> = {
  pending: 'pending',
  running: 'in-progress',
  succeeded: 'success',
  partially_failed: 'warning',
  failed: 'error',
  skipped: 'stopped',
  interrupted: 'warning',
}

export function StatusChip({ status }: { status: RotationStatus | StepResult }) {
  const { t } = useTranslation('secrets')
  return <StatusIndicator type={STATUS_TYPE[status]}>{t(`status.${status}`)}</StatusIndicator>
}

function LastRotation({ rotation }: { rotation: SecretRotation | null | undefined }) {
  const { t } = useTranslation('secrets')
  return rotation ? (
    <SpaceBetween direction="horizontal" size="xs">
      <StatusChip status={rotation.status} />
      <Box color="text-body-secondary">
        <span title={formatDateTime(rotation.created_at)}>{relativeTime(rotation.created_at)}</span>
      </Box>
    </SpaceBetween>
  ) : (
    <Box color="text-body-secondary">{t('list.never')}</Box>
  )
}

function NextRotation({ source }: { source: SourceSummary }) {
  const { t } = useTranslation('secrets')
  const s = source.schedule
  return s?.enabled ? (
    <span title={formatDateTime(s.next_rotation_at)}>{relativeTime(s.next_rotation_at)}</span>
  ) : (
    <Box color="text-body-secondary">{s ? t('list.paused') : t('list.noSchedule')}</Box>
  )
}

const pick = (options: SelectProps.Option[], value: string) => options.find((o) => o.value === value) ?? null

function CreateSourceForm({ project, onDone }: { project: string; onDone: (id: string) => void }) {
  const { t } = useTranslation('secrets')
  const scope = useEnvironment()
  const candidates = useQuery({ queryKey: ['secret-candidates', project], queryFn: () => api.secretCandidates(project) })
  const [kind, setKind] = useState<SourceTarget['kind']>('database')
  const [target, setTarget] = useState('')
  const [engine, setEngine] = useState<DatabaseEngine | ''>('')
  const [name, setName] = useState('')
  const [variable, setVariable] = useState('')
  const [length, setLength] = useState(String(LENGTH_DEFAULT))
  const [charset, setCharset] = useState<SecretCharset>('alphanumeric')

  // O ambiente da nova fonte é o selecionado no cabeçalho (o formulário só abre com um escolhido).
  const environment: EnvironmentCandidates | undefined = candidates.data?.find((e) => e.name === scope.name)
  const env = environment?.railway_environment_id ?? ''
  const create = useFeedbackMutation({
    mutationFn: () =>
      api.createSecretSource({
        project_id: project,
        railway_environment_id: env,
        display_name: name.trim() || null,
        kind,
        ...(kind === 'database'
          ? { railway_service_id: target, engine: engine || undefined }
          : kind === 'custom'
            ? { railway_service_id: target, variable_name: variable.trim(), secret_length: Number(length), secret_charset: charset }
            : { railway_bucket_id: target }),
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

  const variableInvalid = variable.length > 0 && !validVariableName(variable)
  const customReady = validVariableName(variable) && validLength(length)
  const ready = env && target && (kind === 'bucket' || (kind === 'database' ? engine : customReady))
  const choose: SelectProps.Option = { value: '', label: t('create.choose') }
  const serviceOptions = [choose, ...(environment?.databases ?? []).map((d) => ({ value: d.railway_service_id, label: d.name }))]
  const dbOptions = [
    choose,
    ...(environment?.databases ?? []).map((d) => ({
      value: d.railway_service_id,
      label: d.suggested_engine ? t('create.serviceWithEngine', { name: d.name, engine: t(`engine.${d.suggested_engine}`) }) : d.name,
    })),
  ]
  const engineOptions = [choose, ...ENGINES.map((en) => ({ value: en, label: t(`engine.${en}`) }))]
  const bucketOptions = [choose, ...(environment?.buckets ?? []).map((b) => ({ value: b.id, label: b.name }))]
  return (
    <form onSubmit={submit} aria-label={t('create.label')}>
      <Form
        actions={
          <Button variant="primary" formAction="submit" loading={create.isPending} disabled={!ready}>
            {t('create.submit')}
          </Button>
        }
      >
        <SpaceBetween size="m">
          <ErrorState error={candidates.error} onRetry={() => void candidates.refetch()} retrying={candidates.isFetching} />
          {candidates.isPending && <Skeleton />}
          {candidates.data && (
            <FormField stretch label={t('create.environment')} description={t('environment.fromHeader', { ns: 'common' })}>
              {environment ? (
                <Box variant="code">{environment.name}</Box>
              ) : (
                <Box color="text-status-error">{t('create.noEnvironment', { name: scope.name })}</Box>
              )}
            </FormField>
          )}
          {environment && (
            <>
              <FormField stretch label={t('create.kind')} description={t(`kindHint.${kind}`)}>
                <RadioGroup
                  value={kind}
                  onChange={(e) => {
                    setKind(e.detail.value as SourceTarget['kind'])
                    setTarget('')
                  }}
                  items={[
                    { value: 'database', label: t('kind.database') },
                    { value: 'bucket', label: t('kind.bucket') },
                    { value: 'custom', label: t('kind.custom') },
                  ]}
                />
              </FormField>
              {kind === 'custom' && (
                <>
                  <FormField stretch label={t('create.customService')}>
                    <Select
                      selectedOption={pick(serviceOptions, target) ?? choose}
                      options={serviceOptions}
                      onChange={(e) => setTarget(e.detail.selectedOption.value ?? '')}
                    />
                  </FormField>
                  <FormField stretch label={t('create.variable')} description={t('create.variableHint')} errorText={variableInvalid ? t('binding.variableInvalid') : undefined}>
                    <Input value={variable} autoComplete={false} spellcheck={false} invalid={variableInvalid} onChange={(e) => setVariable(e.detail.value)} />
                  </FormField>
                  <GeneratorFields length={length} charset={charset} onLength={setLength} onCharset={setCharset} />
                </>
              )}
              {kind === 'database' && (
                <>
                  <FormField stretch label={t('create.service')} description={t('create.serviceHint')}>
                    <Select selectedOption={pick(dbOptions, target) ?? choose} options={dbOptions} onChange={(e) => pickTarget(e.detail.selectedOption.value ?? '')} />
                  </FormField>
                  <FormField stretch label={t('create.engine')} description={t('create.engineHint')}>
                    <Select
                      selectedOption={pick(engineOptions, engine) ?? choose}
                      options={engineOptions}
                      onChange={(e) => setEngine((e.detail.selectedOption.value ?? '') as DatabaseEngine | '')}
                    />
                  </FormField>
                </>
              )}
              {kind === 'bucket' && (
                <FormField stretch label={t('create.bucket')}>
                  {environment.buckets.length === 0 ? (
                    <Box color="text-body-secondary">{t('create.noBuckets')}</Box>
                  ) : (
                    <Select selectedOption={pick(bucketOptions, target) ?? choose} options={bucketOptions} onChange={(e) => setTarget(e.detail.selectedOption.value ?? '')} />
                  )}
                </FormField>
              )}
              <FormField stretch label={t('create.name')} description={t('create.nameHint')}>
                <Input value={name} onChange={(e) => setName(e.detail.value)} />
              </FormField>
            </>
          )}
        </SpaceBetween>
      </Form>
    </form>
  )
}

/** Tamanho e alfabeto do valor gerado (fontes personalizadas). */
export function GeneratorFields({
  length,
  charset,
  onLength,
  onCharset,
}: {
  length: string
  charset: SecretCharset
  onLength: (value: string) => void
  onCharset: (value: SecretCharset) => void
}) {
  const { t } = useTranslation('secrets')
  const charsets = (['alphanumeric', 'hex'] as const).map((c) => ({ value: c, label: t(`charset.${c}`) }))
  return (
    <SpaceBetween size="m">
      <FormField
        label={t('generator.length')}
        description={t('generator.lengthHint', { min: LENGTH_MIN, max: LENGTH_MAX })}
        errorText={validLength(length) ? undefined : t('generator.lengthInvalid', { min: LENGTH_MIN, max: LENGTH_MAX })}
      >
        <Input type="number" inputMode="numeric" value={length} invalid={!validLength(length)} onChange={(e) => onLength(e.detail.value)} />
      </FormField>
      <FormField stretch label={t('generator.charset')}>
        <Select selectedOption={charsets.find((c) => c.value === charset) ?? null} options={charsets} onChange={(e) => onCharset(e.detail.selectedOption.value as SecretCharset)} />
      </FormField>
    </SpaceBetween>
  )
}

/** A rotação mais recente entre as fontes. */
function latest(sources: SourceSummary[]): SecretRotation | null {
  return sources
    .map((s) => s.last_rotation)
    .filter((r): r is SecretRotation => r !== null)
    .reduce<SecretRotation | null>((a, b) => (a && a.created_at >= b.created_at ? a : b), null)
}

/** Tela principal: projetos gerenciados com o resumo das fontes de cada um. */
export function Secrets() {
  const { t } = useTranslation('secrets')
  const allowed = useSession().can('admin')
  const projects = useQuery({ queryKey: ['projects'], queryFn: api.projects, enabled: allowed })
  const sources = useQuery({ queryKey: ['secret-sources'], queryFn: api.secretSources, enabled: allowed })
  const environment = useEnvironment()

  if (!allowed) return <Box color="text-body-secondary">{t('denied')}</Box>
  const list = projects.data?.projects
  // Contagens e última rotação só das fontes do ambiente selecionado no cabeçalho.
  const byProject = (id: string) => sources.data?.filter((s) => s.project_id === id && environment.matches(s.environment_name)) ?? []
  return (
    <ContentLayout header={<Header variant="h1" description={t('subtitle')}>{t('title')}</Header>}>
      <SpaceBetween size="m">
        <ErrorState error={projects.error ?? sources.error} onRetry={() => void Promise.all([projects.refetch(), sources.refetch()])} />
        {(projects.isPending || sources.isPending) && <Skeleton />}
        {list && list.length === 0 && (
          <EmptyState
            title={t('projects.emptyTitle')}
            action={
              <RouterLink to="/projects" variant="primary">
                {t('projects.emptyAction')}
              </RouterLink>
            }
          >
            {t('projects.emptyBody')}
          </EmptyState>
        )}
        {list && list.length > 0 && sources.data && (
          <Table
            variant="container"
            ariaLabels={{ tableLabel: t('projects.label') }}
            header={<Header variant="h2" counter={`(${list.length})`}>{t('projects.label')}</Header>}
            items={list}
            trackBy="id"
            columnDefinitions={[
              {
                id: 'project',
                header: t('projects.project'),
                cell: (p) => (
                  <span data-testid="secret-project-row">
                    <RouterLink to={`/secrets/projects/${p.id}`}>{p.display_name ?? p.name}</RouterLink>
                  </span>
                ),
              },
              { id: 'sources', header: t('projects.sources'), cell: (p) => byProject(p.id).length },
              { id: 'last', header: t('list.last'), cell: (p) => <LastRotation rotation={latest(byProject(p.id))} /> },
            ]}
          />
        )}
      </SpaceBetween>
    </ContentLayout>
  )
}

/** Fontes de segredo de um projeto, com o cadastro de novas fontes. */
export function ProjectSecrets() {
  const { t } = useTranslation('secrets')
  const { projectId = '' } = useParams()
  const navigate = useNavigate()
  const allowed = useSession().can('admin')
  const [creating, setCreating] = useState(false)
  const [started, setStarted] = useState<Started[] | null>(null)
  const project = useQuery({ queryKey: ['project', projectId], queryFn: () => api.project(projectId), enabled: allowed })
  const sources = useQuery({ queryKey: ['secret-sources'], queryFn: api.secretSources, enabled: allowed })
  const environment = useEnvironment()
  const p = project.data?.project
  useBreadcrumbTail(p ? (p.display_name ?? p.name) : null)

  if (!allowed) return <Box color="text-body-secondary">{t('denied')}</Box>
  if (project.error) return <ErrorState error={project.error} onRetry={() => void project.refetch()} />
  // Fontes do projeto no ambiente do cabeçalho: "rotacionar todas" também fica restrito a elas.
  const own = sources.data?.filter((s) => s.project_id === projectId && environment.matches(s.environment_name))
  // Uma fonte pertence a um único ambiente: com "todos os ambientes" não há onde cadastrá-la.
  const newButton = (
    <Button variant="primary" disabled={environment.name === null} disabledReason={t('environment.pickOne', { ns: 'common' })} onClick={() => setCreating(true)}>
      {t('create.open')}
    </Button>
  )
  return (
    <ContentLayout
      header={
        <Header
          variant="h1"
          description={t('projects.subtitle')}
          actions={
            <SpaceBetween direction="horizontal" size="xs">
              {own && own.length > 0 && <RotateAllButton sources={own} onStarted={setStarted} />}
              {newButton}
            </SpaceBetween>
          }
        >
          {p ? (p.display_name ?? p.name) : t('title')}
        </Header>
      }
    >
      <SpaceBetween size="m">
        {started && <BatchProgress started={started} />}
        <ErrorState error={sources.error} onRetry={() => void sources.refetch()} retrying={sources.isFetching} />
        {sources.isPending && <Skeleton />}
        {own && own.length === 0 && (
          <EmptyState title={t('empty.title')} action={newButton}>
            {t('empty.body')}
          </EmptyState>
        )}
        {own && own.length > 0 && (
          <Table
            variant="container"
            ariaLabels={{ tableLabel: t('list.label') }}
            header={<Header variant="h2" counter={`(${own.length})`}>{t('list.label')}</Header>}
            items={own}
            trackBy="id"
            columnDefinitions={[
              {
                id: 'source',
                header: t('list.source'),
                cell: (s) => (
                  <span data-testid="secret-source-row">
                    <RouterLink to={`/secrets/${s.id}`}>{s.display_name}</RouterLink>
                  </span>
                ),
              },
              { id: 'environment', header: t('list.environment'), cell: (s) => s.environment_name },
              { id: 'kind', header: t('list.kind'), cell: (s) => <TargetLabel target={s.target} /> },
              { id: 'bindings', header: t('list.bindings'), cell: (s) => s.binding_count },
              { id: 'last', header: t('list.last'), cell: (s) => <LastRotation rotation={s.last_rotation} /> },
              { id: 'next', header: t('list.next'), cell: (s) => <NextRotation source={s} /> },
            ]}
          />
        )}
      </SpaceBetween>

      {creating && environment.name !== null && (
        <Modal title={t('create.title')} onClose={() => setCreating(false)}>
          <CreateSourceForm
            project={projectId}
            onDone={(id) => {
              setCreating(false)
              navigate(`/secrets/${id}`)
            }}
          />
        </Modal>
      )}
    </ContentLayout>
  )
}
