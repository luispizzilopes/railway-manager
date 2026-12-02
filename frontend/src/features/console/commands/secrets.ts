// Rotação de segredos: fontes (banco, bucket, personalizada), vínculos, rotação e
// reaplicação com plano e confirmação, agenda periódica e histórico. Nenhum comando
// recebe ou mostra valor de segredo: templates levam só o placeholder.

import type {
  BindingMode,
  DatabaseEngine,
  RotationKind,
  SecretCharset,
  SecretField,
  SecretPlan,
  SecretRotation,
  SourceDetail,
  SourceSummary,
  SourceTarget,
} from '@/shared/api/types'
import { errorMessage } from '@/shared/i18n/errors'
import { flag, int, str } from '@/features/console/engine/parse'
import { findProject, instanceName, resolveSelectors } from '@/features/console/state/selectors'
import type { Cell, CommandDef, Ctx, Invocation, OptionSource, Tone } from '@/features/console/state/types'
import { ct, defineCommands } from '@/features/console/lib/i18n'
import { Aborted, CommandError } from '@/features/console/state/types'
import { YES, confirmOrCancel, note, pick, short, show, when } from './shared'

const ENGINES: DatabaseEngine[] = ['postgres', 'mysql', 'redis', 'mongo']
const CHARSETS: SecretCharset[] = ['alphanumeric', 'hex']
const FIELDS: Record<SourceTarget['kind'], SecretField[]> = {
  database: ['password'],
  bucket: ['access_key_id', 'secret_access_key'],
  custom: ['secret'],
}

const STATUS_TONE: Record<string, Tone> = {
  succeeded: 'success',
  partially_failed: 'warn',
  failed: 'error',
  interrupted: 'error',
  skipped: 'muted',
  pending: 'info',
  running: 'info',
}

const status = (value: SecretRotation['status']): Cell => ({ text: ct(`m.secret.status.${value}`), tone: STATUS_TONE[value] ?? 'muted' })

function targetText(target: SourceTarget): string {
  if (target.kind === 'database') return ct('m.secret.kind.database', { engine: target.engine })
  if (target.kind === 'bucket') return ct('m.secret.kind.bucket')
  return ct('m.secret.kind.custom', { service: target.service_name, variable: target.variable_name })
}

function scheduleText(source: SourceSummary): string {
  const s = source.schedule
  if (!s) return ct('m.secret.schedule.manual')
  if (!s.enabled) return ct('m.secret.schedule.paused', { days: s.interval_days })
  return ct('m.secret.schedule.every', { days: s.interval_days, when: when(s.next_rotation_at) })
}

/** Fonte pelo nome, ID (prefixo de 4+) ou `projeto/fonte`. */
async function findSource(ctx: Ctx, text: string): Promise<SourceSummary> {
  let sources = await ctx.api.secretSources()
  let name = text
  const slash = text.indexOf('/')
  if (slash > 0) {
    const project = text.slice(0, slash).toLowerCase()
    sources = sources.filter((s) => s.project_name.toLowerCase() === project || s.project_id.toLowerCase().startsWith(project))
    name = text.slice(slash + 1)
  }
  return pick(sources, name, 'secretSource', (s) => s.id, (s) => s.display_name)
}

/** Instância consumidora: `projeto/serviço@ambiente`, exatamente uma. */
async function findConsumer(ctx: Ctx, text: string) {
  const found = resolveSelectors(await ctx.dashboard(), [text])
  if (found.length !== 1) {
    throw new CommandError(ct('m.secret.oneConsumer', { text, list: found.map(instanceName).join(', ') }))
  }
  return found[0]
}

function oneOf<T extends string>(name: string, value: string | undefined, allowed: readonly T[]): T | undefined {
  if (value === undefined) return undefined
  const lower = value.toLowerCase() as T
  if (!allowed.includes(lower)) throw new CommandError(ct('m.secret.invalidValue', { name, value, list: allowed.join(', ') }))
  return lower
}

function length(inv: Invocation): number | undefined {
  const raw = str(inv, 'length')
  if (raw === undefined) return undefined
  const n = Number(raw)
  if (!Number.isInteger(n) || n < 16 || n > 256) throw new CommandError(ct('m.secret.lengthInvalid', { raw }))
  return n
}

// ---------- consulta ----------

async function secretList(ctx: Ctx, inv: Invocation) {
  const sources = await ctx.api.secretSources()
  if (!inv.args[0]) {
    const dashboard = await ctx.dashboard()
    const rows = dashboard.projects.map(({ project }) => {
      const own = sources.filter((s) => s.project_id === project.id)
      const last = own
        .map((s) => s.last_rotation)
        .filter((r): r is SecretRotation => r !== null)
        .sort((a, b) => b.created_at.localeCompare(a.created_at))[0]
      return { project, own, last }
    })
    show(ctx, rows.map((r) => ({ project_id: r.project.id, project: r.project.display_name ?? r.project.name, sources: r.own.length, last_rotation: r.last ?? null })), {
      kind: 'table',
      columns: [ct('m.secret.cols.project'), ct('m.secret.cols.sources'), ct('m.secret.cols.last')],
      rows: rows.map((r) => [r.project.display_name ?? r.project.name, r.own.length, r.last ? status(r.last.status) : ct('m.secret.never')]),
    })
    if (rows.length === 0) note(ctx, ct('m.secret.noProjects'))
    return
  }
  const project = findProject(await ctx.dashboard(), inv.args[0]).project
  const own = sources.filter((s) => s.project_id === project.id)
  show(ctx, own, {
    kind: 'table',
    title: project.display_name ?? project.name,
    columns: [
      ct('m.secret.cols.id'),
      ct('m.secret.cols.source'),
      ct('m.secret.cols.env'),
      ct('m.secret.cols.kind'),
      ct('m.secret.cols.bindings'),
      ct('m.secret.cols.last'),
      ct('m.secret.cols.schedule'),
    ],
    rows: own.map((s) => [
      { id: s.id },
      s.display_name,
      s.environment_name,
      targetText(s.target),
      s.binding_count,
      s.last_rotation ? status(s.last_rotation.status) : ct('m.secret.never'),
      scheduleText(s),
    ]),
  })
  if (own.length === 0) note(ctx, ct('m.secret.noSources', { project: project.display_name ?? project.name }))
}

function printDetail(ctx: Ctx, d: SourceDetail) {
  ctx.print({
    kind: 'table',
    title: `${d.display_name} (${short(d.id)})`,
    columns: [ct('m.secret.cols.field'), ct('m.secret.cols.value')],
    rows: [
      [ct('m.secret.detail.where'), `${d.project_name} · ${d.environment_name}`],
      [ct('m.secret.detail.kind'), targetText(d.target)],
      ...(d.target.kind === 'custom'
        ? [[ct('m.secret.detail.generator'), ct('m.secret.generator', { length: d.target.generator.length, charset: d.target.generator.charset })] as Cell[]]
        : []),
      [ct('m.secret.detail.schedule'), scheduleText(d)],
      [ct('m.secret.detail.last'), d.last_rotation ? `${ct(`m.secret.status.${d.last_rotation.status}`)} · ${when(d.last_rotation.created_at)}` : ct('m.secret.never')],
    ],
  })
  if (d.bindings.length === 0) {
    note(ctx, ct('m.secret.noBindings'))
    return
  }
  ctx.print({
    kind: 'table',
    title: ct('m.secret.bindingsTitle'),
    columns: [ct('m.secret.cols.consumer'), ct('m.secret.cols.variable'), ct('m.secret.cols.mode'), ct('m.secret.cols.rule'), ct('m.secret.cols.state')],
    rows: d.bindings.map((b) => [
      `${b.project_name}/${b.service_name}@${b.environment_name}`,
      b.variable_name,
      b.mode,
      b.template ?? b.field ?? '',
      { state: b.observed_state },
    ]),
  })
}

async function secretShow(ctx: Ctx, inv: Invocation) {
  const detail = await ctx.api.secretSource((await findSource(ctx, inv.args[0])).id)
  if (ctx.json) ctx.print({ kind: 'json', value: detail })
  else printDetail(ctx, detail)
}

async function secretHistory(ctx: Ctx, inv: Invocation) {
  const source = await findSource(ctx, inv.args[0])
  const page = await ctx.api.secretRotations(source.id, int(inv, 'page', 1))
  show(ctx, page, {
    kind: 'table',
    title: ct('m.secret.historyTitle', { name: source.display_name, page: page.page, total: page.total }),
    columns: [ct('m.secret.cols.id'), ct('m.secret.cols.when'), ct('m.secret.cols.kind'), ct('m.secret.cols.origin'), ct('m.secret.cols.status'), ct('m.secret.cols.error')],
    rows: page.items.map((r) => [
      { id: r.id },
      when(r.created_at),
      ct(`m.secret.rotationKind.${r.kind}`),
      r.trigger === 'schedule' ? ct('m.secret.scheduler') : r.requested_by,
      status(r.status),
      r.error_message ?? '',
    ]),
  })
  if (page.items.length === 0) note(ctx, ct('m.secret.noHistory'))
}

// ---------- cadastro ----------

async function secretAdd(ctx: Ctx, inv: Invocation) {
  const [projectText, envText] = inv.args[0].split('@')
  if (!envText) throw new CommandError(ct('m.secret.needEnv', { text: inv.args[0] }))
  const project = findProject(await ctx.dashboard(), projectText).project
  const environments = await ctx.api.secretCandidates(project.id)
  const env = environments.find((e) => e.name.toLowerCase() === envText.toLowerCase() || e.railway_environment_id === envText)
  if (!env) throw new CommandError(ct('m.secret.envNotFound', { env: envText, list: environments.map((e) => e.name).join(', ') }))

  const database = str(inv, 'database')
  const bucket = str(inv, 'bucket')
  const custom = str(inv, 'custom')
  if ([database, bucket, custom].filter(Boolean).length !== 1) throw new CommandError(ct('m.secret.oneKind'))
  const service = (text: string) => {
    const lower = text.toLowerCase()
    const found = env.databases.find((d) => d.name.toLowerCase() === lower || d.railway_service_id === lower)
    if (!found) throw new CommandError(ct('m.secret.serviceNotFound', { text, env: env.name, list: env.databases.map((d) => d.name).join(', ') }))
    return found
  }

  let input: Parameters<typeof ctx.api.createSecretSource>[0]
  const base = { project_id: project.id, railway_environment_id: env.railway_environment_id, display_name: str(inv, 'name') ?? null }
  if (database) {
    const db = service(database)
    const engine = oneOf('engine', str(inv, 'engine'), ENGINES) ?? db.suggested_engine
    if (!engine) throw new CommandError(ct('m.secret.needEngine', { service: db.name, list: ENGINES.join(', ') }))
    input = { ...base, kind: 'database', railway_service_id: db.railway_service_id, engine }
  } else if (bucket) {
    const lower = bucket.toLowerCase()
    const found = env.buckets.find((b) => b.name.toLowerCase() === lower || b.id === lower)
    if (!found) throw new CommandError(ct('m.secret.bucketNotFound', { text: bucket, list: env.buckets.map((b) => b.name).join(', ') || '—' }))
    input = { ...base, kind: 'bucket', railway_bucket_id: found.id }
  } else {
    const variable = str(inv, 'var')
    if (!variable) throw new CommandError(ct('m.secret.needVar'))
    input = {
      ...base,
      kind: 'custom',
      railway_service_id: service(custom as string).railway_service_id,
      variable_name: variable,
      secret_length: length(inv),
      secret_charset: oneOf('charset', str(inv, 'charset'), CHARSETS),
    }
  }
  const created = await ctx.api.createSecretSource(input)
  ctx.invalidate()
  show(ctx, created, { kind: 'text', tone: 'success', text: ct('m.secret.added', { name: created.display_name, id: short(created.id) }) })
}

async function secretEdit(ctx: Ctx, inv: Invocation) {
  const source = await findSource(ctx, inv.args[0])
  const changes = {
    display_name: str(inv, 'name'),
    engine: oneOf('engine', str(inv, 'engine'), ENGINES),
    secret_length: length(inv),
    secret_charset: oneOf('charset', str(inv, 'charset'), CHARSETS),
  }
  if (Object.values(changes).every((v) => v === undefined)) throw new CommandError(ct('m.secret.nothingToEdit'))
  const updated = await ctx.api.updateSecretSource(source.id, changes)
  ctx.invalidate()
  show(ctx, updated, { kind: 'text', tone: 'success', text: ct('m.secret.updated', { name: updated.display_name }) })
}

async function secretRm(ctx: Ctx, inv: Invocation) {
  const source = await findSource(ctx, inv.args[0])
  if (!(await confirmOrCancel(ctx, inv, ct('m.secret.rmConfirm', { name: source.display_name, count: source.binding_count })))) return false
  await ctx.api.removeSecretSource(source.id)
  ctx.invalidate()
  note(ctx, ct('m.secret.removed', { name: source.display_name }), 'success')
}

async function secretBind(ctx: Ctx, inv: Invocation) {
  const [sourceText, consumerText, variable] = inv.args
  const source = await ctx.api.secretSource((await findSource(ctx, sourceText)).id)
  const consumer = await findConsumer(ctx, consumerText)
  const template = str(inv, 'template')
  const replace = flag(inv, 'replace')
  if (template !== undefined && replace) throw new CommandError(ct('m.secret.templateOrReplace'))
  const mode: BindingMode = template !== undefined ? 'template' : replace ? 'replace' : 'value'
  const allowed = FIELDS[source.target.kind]
  const field = mode === 'template' ? null : (oneOf('field', str(inv, 'field'), allowed) ?? allowed[0])
  if (mode !== 'template' && allowed.length > 1 && !str(inv, 'field')) {
    throw new CommandError(ct('m.secret.needField', { list: allowed.join(', ') }))
  }
  const input = { service_instance_id: consumer.id, variable_name: variable, mode, field, template: template ?? null }
  const existing = source.bindings.find((b) => b.service_instance_id === consumer.id && b.variable_name === variable)
  const saved = existing ? await ctx.api.updateSecretBinding(existing.id, input) : await ctx.api.addSecretBinding(source.id, input)
  ctx.invalidate()
  show(ctx, saved, {
    kind: 'text',
    tone: 'success',
    text: ct(existing ? 'm.secret.bindingUpdated' : 'm.secret.bindingAdded', { variable, consumer: instanceName(consumer), name: source.display_name }),
  })
}

async function secretUnbind(ctx: Ctx, inv: Invocation) {
  const [sourceText, consumerText, variable] = inv.args
  const source = await ctx.api.secretSource((await findSource(ctx, sourceText)).id)
  const consumer = await findConsumer(ctx, consumerText)
  const binding = source.bindings.find((b) => b.service_instance_id === consumer.id && b.variable_name === variable)
  if (!binding) throw new CommandError(ct('m.secret.bindingNotFound', { variable, consumer: instanceName(consumer), name: source.display_name }))
  if (!(await confirmOrCancel(ctx, inv, ct('m.secret.unbindConfirm', { variable, consumer: instanceName(consumer) })))) return false
  await ctx.api.removeSecretBinding(binding.id)
  ctx.invalidate()
  note(ctx, ct('m.secret.unbound', { variable, consumer: instanceName(consumer) }), 'success')
}

async function secretSchedule(ctx: Ctx, inv: Invocation) {
  const source = await findSource(ctx, inv.args[0])
  const every = str(inv, 'every')
  const actions = [every !== undefined, flag(inv, 'pause'), flag(inv, 'resume'), flag(inv, 'off')].filter(Boolean).length
  if (actions === 0) {
    show(ctx, source.schedule, { kind: 'text', text: `${source.display_name}: ${scheduleText(source)}` })
    return
  }
  if (actions > 1) throw new CommandError(ct('m.secret.oneScheduleAction'))
  let schedule: { interval_days: number; enabled: boolean } | null
  if (flag(inv, 'off')) {
    schedule = null
  } else if (every !== undefined) {
    const days = Number(every.replace(/d$/i, ''))
    if (!Number.isInteger(days) || days < 1 || days > 365) throw new CommandError(ct('m.secret.everyInvalid', { raw: every }))
    schedule = { interval_days: days, enabled: true }
  } else {
    if (!source.schedule) throw new CommandError(ct('m.secret.noSchedule', { name: source.display_name }))
    schedule = { interval_days: source.schedule.interval_days, enabled: flag(inv, 'resume') }
  }
  const updated = await ctx.api.updateSecretSource(source.id, { schedule })
  ctx.invalidate()
  show(ctx, updated, {
    kind: 'text',
    tone: 'success',
    text: `${updated.display_name}: ${scheduleText({ ...source, schedule: updated.schedule })}`,
  })
}

// ---------- rotação ----------

function printPlan(ctx: Ctx, source: SourceSummary, plan: SecretPlan) {
  const rows: Cell[][] = []
  if (plan.source) {
    rows.push([`${plan.source.service_name} (${ct('m.secret.origin')})`, plan.source.variable_name, ct(`m.secret.redeploy.${plan.source.redeploy}`), ''])
  }
  for (const b of plan.bindings) {
    rows.push([`${b.project_name}/${b.service_name}@${b.environment_name}`, b.variable_name, ct(`m.secret.redeploy.${b.redeploy}`), b.warning ?? ''])
  }
  ctx.print({
    kind: 'table',
    title: ct(plan.kind === 'rotate' ? 'm.secret.planRotate' : 'm.secret.planReapply', { name: source.display_name }),
    columns: [ct('m.secret.cols.consumer'), ct('m.secret.cols.variable'), ct('m.secret.cols.after'), ct('m.secret.cols.warning')],
    rows,
  })
  for (const w of plan.warnings) note(ctx, `⚠ ${w}`, 'warn')
}

/** Acompanha a rotação até o fim. `Ctrl+C` só para o acompanhamento. */
async function watchRotation(ctx: Ctx, source: SourceSummary, rotationId: string): Promise<SecretRotation | null> {
  const block = (title: string, rows: Cell[][]) => ({
    kind: 'table' as const,
    title,
    columns: [ct('m.secret.cols.consumer'), ct('m.secret.cols.variable'), ct('m.secret.cols.write'), ct('m.secret.cols.redeploy'), ct('m.secret.cols.error')],
    rows,
  })
  const id = ctx.print(block(ct('m.secret.running', { name: source.display_name, id: short(rotationId) }), []))
  try {
    for (;;) {
      const detail = await ctx.api.secretRotation(rotationId)
      const rows = detail.items.map((i): Cell[] => [
        i.binding_id ? `${i.project_name}/${i.service_name}@${i.environment_name}` : `${i.service_name} (${ct('m.secret.origin')})`,
        i.variable_name,
        status(i.write_result),
        status(i.redeploy_result),
        i.error_message ?? '',
      ])
      const title = detail.done
        ? ct('m.secret.finished', { name: source.display_name, status: ct(`m.secret.status.${detail.rotation.status}`) })
        : ct('m.secret.running', { name: source.display_name, id: short(rotationId) })
      ctx.update(id, block(title, rows))
      if (detail.done) {
        if (detail.rotation.error_message) note(ctx, detail.rotation.error_message, 'error')
        ctx.invalidate()
        return detail.rotation
      }
      await ctx.sleep(ctx.pollMs)
    }
  } catch (err) {
    if (!(err instanceof Aborted)) throw err
    note(ctx, ct('m.secret.detached', { id: rotationId }), 'warn')
    return null
  }
}

async function runRotation(ctx: Ctx, inv: Invocation, sources: SourceSummary[], kind: RotationKind) {
  const plans: { source: SourceSummary; plan: SecretPlan }[] = []
  for (const source of sources) {
    try {
      const plan = await ctx.api.planSecretRotation(source.id, kind)
      plans.push({ source, plan })
      if (!ctx.json) printPlan(ctx, source, plan)
    } catch (err) {
      if (sources.length === 1) throw err
      note(ctx, ct('m.secret.planFailed', { name: source.display_name, error: errorMessage(err) }), 'error')
    }
  }
  if (ctx.json && flag(inv, 'dry-run')) ctx.print({ kind: 'json', value: plans.map((p) => p.plan) })
  if (flag(inv, 'dry-run')) {
    note(ctx, ct('m.common.simulation'))
    return
  }
  if (plans.length === 0) throw new CommandError(ct('m.secret.nothingToRotate'))
  const question =
    kind === 'rotate'
      ? ct('m.secret.rotateConfirm', { count: plans.length, names: plans.map((p) => p.source.display_name).join(', ') })
      : ct('m.secret.reapplyConfirm', { name: plans[0].source.display_name })
  if (!(await confirmOrCancel(ctx, inv, question))) return false

  const results: { source: string; rotation_id?: string; status?: string; error?: string }[] = []
  for (const { source, plan } of plans) {
    try {
      const { rotation_id } = await ctx.api.executeSecretRotation(plan.id)
      if (flag(inv, 'no-wait')) {
        note(ctx, ct('m.secret.started', { name: source.display_name, id: rotation_id }), 'info')
        results.push({ source: source.display_name, rotation_id })
        continue
      }
      const rotation = await watchRotation(ctx, source, rotation_id)
      results.push({ source: source.display_name, rotation_id, status: rotation?.status })
    } catch (err) {
      if (err instanceof Aborted) throw err
      note(ctx, ct('m.secret.startFailed', { name: source.display_name, error: errorMessage(err) }), 'error')
      results.push({ source: source.display_name, error: errorMessage(err) })
    }
  }
  if (ctx.json) ctx.print({ kind: 'json', value: results })
  return results.every((r) => !r.error && (r.status === undefined || r.status === 'succeeded'))
}

async function secretRotate(ctx: Ctx, inv: Invocation) {
  const projectText = str(inv, 'project')
  if (projectText && inv.args.length > 0) throw new CommandError(ct('m.secret.sourcesOrProject'))
  let sources: SourceSummary[]
  if (projectText) {
    const project = findProject(await ctx.dashboard(), projectText).project
    sources = (await ctx.api.secretSources()).filter((s) => s.project_id === project.id)
    if (sources.length === 0) throw new CommandError(ct('m.secret.noSources', { project: project.display_name ?? project.name }))
  } else {
    if (inv.args.length === 0) throw new CommandError(ct('m.secret.needSource'))
    sources = []
    for (const text of inv.args) sources.push(await findSource(ctx, text))
  }
  return runRotation(ctx, inv, sources, 'rotate')
}

async function secretReapply(ctx: Ctx, inv: Invocation) {
  return runRotation(ctx, inv, [await findSource(ctx, inv.args[0])], 'reapply')
}

// ---------- definições ----------

const SOURCE_ARG = { name: 'fonte', required: true }
const RUN_OPTIONS: OptionSource[] = [{ name: 'dry-run' }, YES, { name: 'no-wait' }]

export const secretCommands: CommandDef[] = defineCommands([
  {
    name: 'secret',
    aliases: ['secrets', 'segredo', 'segredos'],
    group: 'Segredos',
    subcommands: [
      {
        name: 'list',
        aliases: ['ls'],
        group: 'Segredos',
        usage: '[projeto]',
        args: [{ name: 'projeto', complete: 'project' }],
        examples: ['secret list', 'secret list kerdos'],
        run: secretList,
      },
      {
        name: 'show',
        group: 'Segredos',
        usage: '<fonte>',
        args: [SOURCE_ARG],
        examples: ['secret show "Kerdos DB"', 'secret show kerdos/Postgres'],
        run: secretShow,
      },
      {
        name: 'add',
        aliases: ['criar'],
        group: 'Segredos',
        usage: '<projeto@ambiente> (--database <serviço> | --bucket <bucket> | --custom <serviço> --var <VARIÁVEL>) [opções]',
        args: [{ name: 'projeto@ambiente', required: true, complete: 'project' }],
        options: [
          { name: 'database', value: 'serviço' },
          { name: 'engine', value: 'motor', complete: { values: ENGINES } },
          { name: 'bucket', value: 'bucket' },
          { name: 'custom', value: 'serviço' },
          { name: 'var', value: 'VARIÁVEL' },
          { name: 'length', value: 'n' },
          { name: 'charset', value: 'alfabeto', complete: { values: CHARSETS } },
          { name: 'name', value: 'nome' },
        ],
        examples: [
          'secret add kerdos@production --database "Kerdos DB"',
          'secret add kerdos@production --bucket kerdos-files',
          'secret add kerdos@production --custom "Kerdos API" --var JWT_SECRET --length 64 --charset hex',
        ],
        run: secretAdd,
      },
      {
        name: 'edit',
        aliases: ['editar'],
        group: 'Segredos',
        usage: '<fonte> [--name <nome>] [--engine <motor>] [--length <n>] [--charset <alfabeto>]',
        args: [SOURCE_ARG],
        options: [
          { name: 'name', value: 'nome' },
          { name: 'engine', value: 'motor', complete: { values: ENGINES } },
          { name: 'length', value: 'n' },
          { name: 'charset', value: 'alfabeto', complete: { values: CHARSETS } },
        ],
        examples: ['secret edit "Kerdos API · JWT_SECRET" --length 96', 'secret edit "Kerdos DB" --engine postgres'],
        run: secretEdit,
      },
      {
        name: 'rm',
        aliases: ['excluir', 'remover'],
        group: 'Segredos',
        usage: '<fonte> [-y]',
        args: [SOURCE_ARG],
        options: [YES],
        examples: ['secret rm "Kerdos DB"'],
        run: secretRm,
      },
      {
        name: 'bind',
        aliases: ['vincular'],
        group: 'Segredos',
        usage: '<fonte> <projeto/serviço@ambiente> <VARIÁVEL> [--template "<texto>" | --replace] [--field <campo>]',
        args: [SOURCE_ARG, { name: 'consumidor', required: true, complete: 'selector' }, { name: 'variável', required: true }],
        options: [
          { name: 'template', value: 'texto' },
          { name: 'replace' },
          { name: 'field', value: 'campo', complete: { values: ['password', 'access_key_id', 'secret_access_key', 'secret'] } },
        ],
        examples: [
          'secret bind "Kerdos DB" kerdos/api@production ConnectionStrings__DefaultConnection --template "Host=db;Password={{password}}"',
          'secret bind "Kerdos DB" kerdos/worker@production DB_PASSWORD',
          'secret bind kerdos-files kerdos/api@production S3_SECRET --field secret_access_key',
        ],
        run: secretBind,
      },
      {
        name: 'unbind',
        aliases: ['desvincular'],
        group: 'Segredos',
        usage: '<fonte> <projeto/serviço@ambiente> <VARIÁVEL> [-y]',
        args: [SOURCE_ARG, { name: 'consumidor', required: true, complete: 'selector' }, { name: 'variável', required: true }],
        options: [YES],
        examples: ['secret unbind "Kerdos DB" kerdos/worker@production DB_PASSWORD'],
        run: secretUnbind,
      },
      {
        name: 'rotate',
        aliases: ['rotacionar'],
        group: 'Segredos',
        usage: '(<fonte>... | --project <projeto>) [--dry-run] [-y] [--no-wait]',
        args: [{ name: 'fonte', variadic: true }],
        options: [{ name: 'project', value: 'projeto', complete: 'project' }, ...RUN_OPTIONS],
        examples: ['secret rotate "Kerdos DB"', 'secret rotate --project kerdos', 'secret rotate "Kerdos DB" --dry-run'],
        run: secretRotate,
      },
      {
        name: 'reapply',
        aliases: ['reaplicar'],
        group: 'Segredos',
        usage: '<fonte> [--dry-run] [-y] [--no-wait]',
        args: [SOURCE_ARG],
        options: RUN_OPTIONS,
        examples: ['secret reapply "Kerdos DB"'],
        run: secretReapply,
      },
      {
        name: 'schedule',
        aliases: ['agenda'],
        group: 'Segredos',
        usage: '<fonte> [--every <dias> | --pause | --resume | --off]',
        args: [SOURCE_ARG],
        options: [{ name: 'every', value: 'dias' }, { name: 'pause' }, { name: 'resume' }, { name: 'off' }],
        examples: ['secret schedule "Kerdos DB" --every 30', 'secret schedule "Kerdos DB" --pause', 'secret schedule "Kerdos DB"'],
        run: secretSchedule,
      },
      {
        name: 'history',
        aliases: ['historico'],
        group: 'Segredos',
        usage: '<fonte> [--page <n>]',
        args: [SOURCE_ARG],
        options: [{ name: 'page', value: 'n' }],
        examples: ['secret history "Kerdos DB"'],
        run: secretHistory,
      },
    ],
  },
])
