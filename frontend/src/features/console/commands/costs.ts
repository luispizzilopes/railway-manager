// Custos do ciclo atual: relatório geral, detalhe de um projeto e releitura forçada.

import type { CostReport, ProjectCost, ResourceBreakdown } from '@/shared/api/types'
import { errorMessage } from '@/shared/i18n/errors'
import { ApiError } from '@/shared/api/client'
import { formatCurrency, formatDate } from '@/shared/lib/format'
import { flag } from '@/features/console/engine/parse'
import type { Cell, CommandDef, Ctx, Invocation } from '@/features/console/state/types'
import { ct, defineCommands } from '@/features/console/lib/i18n'
import { CommandError } from '@/features/console/state/types'
import { note, when } from './shared'

const RESOURCES = ['cpu', 'memory', 'network', 'volume'] as const satisfies readonly (keyof ResourceBreakdown)[]

const resourceCells = (b: ResourceBreakdown): Cell[] => RESOURCES.map((r) => formatCurrency(b[r]))
const resourceColumns = () => RESOURCES.map((r) => ct(`m.cost.resource.${r}`))
const reportError = (report: CostReport) => (report.error ? errorMessage(new ApiError(200, report.error)) : '')

/** Projeto do relatório pelo nome ou ID (local ou Railway). */
function findCost(report: CostReport, text: string): ProjectCost {
  const lower = text.toLowerCase()
  const found = report.projects.filter((p) =>
    [p.name, p.project_id, p.railway_project_id].some((v) => v.toLowerCase() === lower || (lower.length >= 4 && v.toLowerCase().startsWith(lower))),
  )
  if (found.length === 1) return found[0]
  if (found.length > 1) throw new CommandError(ct('m.cost.ambiguous', { text, list: found.map((p) => p.name).join(', ') }))
  throw new CommandError(ct('m.cost.notFound', { text, list: report.projects.map((p) => p.name).join(', ') || '—' }))
}

function header(ctx: Ctx, report: CostReport) {
  const period = report.period
    ? ct('m.cost.period', { start: formatDate(report.period.start), end: formatDate(report.period.end) })
    : ct('m.cost.periodUnknown')
  note(ctx, `${period} · ${ct('m.cost.readAt', { when: when(report.read_at) })}`)
  if (report.stale) note(ctx, ct('m.cost.stale', { error: reportError(report) }), 'warn')
  if (report.incomplete) note(ctx, ct('m.cost.incomplete'), 'warn')
}

function printReport(ctx: Ctx, report: CostReport) {
  if (ctx.json) {
    ctx.print({ kind: 'json', value: report })
    return
  }
  header(ctx, report)
  if (report.projects.length === 0) {
    note(ctx, ct('m.cost.none'))
    return
  }
  ctx.print({
    kind: 'table',
    title: ct('m.cost.totals'),
    columns: [ct('m.cost.cols.current'), ct('m.cost.cols.estimated'), ...resourceColumns()],
    rows: [[formatCurrency(report.totals.current), formatCurrency(report.totals.estimated), ...resourceCells(report.totals.by_resource)]],
  })
  ctx.print({
    kind: 'table',
    columns: [ct('m.cost.cols.project'), ct('m.cost.cols.current'), ct('m.cost.cols.estimated'), ...resourceColumns()],
    rows: report.projects.map((p) =>
      p.status === 'unavailable'
        ? [p.name, { text: ct('m.cost.unavailable', { error: p.error ? errorMessage(new ApiError(200, p.error)) : '' }), tone: 'error' }, '', '', '', '', '']
        : [p.name, formatCurrency(p.current), formatCurrency(p.estimated), ...resourceCells(p.by_resource)],
    ),
  })
  note(ctx, ct('m.cost.note'))
}

function printProject(ctx: Ctx, report: CostReport, project: ProjectCost) {
  if (ctx.json) {
    ctx.print({ kind: 'json', value: project })
    return
  }
  header(ctx, report)
  if (project.status === 'unavailable') {
    throw new CommandError(ct('m.cost.unavailable', { error: project.error ? errorMessage(new ApiError(200, project.error)) : '' }))
  }
  note(ctx, ct('m.cost.projectLine', { name: project.name, current: formatCurrency(project.current), estimated: formatCurrency(project.estimated) }), 'info')
  if (project.services.length === 0) {
    note(ctx, ct('m.cost.noServices'))
    return
  }
  ctx.print({
    kind: 'table',
    columns: [ct('m.cost.cols.service'), ct('m.cost.cols.current'), ...resourceColumns()],
    rows: project.services.map((s) => [
      s.name ?? (s.railway_service_id ? ct('m.cost.unmanaged', { id: s.railway_service_id.slice(0, 8) }) : ct('m.cost.unassigned')),
      formatCurrency(s.current),
      ...resourceCells(s.by_resource),
    ]),
  })
}

async function cost(ctx: Ctx, inv: Invocation) {
  const report = flag(inv, 'refresh') ? await ctx.api.refreshCosts() : await ctx.api.costs()
  if (flag(inv, 'refresh')) {
    ctx.invalidate()
    if (!report.stale) note(ctx, ct('m.cost.refreshed'), 'success')
  }
  if (inv.args[0]) printProject(ctx, report, findCost(report, inv.args[0]))
  else printReport(ctx, report)
}

export const costCommands: CommandDef[] = defineCommands([
  {
    name: 'cost',
    aliases: ['costs', 'custos', 'custo'],
    group: 'Custos',
    usage: '[projeto] [--refresh]',
    args: [{ name: 'projeto', complete: 'project' }],
    options: [{ name: 'refresh' }],
    examples: ['cost', 'cost loja', 'cost --refresh', 'cost --json'],
    run: cost,
  },
])
