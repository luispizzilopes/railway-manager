// Blocos de saída do console como componentes (tabelas reais, cópia de IDs, estados em texto).

import Box from '@cloudscape-design/components/box'
import Button from '@cloudscape-design/components/button'
import Header from '@cloudscape-design/components/header'
import StatusIndicator, { type StatusIndicatorProps } from '@cloudscape-design/components/status-indicator'
import Table from '@cloudscape-design/components/table'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import type { ItemResult, OperationItem, Plan } from '@/shared/api/types'
import { ServiceStatus } from '@/shared/components/ServiceStatus/ServiceStatus'
import { currentLanguage } from '@/shared/i18n'
import { KIND_LABEL, RESULT_LABEL, STATUS_LABEL, formatDuration } from '@/shared/lib/format'
import type { Block, Cell } from '@/features/console/state/types'
import { consoleBlock, consolePre, tone } from './consoleStyles'

const RESULT_TYPE: Record<ItemResult, StatusIndicatorProps.Type> = {
  pending: 'pending',
  running: 'in-progress',
  verifying: 'in-progress',
  succeeded: 'success',
  failed: 'error',
  skipped: 'stopped',
  timed_out: 'warning',
  interrupted: 'warning',
}

function CopyId({ id }: { id: string }) {
  const { t } = useTranslation('console')
  const [copied, setCopied] = useState(false)
  async function copy() {
    try {
      await navigator.clipboard.writeText(id)
      setCopied(true)
      setTimeout(() => setCopied(false), 1200)
    } catch {
      // sem área de transferência: o título ainda mostra o ID completo
    }
  }
  return (
    <span title={t('m.out.copyTitle', { id })}>
      <Button variant="inline-link" onClick={copy}>
        {copied ? t('m.out.copied') : id.slice(0, 8)}
      </Button>
    </span>
  )
}

function CellView({ cell }: { cell: Cell }) {
  if (cell === null || cell === undefined) return null
  if (typeof cell === 'string' || typeof cell === 'number') return <>{cell}</>
  if ('state' in cell) return <ServiceStatus state={cell.state} />
  if ('result' in cell) return <StatusIndicator type={RESULT_TYPE[cell.result]}>{RESULT_LABEL[cell.result]}</StatusIndicator>
  if ('id' in cell) return <CopyId id={cell.id} />
  return <span style={tone(cell.tone)}>{cell.text}</span>
}

function ConsoleTable({ title, columns, rows }: { title?: string; columns: string[]; rows: Cell[][] }) {
  return (
    <div style={consoleBlock}>
      <Table
        variant="embedded"
        ariaLabels={{ tableLabel: title ?? columns.join(', ') }}
        header={title ? <Header variant="h3">{title}</Header> : undefined}
        items={rows.map((cells, id) => ({ id, cells }))}
        trackBy="id"
        columnDefinitions={columns.map((c, j) => ({ id: `${j}-${c}`, header: c, cell: (row: { cells: Cell[] }) => <CellView cell={row.cells[j]} /> }))}
      />
    </div>
  )
}

function PlanBlock({ plan }: { plan: Plan }) {
  const { t } = useTranslation('console')
  const counts = { will_stop: 0, will_start: 0, will_skip: 0 }
  for (const e of plan.entries) counts[e.action]++
  const total =
    [
      counts.will_stop && t('m.out.toStop', { count: counts.will_stop }),
      counts.will_start && t('m.out.toStart', { count: counts.will_start }),
      counts.will_skip && t('m.out.skipped', { count: counts.will_skip }),
    ]
      .filter(Boolean)
      .join(' · ') || t('m.out.nothing')
  return (
    <div style={consoleBlock} data-testid="con-plan">
      <ConsoleTable
        title={t('m.out.planTitle', { kind: KIND_LABEL[plan.kind], total })}
        columns={[t('m.out.planCols.project'), t('m.out.planCols.service'), t('m.out.planCols.environment'), t('m.out.planCols.current'), t('m.out.planCols.action')]}
        rows={plan.entries.map((e) => [
          e.project_name,
          e.service_name,
          e.environment_name,
          { state: e.current_state },
          e.action === 'will_skip'
            ? { text: `${e.fails ? t('m.out.willFail') : t('m.out.willSkip')}: ${e.reason ?? ''}`, tone: e.fails ? 'error' : 'muted' }
            : { text: t(`m.out.act.${e.action}`), tone: 'info' },
        ])}
      />
      <Box color="text-body-secondary">
        {t('m.out.planFooter', { count: plan.estimate.mutations, time: new Date(plan.expires_at).toLocaleTimeString(currentLanguage()) })}
      </Box>
    </div>
  )
}

function ProgressBlock({ block }: { block: Extract<Block, { kind: 'progress' }> }) {
  const { t } = useTranslation('console')
  const items: OperationItem[] = block.items
  const status = block.status ? STATUS_LABEL[block.status] : t('m.out.starting')
  return (
    <div style={consoleBlock} data-testid="con-progress">
      <Box variant="strong">
        {t('m.out.operation')} <CopyId id={block.operationId} /> — {KIND_LABEL[block.powerKind]} · {status}
        {!block.done && !block.detached && <Box variant="span" color="text-body-secondary">{t('m.out.following')}</Box>}
        {block.detached && !block.done && <Box variant="span" color="text-body-secondary">{t('m.out.detached')}</Box>}
      </Box>
      {items.length > 0 && (
        <ConsoleTable
          columns={[t('m.out.progCols.project'), t('m.out.progCols.service'), t('m.out.progCols.environment'), t('m.out.progCols.result'), t('m.out.progCols.final'), t('m.out.progCols.duration')]}
          rows={items.map((i) => [
            i.label.project_name,
            i.label.service_name,
            i.label.environment_name,
            i.error_message ? { text: `${RESULT_LABEL[i.result]}: ${i.error_message}`, tone: 'error' } : { result: i.result },
            i.final_state ? { state: i.final_state } : '—',
            formatDuration(i.duration_ms),
          ])}
        />
      )}
    </div>
  )
}

export function BlockView({ block }: { block: Block }) {
  const { t } = useTranslation('console')
  switch (block.kind) {
    case 'input':
      return (
        <div>
          <span aria-hidden>›</span> {block.text}
        </div>
      )
    case 'text':
      return <div style={tone(block.tone)}>{block.text}</div>
    case 'table':
      return <ConsoleTable title={block.title} columns={block.columns} rows={block.rows} />
    case 'json':
      return <pre style={consolePre}>{JSON.stringify(block.value, null, 2)}</pre>
    case 'plan':
      return <PlanBlock plan={block.plan} />
    case 'progress':
      return <ProgressBlock block={block} />
    case 'error':
      return (
        <div style={tone('error')} role="alert">
          {t('m.out.error', { status: block.status ? ` ${block.status}` : '', message: block.message })}
          {block.details !== undefined && block.details !== null && <pre style={consolePre}>{JSON.stringify(block.details, null, 2)}</pre>}
        </div>
      )
  }
}
