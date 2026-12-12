import Alert from '@cloudscape-design/components/alert'
import Box from '@cloudscape-design/components/box'
import Button from '@cloudscape-design/components/button'
import Checkbox from '@cloudscape-design/components/checkbox'
import ColumnLayout from '@cloudscape-design/components/column-layout'
import Container from '@cloudscape-design/components/container'
import FormField from '@cloudscape-design/components/form-field'
import Header from '@cloudscape-design/components/header'
import Input from '@cloudscape-design/components/input'
import Select from '@cloudscape-design/components/select'
import SpaceBetween from '@/shared/components/SpaceBetween/SpaceBetween'
import { useQuery } from '@tanstack/react-query'
import { type ReactNode, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { api } from '@/shared/api/client'
import { formatDateTime, shortId } from '@/shared/lib/format'
import { type LogFilterState, LIMITS, SEVERITIES, toApiFilters } from '@/features/logs/lib/filters'
import { LogViewer, severityLabel } from './LogViewer'
import { useLogs } from '@/features/logs/hooks/useLogs'
import { DATETIME_HINT } from '@/shared/lib/brand'

const LOG_TYPES = ['runtime', 'build'] as const

export interface LogsPanelProps {
  instanceId: string
  filters: LogFilterState
  onChange: (next: LogFilterState) => void
  /** Nome do arquivo baixado, sem extensão. */
  fileName: string
  /** Conteúdo à direita do título (links, botão de fechar). */
  actions?: ReactNode
  title?: ReactNode
}

/** Filtros, deploy, acompanhamento ao vivo e lista de logs de uma instância. */
export function LogsPanel({ instanceId, filters, onChange, fileName, actions, title }: LogsPanelProps) {
  const { t } = useTranslation('logs')
  const deployments = useQuery({
    queryKey: ['instance-deployments', instanceId],
    queryFn: () => api.instanceDeployments(instanceId),
  })
  const list = deployments.data?.deployments ?? []
  const currentId = list.find((d) => d.is_current)?.id
  const viewingOld = Boolean(filters.deployment) && filters.deployment !== currentId
  // Build, deploy antigo e intervalo fechado não têm o que acompanhar.
  const live = filters.type === 'runtime' && !viewingOld && !filters.end
  const logs = useLogs({ instanceId, filters: toApiFilters(filters), live })

  // O texto só vai ao Railway ao confirmar (Enter ou sair do campo), não a cada tecla.
  const [text, setText] = useState(filters.q)
  useEffect(() => setText(filters.q), [filters.q])
  const commitText = () => {
    if (text !== filters.q) onChange({ ...filters, q: text })
  }
  const set = (patch: Partial<LogFilterState>) => onChange({ ...filters, ...patch })

  function toggleSeverity(level: (typeof SEVERITIES)[number], on: boolean) {
    set({ severity: on ? [...filters.severity, level] : filters.severity.filter((s) => s !== level) })
  }

  const noDeployment = logs.deployment !== null && logs.deployment.id === null
  const typeOptions = LOG_TYPES.map((type) => ({ value: type, label: t(`panel.${type}`) }))
  const deployOptions = [
    { value: '', label: t('panel.current') },
    ...list.map((d) => ({
      value: d.id,
      label: `${d.status} · ${d.created_at ? formatDateTime(d.created_at) : t('panel.noDate')} · ${shortId(d.id)}${d.is_current ? t('panel.currentTag') : ''}`,
    })),
  ]
  const limitOptions = LIMITS.map((n) => ({ value: String(n), label: String(n) }))

  return (
    <section aria-label={t('title')}>
      <Container header={<Header variant="h2" actions={actions}>{title ?? t('title')}</Header>}>
        <SpaceBetween size="m">
          <form
            aria-label={t('panel.filters')}
            onSubmit={(e) => {
              e.preventDefault()
              commitText()
            }}
          >
            <SpaceBetween size="m">
              <ColumnLayout columns={3}>
                <FormField stretch label={t('panel.type')}>
                  <Select
                    selectedOption={typeOptions.find((o) => o.value === filters.type) ?? typeOptions[0]}
                    options={typeOptions}
                    onChange={(e) => set({ type: e.detail.selectedOption.value as LogFilterState['type'], deployment: '' })}
                  />
                </FormField>
                <FormField stretch label={t('panel.deploy')}>
                  <Select
                    selectedOption={deployOptions.find((o) => o.value === filters.deployment) ?? deployOptions[0]}
                    options={deployOptions}
                    onChange={(e) => set({ deployment: e.detail.selectedOption.value ?? '' })}
                  />
                </FormField>
                <FormField stretch label={t('panel.lines')}>
                  <Select
                    selectedOption={limitOptions.find((o) => o.value === String(filters.limit)) ?? limitOptions[0]}
                    options={limitOptions}
                    onChange={(e) => set({ limit: Number(e.detail.selectedOption.value) })}
                  />
                </FormField>
                <FormField stretch label={t('panel.from')}>
                  <Input type="text" placeholder={DATETIME_HINT} value={filters.start} onChange={(e) => set({ start: e.detail.value })} />
                </FormField>
                <FormField stretch label={t('panel.to')} description={filters.end ? t('panel.toHint') : undefined}>
                  <Input type="text" placeholder={DATETIME_HINT} value={filters.end} onChange={(e) => set({ end: e.detail.value })} />
                </FormField>
                <FormField stretch label={t('panel.filterText')} description={t('panel.filterTextHint')}>
                  <Input
                    type="search"
                    value={text}
                    onChange={(e) => setText(e.detail.value)}
                    onBlur={commitText}
                    onKeyDown={(e) => {
                      // O formulário tem vários campos e nenhum botão de envio: o Enter é tratado aqui.
                      if (e.detail.key === 'Enter') commitText()
                    }}
                    placeholder={t('panel.filterPlaceholder')}
                  />
                </FormField>
              </ColumnLayout>
              <FormField stretch label={t('panel.severity')}>
                <SpaceBetween direction="horizontal" size="m">
                  {SEVERITIES.map((level) => (
                    <Checkbox key={level} checked={filters.severity.includes(level)} onChange={(e) => toggleSeverity(level, e.detail.checked)}>
                      {severityLabel(level)}
                    </Checkbox>
                  ))}
                </SpaceBetween>
              </FormField>
            </SpaceBetween>
          </form>

          {logs.deployment && logs.deployment.id && !logs.deployment.isCurrent && (
            <Alert type="info">
              <span role="status">{t('panel.oldDeploy', { status: logs.deployment.status ?? t('panel.noStatus') })}</span>
            </Alert>
          )}

          <LogViewer
            lines={logs.lines}
            loading={logs.loading}
            error={logs.error}
            notice={logs.notice}
            truncated={logs.truncated}
            noDeployment={noDeployment}
            fileName={fileName}
            onRetry={logs.reload}
            toolbar={
              <>
                {live && (
                  <Button onClick={() => logs.setPaused(!logs.paused)}>{logs.paused ? t('panel.resume') : t('panel.pause')}</Button>
                )}
                <Button onClick={logs.reload} loading={logs.loading}>
                  {t('panel.refresh')}
                </Button>
              </>
            }
          />
          {live && !logs.paused && !noDeployment && (
            <Box color="text-body-secondary" variant="small">
              <span role="status">{t('panel.live')}</span>
            </Box>
          )}
          {live && logs.paused && (
            <Box color="text-body-secondary" variant="small">
              <span role="status">{t('panel.paused')}</span>
            </Box>
          )}
        </SpaceBetween>
      </Container>
    </section>
  )
}
