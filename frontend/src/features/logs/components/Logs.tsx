import Container from '@cloudscape-design/components/container'
import ColumnLayout from '@cloudscape-design/components/column-layout'
import ContentLayout from '@cloudscape-design/components/content-layout'
import FormField from '@cloudscape-design/components/form-field'
import Header from '@cloudscape-design/components/header'
import Select from '@cloudscape-design/components/select'
import SpaceBetween from '@/shared/components/SpaceBetween/SpaceBetween'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router'

import { api } from '@/shared/api/client'
import { EmptyState, ErrorState, Skeleton } from '@/shared/components/States/States'
import { type LogFilterState, filtersToParams, paramsToFilters } from '@/features/logs/lib/filters'
import { LogsPanel } from './LogsPanel'

/** Escolha do serviço (projeto → ambiente → serviço) e logs dele, com o estado na URL. */
export function Logs() {
  const { t } = useTranslation('logs')
  const [params, setParams] = useSearchParams()
  const dashboard = useQuery({ queryKey: ['dashboard'], queryFn: api.dashboard })
  const instanceId = params.get('instance') ?? ''
  const filters = useMemo(() => paramsToFilters(params), [params])

  // Instâncias gerenciadas, achatadas com o contexto necessário para os seletores.
  const options = useMemo(
    () =>
      (dashboard.data?.projects ?? []).flatMap((p) =>
        p.environments.flatMap((e) =>
          e.instances.map((card) => ({
            id: card.id,
            service: card.service_name,
            projectId: p.project.id,
            projectName: p.project.display_name ?? p.project.name,
            environmentId: e.environment.id,
            environmentName: e.environment.name,
          })),
        ),
      ),
    [dashboard.data],
  )
  const found = options.find((o) => o.id === instanceId)
  const [projectId, setProjectId] = useState('')
  const [environmentId, setEnvironmentId] = useState('')
  // Ao abrir por link (ou trocar de instância), os seletores seguem a instância da URL.
  useEffect(() => {
    if (found) {
      setProjectId(found.projectId)
      setEnvironmentId(found.environmentId)
    }
  }, [found])

  const projects = useMemo(
    () => [...new Map(options.map((o) => [o.projectId, o.projectName])).entries()],
    [options],
  )
  const environments = useMemo(
    () => [...new Map(options.filter((o) => o.projectId === projectId).map((o) => [o.environmentId, o.environmentName])).entries()],
    [options, projectId],
  )
  const services = options.filter((o) => o.projectId === projectId && o.environmentId === environmentId)

  function chooseInstance(id: string) {
    const next = new URLSearchParams(params)
    if (id) next.set('instance', id)
    else next.delete('instance')
    setParams(next, { replace: true })
  }

  function changeFilters(state: LogFilterState) {
    setParams(
      (prev) => {
        const next = filtersToParams(state, new URLSearchParams(prev))
        if (instanceId) next.set('instance', instanceId)
        return next
      },
      { replace: true },
    )
  }

  if (dashboard.error) return <ErrorState error={dashboard.error} onRetry={() => void dashboard.refetch()} />
  if (!dashboard.data) return <Skeleton label={t('loadingServices')} />

  const missing = Boolean(instanceId) && !found

  const choose = { value: '', label: t('choose') }
  const projectOptions = [choose, ...projects.map(([id, name]) => ({ value: id, label: name }))]
  const environmentOptions = [choose, ...environments.map(([id, name]) => ({ value: id, label: name }))]
  const serviceOptions = [choose, ...services.map((x) => ({ value: x.id, label: x.service }))]

  return (
    <ContentLayout header={<Header variant="h1" description={t('pageSubtitle')}>{t('title')}</Header>}>
      <SpaceBetween size="l">
        {options.length === 0 ? (
          <EmptyState title={t('emptyTitle')}>{t('emptyBody')}</EmptyState>
        ) : (
          <Container>
            <ColumnLayout columns={3}>
              <FormField stretch label={t('project')}>
                <Select
                  selectedOption={projectOptions.find((o) => o.value === projectId) ?? choose}
                  options={projectOptions}
                  onChange={(e) => {
                    setProjectId(e.detail.selectedOption.value ?? '')
                    setEnvironmentId('')
                    chooseInstance('')
                  }}
                />
              </FormField>
              <FormField stretch label={t('environment')}>
                <Select
                  selectedOption={environmentOptions.find((o) => o.value === environmentId) ?? choose}
                  options={environmentOptions}
                  disabled={!projectId}
                  onChange={(e) => {
                    setEnvironmentId(e.detail.selectedOption.value ?? '')
                    chooseInstance('')
                  }}
                />
              </FormField>
              <FormField stretch label={t('service')}>
                <Select
                  selectedOption={serviceOptions.find((o) => o.value === (found ? instanceId : '')) ?? choose}
                  options={serviceOptions}
                  disabled={!environmentId}
                  onChange={(e) => chooseInstance(e.detail.selectedOption.value ?? '')}
                />
              </FormField>
            </ColumnLayout>
          </Container>
        )}

        {missing ? (
          <EmptyState title={t('missingTitle')}>{t('missingBody')}</EmptyState>
        ) : found ? (
          <LogsPanel
            // A troca de serviço recomeça o estado interno do painel.
            key={found.id}
            instanceId={found.id}
            filters={filters}
            onChange={changeFilters}
            fileName={`${found.projectName}-${found.service}-${found.environmentName}`}
            title={`${found.service} · ${found.environmentName}`}
          />
        ) : options.length > 0 ? (
          <EmptyState title={t('pickTitle')}>{t('pickBody')}</EmptyState>
        ) : null}
      </SpaceBetween>
    </ContentLayout>
  )
}
