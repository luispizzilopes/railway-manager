import Alert from '@cloudscape-design/components/alert'
import Box from '@cloudscape-design/components/box'
import Button from '@cloudscape-design/components/button'
import Checkbox from '@cloudscape-design/components/checkbox'
import Container from '@cloudscape-design/components/container'
import ContentLayout from '@cloudscape-design/components/content-layout'
import ExpandableSection from '@cloudscape-design/components/expandable-section'
import Form from '@cloudscape-design/components/form'
import FormField from '@cloudscape-design/components/form-field'
import Header from '@cloudscape-design/components/header'
import Input from '@cloudscape-design/components/input'
import KeyValuePairs from '@cloudscape-design/components/key-value-pairs'
import SpaceBetween from '@/shared/components/SpaceBetween/SpaceBetween'
import StatusIndicator from '@cloudscape-design/components/status-indicator'
import Table from '@cloudscape-design/components/table'
import Tabs from '@cloudscape-design/components/tabs'
import { useQuery } from '@tanstack/react-query'
import { type FormEvent, useState } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import { useNavigate, useParams } from 'react-router'

import { useBreadcrumbTail } from '@/app/layout/breadcrumbs'
import { api, isUuid } from '@/shared/api/client'
import type { InstanceImportReport, InstanceView, PowerKind, PowerTarget, Project } from '@/shared/api/types'
import { ConfirmDialog, Modal } from '@/shared/components/Modal/Modal'
import { OperationFlow } from '@/shared/components/OperationFlow/OperationFlow'
import { ProjectDomains } from '@/shared/components/ProjectDomains/ProjectDomains'
import { RouterLink } from '@/shared/components/RouterLink/RouterLink'
import { FreshnessNote, ServiceStatus } from '@/shared/components/ServiceStatus/ServiceStatus'
import { EmptyState, ErrorState, Skeleton } from '@/shared/components/States/States'
import { useEnvironment } from '@/shared/hooks/useEnvironment'
import { errorMessage } from '@/shared/i18n/errors'
import { useFeedbackMutation } from '@/shared/hooks/useFeedbackMutation'
import { KIND_LABEL, SYNC_LABEL, formatDays, relativeTime } from '@/shared/lib/format'
import { useSession } from '@/features/auth/lib/session'
import { DEFAULT_FILTERS, type LogFilterState, filtersToParams } from '@/features/logs/lib/filters'
import { LogsPanel } from '@/features/logs/components/LogsPanel'

type Flow = { kind: PowerKind; target: PowerTarget; title: string; confirm: boolean }

/** Associação manual: Service ID + Environment ID, validados no Railway.
 *  O Environment ID vem preenchido com o do ambiente selecionado no cabeçalho, quando o projeto o tem. */
export function AssociateForm({
  projectId,
  environmentId = '',
  onDone,
}: {
  projectId: string
  environmentId?: string
  onDone: () => void
}) {
  const { t } = useTranslation('projects')
  const [service, setService] = useState('')
  const [environment, setEnvironment] = useState(environmentId)
  const [touched, setTouched] = useState(false)
  const serviceInvalid = !isUuid(service)
  const environmentInvalid = !isUuid(environment)
  const associate = useFeedbackMutation({
    mutationFn: () =>
      api.associateInstance(projectId, { service_id: service.trim(), environment_id: environment.trim() }),
    success: t('associate.done'),
    invalidate: [[]],
    onSuccess: () => onDone(),
  })

  function submit(e: FormEvent) {
    e.preventDefault()
    setTouched(true)
    if (serviceInvalid || environmentInvalid) return
    associate.mutate()
  }

  return (
    <form onSubmit={submit} aria-label={t('associate.label')}>
      <Form
        actions={
          <Button variant="primary" formAction="submit" loading={associate.isPending}>
            {t('associate.submit')}
          </Button>
        }
      >
        <SpaceBetween size="m">
          <FormField stretch label={t('associate.serviceId')} errorText={touched && serviceInvalid ? t('associate.invalid') : undefined}>
            <Input value={service} invalid={touched && serviceInvalid} onChange={(e) => setService(e.detail.value)} />
          </FormField>
          <FormField stretch label={t('associate.environmentId')} errorText={touched && environmentInvalid ? t('associate.invalid') : undefined}>
            <Input value={environment} invalid={touched && environmentInvalid} onChange={(e) => setEnvironment(e.detail.value)} />
          </FormField>
          <ErrorState error={associate.error} />
        </SpaceBetween>
      </Form>
    </form>
  )
}

function ImportInstances({ projectId, onClose }: { projectId: string; onClose: () => void }) {
  const { t } = useTranslation('projects')
  const scope = useEnvironment()
  const discovery = useQuery({
    queryKey: ['discover-instances', projectId],
    queryFn: () => api.discoverInstances(projectId),
  })
  const [selected, setSelected] = useState<string[]>([])
  const [report, setReport] = useState<InstanceImportReport | null>(null)
  const key = (env: string, service: string) => `${env}|${service}`
  const importMany = useFeedbackMutation({
    mutationFn: () =>
      api.importInstances(
        projectId,
        selected.map((k) => {
          const [environment_id, service_id] = k.split('|')
          return { environment_id, service_id }
        }),
      ),
    success: (r) => t('import.imported', { count: r.imported.length }),
    invalidate: [[]],
    onSuccess: (r) => {
      setReport(r)
      setSelected([])
    },
  })
  const toggle = (k: string) => setSelected((s) => (s.includes(k) ? s.filter((x) => x !== k) : [...s, k]))
  // Só o ambiente selecionado no cabeçalho é oferecido para importação.
  const offered = discovery.data?.environments.filter((e) => scope.matches(e.environment.name)) ?? []
  const regular = offered.filter((e) => !e.environment.is_ephemeral)
  const ephemeral = offered.filter((e) => e.environment.is_ephemeral)

  const renderEnv = (env: (typeof regular)[number]) => (
    <SpaceBetween size="xs" key={env.environment.id}>
      <Header variant="h3">{env.environment.name}</Header>
      {env.instances.length === 0 ? (
        <Box color="text-body-secondary">{t('import.none')}</Box>
      ) : (
        env.instances.map((i) => {
          const k = key(env.environment.id, i.service_id)
          return (
            <SpaceBetween direction="horizontal" size="s" key={k} alignItems="center">
              <Checkbox disabled={i.managed} checked={i.managed || selected.includes(k)} onChange={() => toggle(k)}>
                {i.service_name}
              </Checkbox>
              <ServiceStatus state={i.state} />
              {i.managed && <Box color="text-body-secondary">{t('import.managed')}</Box>}
            </SpaceBetween>
          )
        })
      )}
    </SpaceBetween>
  )

  return (
    <Modal
      title={t('import.title')}
      onClose={onClose}
      size="large"
      footer={
        <>
          <Button variant="link" onClick={onClose}>
            {t('ui.close', { ns: 'common' })}
          </Button>
          <Button variant="primary" disabled={selected.length === 0} loading={importMany.isPending} onClick={() => importMany.mutate()}>
            {t('discover.import', { count: selected.length || '' })}
          </Button>
        </>
      }
    >
      <SpaceBetween size="m">
        <ErrorState error={discovery.error ?? importMany.error} onRetry={discovery.error ? () => void discovery.refetch() : undefined} />
        {report && (
          <Alert type="success">
            <span role="status">
              {t('import.reportImported', { count: report.imported.length })}
              {report.already_managed.length > 0 && t('import.reportAlready', { count: report.already_managed.length })}
              {report.failed.length > 0 && t('import.reportFailed', { count: report.failed.length })}.
            </span>
          </Alert>
        )}
        {discovery.isPending && <Skeleton label={t('discover.querying')} />}
        {discovery.data && offered.length === 0 && scope.name !== null && (
          <Box color="text-body-secondary">{t('import.noEnvironment', { name: scope.name })}</Box>
        )}
        {regular.map(renderEnv)}
        {ephemeral.length > 0 && (
          <ExpandableSection headerText={t('import.ephemeral', { count: ephemeral.length })}>
            <SpaceBetween size="m">{ephemeral.map(renderEnv)}</SpaceBetween>
          </ExpandableSection>
        )}
      </SpaceBetween>
    </Modal>
  )
}

function EditProject({ project, onClose }: { project: Project; onClose: () => void }) {
  const { t } = useTranslation('projects')
  const [name, setName] = useState(project.display_name ?? '')
  const [description, setDescription] = useState(project.description ?? '')
  const save = useFeedbackMutation({
    mutationFn: () => api.editProject(project.id, { display_name: name || null, description: description || null }),
    success: t('edit.done'),
    invalidate: [[]],
    onSuccess: () => onClose(),
  })
  return (
    <Modal
      title={t('edit.title')}
      onClose={onClose}
      footer={
        <>
          <Button variant="link" onClick={onClose}>
            {t('ui.cancel', { ns: 'common' })}
          </Button>
          <Button variant="primary" onClick={() => save.mutate()} loading={save.isPending}>
            {t('edit.save')}
          </Button>
        </>
      }
    >
      <SpaceBetween size="m">
        <Box color="text-body-secondary">{t('edit.hint')}</Box>
        <FormField stretch label={t('edit.name')}>
          <Input value={name} placeholder={project.name} onChange={(e) => setName(e.detail.value)} />
        </FormField>
        <FormField stretch label={t('edit.description')}>
          <Input value={description} onChange={(e) => setDescription(e.detail.value)} />
        </FormField>
        <ErrorState error={save.error} />
      </SpaceBetween>
    </Modal>
  )
}

export function ProjectDetail() {
  const { t } = useTranslation('projects')
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const session = useSession()
  const canOperate = session.can('operator')
  const canManage = session.can('admin')
  const project = useQuery({ queryKey: ['project', id], queryFn: () => api.project(id) })
  const instances = useQuery({ queryKey: ['instances', id], queryFn: () => api.instances(id) })
  const environments = useQuery({ queryKey: ['environments', id], queryFn: () => api.environments(id) })
  const dashboard = useQuery({ queryKey: ['dashboard'], queryFn: api.dashboard })
  const scope = useEnvironment()
  const [modal, setModal] = useState<'import' | 'associate' | 'edit' | 'remove' | null>(null)
  const [removeInstance, setRemoveInstance] = useState<InstanceView | null>(null)
  const [flow, setFlow] = useState<Flow | null>(null)
  const [logsFor, setLogsFor] = useState<InstanceView | null>(null)
  const [logFilters, setLogFilters] = useState<LogFilterState>(DEFAULT_FILTERS)
  const [tab, setTab] = useState('services')

  const sync = useFeedbackMutation({ mutationFn: () => api.syncProject(id), success: t('detail.synced'), invalidate: [[]] })
  const remove = useFeedbackMutation({
    mutationFn: () => api.removeProject(id),
    success: t('detail.unmanaged'),
    invalidate: [[]],
    onSuccess: () => navigate('/projects'),
  })
  const unlink = useFeedbackMutation({
    mutationFn: (instance: string) => api.removeInstance(instance),
    success: t('detail.serviceRemoved'),
    invalidate: [[]],
    onSuccess: () => setRemoveInstance(null),
  })
  const schedules = useQuery({ queryKey: ['schedules', id], queryFn: () => api.schedules(id), enabled: tab === 'schedules' })

  const p = project.data?.project
  const ready = dashboard.data?.integration_ready ?? false
  const cards = new Map(
    dashboard.data?.projects
      .find((c) => c.project.id === id)
      ?.environments.flatMap((e) => e.instances)
      .map((c) => [c.id, c]),
  )
  const views = instances.data?.instances ?? []
  // Ambiente do projeto com o nome selecionado no cabeçalho (IDs mudam de projeto para projeto).
  const projectEnv = scope.name !== null ? environments.data?.environments.find((e) => e.name === scope.name) : undefined
  const shown = views.filter((v) => scope.matches(v.environment.name))
  // Logs abertos de um serviço que saiu do ambiente selecionado são fechados.
  const openLogs = logsFor && scope.matches(logsFor.environment.name) ? logsFor : null
  const name = p?.display_name ?? p?.name ?? ''
  useBreadcrumbTail(p ? name : null)

  if (project.error) return <ErrorState error={project.error} onRetry={() => void project.refetch()} />
  if (!p) return <Skeleton label={t('detail.loading')} />

  const domains = dashboard.data?.projects.find((c) => c.project.id === id)?.custom_domains
  const scoped = scope.name !== null

  const servicesTab = (
    <SpaceBetween size="m">
      <Table
        variant="container"
        ariaLabels={{ tableLabel: t('detail.servicesTable') }}
        items={shown}
        trackBy={(v) => v.instance.id}
        header={
          <Header
            variant="h2"
            counter={`(${shown.length})`}
            actions={
              <SpaceBetween direction="horizontal" size="xs">
                {canOperate &&
                  (['start', 'stop'] as const).map((kind) => (
                    <Button
                      key={kind}
                      disabled={!ready || shown.length === 0 || (scoped && !projectEnv)}
                      onClick={() =>
                        setFlow({
                          kind,
                          target: { type: 'project', project_id: id, environment_id: projectEnv?.id ?? null },
                          title: t(scoped ? 'detail.titleEnv' : 'detail.titleAll', { kind: KIND_LABEL[kind], name, environment: scope.name }),
                          confirm: true,
                        })
                      }
                    >
                      {t(kind === 'start' ? (scoped ? 'detail.startEnv' : 'detail.startAll') : scoped ? 'detail.stopEnv' : 'detail.stopAll')}
                    </Button>
                  ))}
                {canManage && <Button onClick={() => setModal('associate')}>{t('detail.associateById')}</Button>}
                {canManage && (
                  <Button variant="primary" onClick={() => setModal('import')} disabled={!ready}>
                    {t('detail.importFromRailway')}
                  </Button>
                )}
              </SpaceBetween>
            }
          >
            {t('detail.services')}
          </Header>
        }
        empty={
          views.length > 0 && scope.name !== null ? (
            <EmptyState title={t('detail.noServices')}>{t('environment.notInProject', { ns: 'common', name: scope.name })}</EmptyState>
          ) : (
            <EmptyState title={t('detail.noServices')}>{t('detail.noServicesBody')}</EmptyState>
          )
        }
        columnDefinitions={[
          {
            id: 'service',
            header: t('detail.service'),
            cell: (v) => (
              <SpaceBetween size="xxs">
                {v.service.name}
                <Box variant="code" fontSize="body-s">
                  {v.service.railway_service_id.slice(0, 8)}
                </Box>
              </SpaceBetween>
            ),
          },
          { id: 'environment', header: t('detail.environment'), cell: (v) => v.environment.name },
          {
            id: 'state',
            header: t('detail.state'),
            cell: (v) => <ServiceStatus state={v.instance.observed_state} freshness={cards.get(v.instance.id)?.freshness ?? 'stale'} />,
          },
          {
            id: 'reading',
            header: t('detail.reading'),
            cell: (v) =>
              v.instance.not_found ? (
                <Box variant="small" color="text-status-error">
                  {t('detail.notFound')}
                </Box>
              ) : (
                <FreshnessNote freshness={cards.get(v.instance.id)?.freshness ?? 'stale'} observedAt={v.instance.last_observed_at} error={v.instance.last_sync_error} />
              ),
          },
          {
            id: 'actions',
            header: <span />,
            cell: (v) => {
              const card = cards.get(v.instance.id)
              const off = v.instance.observed_state === 'stopped' || v.instance.observed_state === 'failed'
              return (
                <SpaceBetween direction="horizontal" size="xs">
                  {canOperate && (
                    <Button
                      disabled={!ready || v.instance.not_found || card?.busy}
                      onClick={() =>
                        setFlow({
                          kind: off ? 'start' : 'stop',
                          target: { type: 'instance', instance_id: v.instance.id },
                          title: t('detail.actionTitle', { kind: off ? t('detail.start') : t('detail.stop'), service: v.service.name, environment: v.environment.name }),
                          confirm: false,
                        })
                      }
                    >
                      {off ? t('detail.start') : t('detail.stop')}
                    </Button>
                  )}
                  <Button
                    ariaLabel={t('detail.logsOf', { service: v.service.name, environment: v.environment.name })}
                    ariaExpanded={openLogs?.instance.id === v.instance.id}
                    disabled={v.instance.not_found}
                    onClick={() => {
                      setLogFilters(DEFAULT_FILTERS)
                      setLogsFor(openLogs?.instance.id === v.instance.id ? null : v)
                    }}
                  >
                    {t('detail.logs')}
                  </Button>
                  {canManage && (
                    <Button onClick={() => setRemoveInstance(v)}>
                      {t('detail.remove')}
                    </Button>
                  )}
                </SpaceBetween>
              )
            },
          },
        ]}
      />
      {openLogs && (
        <LogsPanel
          // Trocar de serviço recomeça o painel (filtros e acompanhamento).
          key={openLogs.instance.id}
          instanceId={openLogs.instance.id}
          filters={logFilters}
          onChange={setLogFilters}
          fileName={`${name}-${openLogs.service.name}-${openLogs.environment.name}`}
          title={t('detail.logsOf', { service: openLogs.service.name, environment: openLogs.environment.name })}
          actions={
            <SpaceBetween direction="horizontal" size="xs">
              <RouterLink to={`/logs?${filtersToParams(logFilters, new URLSearchParams({ instance: openLogs.instance.id })).toString()}`}>
                {t('detail.fullScreen')}
              </RouterLink>
              <Button variant="inline-link" onClick={() => setLogsFor(null)}>
                {t('detail.close')}
              </Button>
            </SpaceBetween>
          }
        />
      )}
    </SpaceBetween>
  )

  const environmentsTab = (
    <Table
      variant="container"
      ariaLabels={{ tableLabel: t('detail.envTable') }}
      loading={!environments.data}
      loadingText={t('detail.loading')}
      items={environments.data?.environments ?? []}
      trackBy="id"
      empty={<EmptyState title={t('detail.noEnvironments')}>{t('detail.noEnvironmentsBody')}</EmptyState>}
      header={<Header variant="h2" counter={`(${environments.data?.environments.length ?? 0})`}>{t('detail.tabEnvironments')}</Header>}
      columnDefinitions={[
        { id: 'name', header: t('detail.environment'), cell: (e) => <Box variant="code">{e.name}</Box> },
        { id: 'type', header: t('detail.type'), cell: (e) => (e.is_ephemeral ? t('detail.ephemeralPr') : t('detail.permanent')) },
        { id: 'managed', header: t('detail.managedServices'), cell: (e) => views.filter((v) => v.environment.id === e.id).length },
      ]}
    />
  )

  const schedulesTab = (
    <SpaceBetween size="m">
      <ErrorState error={schedules.error} onRetry={() => void schedules.refetch()} />
      <Table
        variant="container"
        ariaLabels={{ tableLabel: t('detail.schedulesTable') }}
        loading={schedules.isPending}
        loadingText={t('detail.loading')}
        items={schedules.data?.schedules ?? []}
        trackBy={(v) => v.schedule.id}
        header={<Header variant="h2" counter={`(${schedules.data?.schedules.length ?? 0})`}>{t('detail.tabSchedules')}</Header>}
        empty={
          <EmptyState title={t('detail.noSchedules')} action={<RouterLink to="/schedules">{t('detail.goSchedules')}</RouterLink>}>
            {t('detail.noSchedulesBody')}
          </EmptyState>
        }
        columnDefinitions={[
          { id: 'name', header: t('detail.schedule'), cell: ({ schedule: sc }) => <RouterLink to="/schedules">{sc.name}</RouterLink> },
          { id: 'days', header: t('detail.days'), cell: ({ schedule: sc }) => formatDays(sc.days) },
          {
            id: 'status',
            header: t('detail.status'),
            cell: ({ schedule: sc }) => (
              <StatusIndicator type={sc.paused_reason ? 'warning' : sc.enabled ? 'success' : 'stopped'}>
                {sc.paused_reason ? t('detail.paused') : sc.enabled ? t('detail.active') : t('detail.disabled')}
              </StatusIndicator>
            ),
          },
        ]}
      />
    </SpaceBetween>
  )

  return (
    <ContentLayout
      header={
        <Header
          variant="h1"
          description={<ProjectDomains domains={domains} />}
          actions={
            <SpaceBetween direction="horizontal" size="xs">
              {canManage && <Button onClick={() => setModal('remove')}>{t('detail.unmanage')}</Button>}
              {canManage && <Button onClick={() => setModal('edit')}>{t('detail.edit')}</Button>}
              {canOperate && (
                <Button variant="primary" onClick={() => sync.mutate()} loading={sync.isPending} disabled={!ready}>
                  {sync.isPending ? t('detail.syncing') : t('detail.sync')}
                </Button>
              )}
            </SpaceBetween>
          }
        >
          {name}
        </Header>
      }
    >
      <SpaceBetween size="l">
        <ErrorState error={instances.error} onRetry={() => void instances.refetch()} />
        {p.sync_status === 'not_found' && <Alert type="error">{t('detail.gone')}</Alert>}

        <Container>
          <KeyValuePairs
            columns={3}
            items={[
              { label: t('list.railwayId'), value: <Box variant="code">{p.railway_project_id}</Box> },
              { label: t('list.sync'), value: `${SYNC_LABEL[p.sync_status]} ${relativeTime(p.last_synced_at)}` },
              ...(p.description ? [{ label: t('edit.description'), value: p.description }] : []),
            ]}
          />
        </Container>

        <Tabs
          ariaLabel={t('detail.sections')}
          activeTabId={tab}
          onChange={(e) => setTab(e.detail.activeTabId)}
          tabs={[
            { id: 'services', label: `${t('detail.tabServices')} (${shown.length})`, content: tab === 'services' ? servicesTab : null },
            {
              id: 'environments',
              label: environments.data ? `${t('detail.tabEnvironments')} (${environments.data.environments.length})` : t('detail.tabEnvironments'),
              content: tab === 'environments' ? environmentsTab : null,
            },
            {
              id: 'schedules',
              label: schedules.data ? `${t('detail.tabSchedules')} (${schedules.data.schedules.length})` : t('detail.tabSchedules'),
              content: tab === 'schedules' ? schedulesTab : null,
            },
          ]}
        />
      </SpaceBetween>

      {modal === 'import' && <ImportInstances projectId={id} onClose={() => setModal(null)} />}
      {modal === 'associate' && (
        <Modal title={t('detail.associateTitle')} onClose={() => setModal(null)}>
          <AssociateForm projectId={id} environmentId={projectEnv?.railway_environment_id} onDone={() => setModal(null)} />
        </Modal>
      )}
      {modal === 'edit' && <EditProject project={p} onClose={() => setModal(null)} />}
      {modal === 'remove' && (
        <ConfirmDialog
          title={t('detail.removeTitle')}
          message={
            <SpaceBetween size="s">
              <p>
                <Trans t={t} i18nKey="detail.removeBody" values={{ name }} components={{ 1: <strong /> }} />
              </p>
              <Box color="text-body-secondary">{t('detail.removeNote')}</Box>
            </SpaceBetween>
          }
          confirmLabel={t('detail.confirmRemove')}
          danger
          busy={remove.isPending}
          error={remove.error ? errorMessage(remove.error) : undefined}
          onConfirm={() => remove.mutate()}
          onClose={() => setModal(null)}
        />
      )}
      {removeInstance && (
        <ConfirmDialog
          title={t('detail.removeServiceTitle')}
          message={
            <p>
              <Trans
                t={t}
                i18nKey="detail.unlink"
                values={{ service: removeInstance.service.name, environment: removeInstance.environment.name }}
                components={{ 1: <strong /> }}
              />
            </p>
          }
          confirmLabel={t('detail.confirmRemove')}
          danger
          busy={unlink.isPending}
          error={unlink.error ? errorMessage(unlink.error) : undefined}
          onConfirm={() => unlink.mutate(removeInstance.instance.id)}
          onClose={() => setRemoveInstance(null)}
        />
      )}
      {flow && <OperationFlow {...flow} onClose={() => setFlow(null)} />}
    </ContentLayout>
  )
}
