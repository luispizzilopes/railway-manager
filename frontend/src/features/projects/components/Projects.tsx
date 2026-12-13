import Alert from '@cloudscape-design/components/alert'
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
import SpaceBetween from '@/shared/components/SpaceBetween/SpaceBetween'
import StatusIndicator from '@cloudscape-design/components/status-indicator'
import Table from '@cloudscape-design/components/table'
import TextFilter from '@cloudscape-design/components/text-filter'
import { useQuery } from '@tanstack/react-query'
import { type FormEvent, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'

import { api, isUuid } from '@/shared/api/client'
import type { Project, ProjectImportReport } from '@/shared/api/types'
import { Modal } from '@/shared/components/Modal/Modal'
import { ProjectDomains } from '@/shared/components/ProjectDomains/ProjectDomains'
import { RouterLink } from '@/shared/components/RouterLink/RouterLink'
import { EmptyState, ErrorState, Skeleton } from '@/shared/components/States/States'
import { useCloudscapeStrings } from '@/shared/i18n/CloudscapeI18n'
import { useEnvironment } from '@/shared/hooks/useEnvironment'
import { useFeedbackMutation } from '@/shared/hooks/useFeedbackMutation'
import { useTableCollection } from '@/shared/hooks/useTableCollection'
import { SYNC_LABEL, relativeTime } from '@/shared/lib/format'
import { useSession } from '@/features/auth/lib/session'

/** Cadastro manual por Railway Project ID. */
export function RegisterProjectForm({ onDone }: { onDone: () => void }) {
  const { t } = useTranslation('projects')
  const [id, setId] = useState('')
  const [name, setName] = useState('')
  const [touched, setTouched] = useState(false)
  const invalid = id.trim() !== '' && !isUuid(id)
  const create = useFeedbackMutation({
    mutationFn: () => api.createProject(id.trim(), name.trim() || undefined),
    success: t('register.done'),
    invalidate: [[]],
    onSuccess: () => onDone(),
  })

  function submit(e: FormEvent) {
    e.preventDefault()
    setTouched(true)
    if (!isUuid(id)) return
    create.mutate()
  }

  return (
    <form onSubmit={submit} aria-label={t('register.label')}>
      <Form
        actions={
          <Button variant="primary" formAction="submit" loading={create.isPending}>
            {create.isPending ? t('register.validating') : t('register.submit')}
          </Button>
        }
      >
        <SpaceBetween size="m">
          <FormField stretch label={t('register.id')} errorText={touched && (invalid || !id.trim()) ? t('register.idError') : undefined}>
            <Input
              value={id}
              onChange={(e) => setId(e.detail.value)}
              onBlur={() => setTouched(true)}
              placeholder="00000000-0000-0000-0000-000000000000"
              invalid={touched && (invalid || !id.trim())}
            />
          </FormField>
          <FormField stretch label={t('register.name')} description={t('register.nameHint')}>
            <Input value={name} onChange={(e) => setName(e.detail.value)} />
          </FormField>
          <ErrorState error={create.error} />
        </SpaceBetween>
      </Form>
    </form>
  )
}

function DiscoverProjects({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation('projects')
  const discovery = useQuery({ queryKey: ['discover-projects'], queryFn: api.discoverProjects })
  const [selected, setSelected] = useState<string[]>([])
  const [report, setReport] = useState<ProjectImportReport | null>(null)
  const importMany = useFeedbackMutation({
    mutationFn: () => api.importProjects(selected),
    success: (r) => t('discover.imported', { count: r.imported.length }),
    invalidate: [[]],
    onSuccess: (r) => {
      setReport(r)
      setSelected([])
    },
  })
  const toggle = (id: string) => setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]))

  return (
    <Modal
      title={t('discover.title')}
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
        <ErrorState error={discovery.error} onRetry={() => void discovery.refetch()} />
        {report && (
          <Alert type="success">
            <span role="status">
              {t('discover.reportImported', { count: report.imported.length })}
              {report.already_managed.length > 0 && t('discover.reportAlready', { count: report.already_managed.length })}
              {report.failed.length > 0 && t('discover.reportFailed', { count: report.failed.length, reasons: report.failed.map((f) => f.reason).join('; ') })}.
            </span>
          </Alert>
        )}
        {discovery.isPending && <Skeleton label={t('discover.querying')} />}
        {discovery.data?.workspaces.map((group) => (
          <SpaceBetween size="xs" key={group.workspace?.id ?? 'sem-workspace'}>
            <Header variant="h3">{group.workspace?.name ?? t('discover.noWorkspace')}</Header>
            {group.projects.length === 0 ? (
              <Box color="text-body-secondary">{t('discover.noProjects')}</Box>
            ) : (
              group.projects.map(({ project, managed }) => (
                <Checkbox
                  key={project.id}
                  disabled={managed}
                  checked={managed || selected.includes(project.id)}
                  onChange={() => toggle(project.id)}
                  description={managed ? t('discover.managed') : undefined}
                >
                  {project.name} <Box variant="code">{project.id.slice(0, 8)}</Box>
                </Checkbox>
              ))
            )}
          </SpaceBetween>
        ))}
      </SpaceBetween>
    </Modal>
  )
}

export function Projects() {
  const { t } = useTranslation('projects')
  const strings = useCloudscapeStrings()
  const navigate = useNavigate()
  const canManage = useSession().can('admin')
  const projects = useQuery({ queryKey: ['projects'], queryFn: api.projects })
  const dashboard = useQuery({ queryKey: ['dashboard'], queryFn: api.dashboard })
  const domains = new Map(dashboard.data?.projects.map((c) => [c.project.id, c.custom_domains]))
  const environment = useEnvironment()
  // Serviços gerenciados de cada projeto no ambiente selecionado no cabeçalho.
  const servicesInScope = new Map(
    dashboard.data?.projects.map((c) => [
      c.project.id,
      c.environments.filter((e) => environment.matches(e.environment.name)).reduce((n, e) => n + e.instances.length, 0),
    ]),
  )
  const [mode, setMode] = useState<'discover' | 'manual' | null>(null)
  const all = projects.data?.projects ?? []
  const nameOf = (p: Project) => p.display_name ?? p.name
  const { items, actions, filteredItemsCount, collectionProps, filterProps, paginationProps } = useTableCollection('projects', all, {
    filtering: { filteringFunction: (p, text) => nameOf(p).toLowerCase().includes(text.trim().toLowerCase()) },
    selection: {},
    sorting: { defaultState: { sortingColumn: { sortingField: 'name' } } },
  })
  const selected = collectionProps.selectedItems?.[0]

  return (
    <ContentLayout
      header={
        <Header
          variant="h1"
          description={t('list.subtitle')}
          actions={
            canManage ? (
              <SpaceBetween direction="horizontal" size="xs">
                <Button onClick={() => setMode('manual')}>{t('list.registerById')}</Button>
                <Button variant="primary" onClick={() => setMode('discover')}>
                  {t('list.importAccount')}
                </Button>
              </SpaceBetween>
            ) : undefined
          }
        >
          {t('list.title')}
        </Header>
      }
    >
      <SpaceBetween size="m">
        <ErrorState error={projects.error} onRetry={() => void projects.refetch()} retrying={projects.isFetching} />
        {projects.isPending && <Skeleton label={t('list.loading')} />}
        {projects.data && all.length === 0 && (
          <EmptyState
            title={t('list.emptyTitle')}
            action={
              canManage ? (
                <Button variant="primary" onClick={() => setMode('discover')}>
                  {t('list.importAccount')}
                </Button>
              ) : undefined
            }
          >
            {canManage ? t('list.emptyAdmin') : t('list.emptyViewer')}
          </EmptyState>
        )}
        {all.length > 0 && (
          <Table
            {...collectionProps}
            variant="container"
            ariaLabels={{
              tableLabel: t('list.table'),
              selectionGroupLabel: t('list.selectAria'),
              itemSelectionLabel: (_, item) => t('list.selectRow', { name: nameOf(item) }),
              allItemsSelectionLabel: () => t('list.selectAria'),
            }}
            selectionType="single"
            trackBy="id"
            items={items}
            header={
              <Header
                variant="h2"
                counter={`(${all.length})`}
                actions={
                  <ButtonDropdown
                    disabled={!selected}
                    items={[{ id: 'open', text: t('list.open') }]}
                    onItemClick={(e) => {
                      if (e.detail.id === 'open' && selected) navigate(`/projects/${selected.id}`)
                    }}
                  >
                    {t('list.actions')}
                  </ButtonDropdown>
                }
              >
                {t('list.title')}
              </Header>
            }
            filter={
              <TextFilter
                {...filterProps}
                {...strings.textFilter}
                filteringAriaLabel={t('list.search')}
                filteringPlaceholder={t('list.searchPlaceholder')}
                countText={t('list.count', { count: filteredItemsCount ?? 0 })}
              />
            }
            pagination={<Pagination {...paginationProps} />}
            empty={
              <EmptyState title={t('list.noneTitle')} action={<Button onClick={() => actions.setFiltering('')}>{t('list.clearSearch')}</Button>}>
                {t('list.noneBody')}
              </EmptyState>
            }
            columnDefinitions={[
              {
                id: 'name',
                header: t('list.project'),
                sortingField: 'name',
                cell: (p) => (
                  <SpaceBetween size="xxs">
                    <RouterLink to={`/projects/${p.id}`}>{nameOf(p)}</RouterLink>
                    <ProjectDomains domains={domains.get(p.id)} />
                    {p.description && (
                      <Box variant="small" color="text-body-secondary">
                        {p.description}
                      </Box>
                    )}
                  </SpaceBetween>
                ),
              },
              {
                id: 'services',
                header: t('list.services', { environment: environment.name ?? t('environment.all', { ns: 'common' }) }),
                cell: (p) => servicesInScope.get(p.id) ?? 0,
              },
              { id: 'railway', header: t('list.railwayId'), cell: (p) => <Box variant="code">{p.railway_project_id}</Box> },
              {
                id: 'sync',
                header: t('list.sync'),
                cell: (p) => (
                  <SpaceBetween size="xxs">
                    <StatusIndicator type={p.sync_status === 'ok' ? 'success' : p.sync_status === 'never' ? 'pending' : 'error'}>
                      {SYNC_LABEL[p.sync_status]}
                    </StatusIndicator>
                    <Box variant="small" color="text-body-secondary">
                      {relativeTime(p.last_synced_at)}
                    </Box>
                  </SpaceBetween>
                ),
              },
              { id: 'created', header: t('list.registered'), cell: (p) => relativeTime(p.created_at) },
            ]}
          />
        )}
      </SpaceBetween>
      {mode === 'discover' && <DiscoverProjects onClose={() => setMode(null)} />}
      {mode === 'manual' && (
        <Modal title={t('register.label')} onClose={() => setMode(null)}>
          <RegisterProjectForm onDone={() => setMode(null)} />
        </Modal>
      )}
    </ContentLayout>
  )
}
