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
import { EnvironmentMismatch } from '@/shared/components/EnvironmentNotice/EnvironmentNotice'
import { EmptyState, ErrorState, Skeleton } from '@/shared/components/States/States'
import { useEnvironment } from '@/shared/hooks/useEnvironment'
import { type LogFilterState, filtersToParams, paramsToFilters } from '@/features/logs/lib/filters'
import { LogsPanel } from './LogsPanel'

/** Escolha do serviço (projeto → serviço, no ambiente do cabeçalho) e logs dele, com o estado na URL. */
export function Logs() {
  const { t } = useTranslation('logs')
  const [params, setParams] = useSearchParams()
  const dashboard = useQuery({ queryKey: ['dashboard'], queryFn: api.dashboard })
  const environment = useEnvironment()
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
  // Só os serviços do ambiente selecionado no cabeçalho entram nos seletores.
  const { matches } = environment
  const inScope = useMemo(() => options.filter((o) => matches(o.environmentName)), [options, matches])
  const found = options.find((o) => o.id === instanceId)
  const [projectId, setProjectId] = useState('')
  // Ao abrir por link (ou trocar de instância), o projeto segue a instância da URL.
  useEffect(() => {
    if (found) setProjectId(found.projectId)
  }, [found])

  const projects = useMemo(
    () => [...new Map(inScope.map((o) => [o.projectId, o.projectName])).entries()],
    [inScope],
  )
  const services = inScope.filter((o) => o.projectId === projectId)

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
  // Instância de outro ambiente (link antigo ou troca no cabeçalho): não mostra os logs dela.
  const elsewhere = found && !environment.matches(found.environmentName) ? found.environmentName : null

  const choose = { value: '', label: t('choose') }
  const projectOptions = [choose, ...projects.map(([id, name]) => ({ value: id, label: name }))]
  // Com "todos os ambientes", o mesmo serviço aparece uma vez por ambiente.
  const serviceOptions = [
    choose,
    ...services.map((x) => ({ value: x.id, label: environment.name === null ? `${x.service} · ${x.environmentName}` : x.service })),
  ]

  return (
    <ContentLayout header={<Header variant="h1" description={t('pageSubtitle')}>{t('title')}</Header>}>
      <SpaceBetween size="l">
        {inScope.length === 0 ? (
          <EmptyState title={t('emptyTitle')}>{t('emptyBody')}</EmptyState>
        ) : (
          <Container>
            <ColumnLayout columns={2}>
              <FormField stretch label={t('project')}>
                <Select
                  selectedOption={projectOptions.find((o) => o.value === projectId) ?? choose}
                  options={projectOptions}
                  onChange={(e) => {
                    setProjectId(e.detail.selectedOption.value ?? '')
                    chooseInstance('')
                  }}
                />
              </FormField>
              <FormField stretch label={t('service')}>
                <Select
                  selectedOption={serviceOptions.find((o) => o.value === (found ? instanceId : '')) ?? choose}
                  options={serviceOptions}
                  disabled={services.length === 0}
                  onChange={(e) => chooseInstance(e.detail.selectedOption.value ?? '')}
                />
              </FormField>
            </ColumnLayout>
          </Container>
        )}

        {missing ? (
          <EmptyState title={t('missingTitle')}>{t('missingBody')}</EmptyState>
        ) : elsewhere ? (
          <EnvironmentMismatch name={elsewhere} />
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
        ) : inScope.length > 0 ? (
          <EmptyState title={t('pickTitle')}>{t('pickBody')}</EmptyState>
        ) : null}
      </SpaceBetween>
    </ContentLayout>
  )
}
