import { afterEach, describe, expect, it, vi } from 'vitest'

import type { CostReport, SecretPlan, SecretRotation, SourceDetail, SourceSummary } from '@/shared/api/types'
import { consoleHarness } from '@/features/console/lib/testing'

afterEach(() => vi.unstubAllGlobals())

const NOW = '2026-11-17T17:00:00Z'

const breakdown = (cpu: number) => ({ cpu, memory: 1, network: 0, volume: 0 })

function report(over: Partial<CostReport> = {}): CostReport {
  return {
    read_at: NOW,
    stale: false,
    incomplete: false,
    error: null,
    period: { start: '2026-11-01T00:00:00Z', end: '2026-12-01T00:00:00Z' },
    currency: 'USD',
    totals: { current: 12.5, estimated: 30, by_resource: breakdown(11.5) },
    projects: [
      {
        project_id: 'p-loja',
        railway_project_id: '00000000-0000-4000-8000-000000000001',
        name: 'loja',
        status: 'ok',
        error: null,
        current: 12.5,
        estimated: 30,
        by_resource: breakdown(11.5),
        services: [
          { railway_service_id: 'rs-api', service_id: 's-api', name: 'api', managed: true, current: 10, by_resource: breakdown(9) },
          { railway_service_id: 'rs-x', service_id: null, name: null, managed: false, current: 2.5, by_resource: breakdown(1.5) },
        ],
      },
    ],
    ...over,
  }
}

function rotation(over: Partial<SecretRotation> = {}): SecretRotation {
  return {
    id: 'r-1000-0000',
    source_id: 'src-1000-0000',
    source_name: 'Postgres',
    project_name: 'loja',
    environment_name: 'production',
    target: { kind: 'database', railway_service_id: 'rs-db', engine: 'postgres' },
    kind: 'rotate',
    trigger: 'manual',
    requested_by: 'admin',
    status: 'succeeded',
    error_message: null,
    created_at: NOW,
    started_at: NOW,
    finished_at: NOW,
    ...over,
  }
}

function source(over: Partial<SourceSummary> = {}): SourceSummary {
  return {
    id: 'src-1000-0000',
    project_id: 'p-loja',
    environment_id: 'p-loja-production',
    display_name: 'Postgres',
    target: { kind: 'database', railway_service_id: 'rs-db', engine: 'postgres' },
    schedule: null,
    created_at: NOW,
    updated_at: NOW,
    project_name: 'loja',
    environment_name: 'production',
    railway_environment_id: 're-prod',
    binding_count: 1,
    last_rotation: rotation(),
    ...over,
  }
}

function detail(over: Partial<SourceDetail> = {}): SourceDetail {
  return {
    ...source(),
    bindings: [
      {
        id: 'b-1',
        source_id: 'src-1000-0000',
        service_instance_id: 'loja/api@production',
        variable_name: 'DATABASE_URL',
        mode: 'value',
        field: 'password',
        template: null,
        project_name: 'loja',
        service_name: 'api',
        environment_name: 'production',
        observed_state: 'running',
      },
    ],
    ...over,
  }
}

function plan(sourceId = 'src-1000-0000', id = 'plan-1'): SecretPlan {
  return {
    id,
    source_id: sourceId,
    kind: 'rotate',
    source: null,
    bindings: [
      {
        binding_id: 'b-1',
        service_instance_id: 'loja/api@production',
        project_name: 'loja',
        service_name: 'api',
        environment_name: 'production',
        variable_name: 'DATABASE_URL',
        mode: 'value',
        current_state: 'running',
        redeploy: 'redeploy',
        warning: null,
      },
    ],
    warnings: [],
    created_at: NOW,
    expires_at: NOW,
  }
}

const candidates = [
  {
    railway_environment_id: 're-prod',
    name: 'production',
    databases: [
      { railway_service_id: 'rs-db', name: 'Postgres', image: 'postgres:16', suggested_engine: 'postgres' },
      { railway_service_id: 'rs-api', name: 'api', image: null, suggested_engine: null },
    ],
    buckets: [{ id: 'bk-1', name: 'arquivos' }],
  },
]

describe('cost', () => {
  it('mostra período, totais e projetos; com projeto, os serviços', async () => {
    const h = consoleHarness({ 'GET /api/costs': report() })
    await h.run('cost')
    expect(h.text()).toContain('Ciclo de')
    expect(h.text()).toMatch(/loja \| US\$\s12,50 \| US\$\s30,00/)
    await h.run('cost loja')
    expect(h.text()).toMatch(/api \| US\$\s10,00/)
    expect(h.text()).toContain('Não gerenciado · rs-x')
  })

  it('--refresh relê no Railway e --json devolve o relatório', async () => {
    const h = consoleHarness({ 'POST /api/costs/refresh': report({ stale: true, error: { code: 'railway_unavailable', message: 'Railway indisponível' } }) })
    await h.run('cost --refresh --json')
    expect(h.calls.some((c) => c.method === 'POST' && c.url === '/api/costs/refresh')).toBe(true)
    expect(h.blocks.at(-1)).toMatchObject({ kind: 'json' })
  })

  it('projeto fora do relatório é erro com a lista', async () => {
    const h = consoleHarness({ 'GET /api/costs': report() })
    expect(await h.run('cost blog')).toBe(false)
    expect(h.text()).toContain('projetos: loja')
  })
})

describe('secret: consulta e cadastro', () => {
  it('list sem argumento mostra projetos; com projeto, as fontes', async () => {
    const h = consoleHarness({ 'GET /api/secret-sources': [source()] })
    await h.run('secret list')
    expect(h.text()).toMatch(/loja \| 1 \| concluída/)
    expect(h.text()).toMatch(/blog \| 0 \| nunca/)
    await h.run('secret list loja')
    expect(h.text()).toMatch(/Postgres \| production \| banco postgres \| 1 \| concluída \| só manual/)
  })

  it('show mostra os vínculos; fonte por projeto/nome', async () => {
    const h = consoleHarness({ 'GET /api/secret-sources': [source()], 'GET /api/secret-sources/src-1000-0000': detail() })
    await h.run('secret show loja/Postgres')
    expect(h.text()).toContain('loja/api@production | DATABASE_URL | value | password')
  })

  it('add de banco usa o motor sugerido; personalizada envia o gerador', async () => {
    const h = consoleHarness({
      'GET /api/projects/p-loja/secret-candidates': candidates,
      'POST /api/secret-sources': () => ({ status: 201, json: source() }),
    })
    expect(await h.run('secret add loja@production --database Postgres')).not.toBe(false)
    expect(await h.run('secret add loja@production --custom api --var JWT_SECRET --length 64 --charset hex --name JWT')).not.toBe(false)
    expect(h.bodies('POST /api/secret-sources')).toEqual([
      { project_id: 'p-loja', railway_environment_id: 're-prod', display_name: null, kind: 'database', railway_service_id: 'rs-db', engine: 'postgres' },
      {
        project_id: 'p-loja',
        railway_environment_id: 're-prod',
        display_name: 'JWT',
        kind: 'custom',
        railway_service_id: 'rs-api',
        variable_name: 'JWT_SECRET',
        secret_length: 64,
        secret_charset: 'hex',
      },
    ])
    expect(await h.run('secret add loja@production --database api')).toBe(false)
    expect(h.text()).toContain('informe --engine')
    expect(await h.run('secret add loja@production --database Postgres --bucket arquivos')).toBe(false)
    expect(await h.run('secret add loja@production --custom api --var X --length 8')).toBe(false)
  })

  it('edit altera o gerador; rm pede confirmação', async () => {
    const h = consoleHarness(
      {
        'GET /api/secret-sources': [source()],
        'PATCH /api/secret-sources/src-1000-0000': source(),
        'DELETE /api/secret-sources/src-1000-0000': () => ({ status: 204 }),
      },
      { answers: ['n', 's'] },
    )
    await h.run('secret edit Postgres --length 96 --charset hex')
    expect(h.bodies('PATCH /api/secret-sources/src-1000-0000')).toEqual([{ secret_length: 96, secret_charset: 'hex' }])
    await h.run('secret rm Postgres')
    expect(h.calls.some((c) => c.method === 'DELETE')).toBe(false)
    await h.run('secret rm Postgres')
    expect(h.calls.filter((c) => c.method === 'DELETE')).toHaveLength(1)
  })
})

describe('secret: vínculos e agenda', () => {
  it('bind cria por template e atualiza quando a variável já está vinculada', async () => {
    const h = consoleHarness({
      'GET /api/secret-sources': [source()],
      'GET /api/secret-sources/src-1000-0000': detail(),
      'POST /api/secret-sources/src-1000-0000/bindings': () => ({ status: 201, json: detail().bindings[0] }),
      'PUT /api/secret-bindings/b-1': detail().bindings[0],
    })
    await h.run('secret bind Postgres loja/worker@production ConnectionStrings__DefaultConnection --template "Host=db;Password={{password}}"')
    expect(h.bodies('POST /api/secret-sources/src-1000-0000/bindings')).toEqual([
      {
        service_instance_id: 'loja/worker@production',
        variable_name: 'ConnectionStrings__DefaultConnection',
        mode: 'template',
        field: null,
        template: 'Host=db;Password={{password}}',
      },
    ])
    await h.run('secret bind Postgres loja/api@production DATABASE_URL --replace')
    expect(h.bodies('PUT /api/secret-bindings/b-1')).toEqual([
      { service_instance_id: 'loja/api@production', variable_name: 'DATABASE_URL', mode: 'replace', field: 'password', template: null },
    ])
    expect(await h.run('secret bind Postgres loja/*@production X')).toBe(false)
  })

  it('unbind remove após confirmar', async () => {
    const h = consoleHarness(
      {
        'GET /api/secret-sources': [source()],
        'GET /api/secret-sources/src-1000-0000': detail(),
        'DELETE /api/secret-bindings/b-1': () => ({ status: 204 }),
      },
      { answers: ['s'] },
    )
    await h.run('secret unbind Postgres loja/api@production DATABASE_URL')
    expect(h.calls.filter((c) => c.method === 'DELETE' && c.url === '/api/secret-bindings/b-1')).toHaveLength(1)
  })

  it('schedule ativa, pausa e mostra', async () => {
    const scheduled = source({ schedule: { interval_days: 30, enabled: true, next_rotation_at: NOW } })
    const h = consoleHarness({
      'GET /api/secret-sources': [scheduled],
      'PATCH /api/secret-sources/src-1000-0000': scheduled,
    })
    await h.run('secret schedule Postgres --every 30d')
    await h.run('secret schedule Postgres --pause')
    await h.run('secret schedule Postgres --off')
    expect(h.bodies('PATCH /api/secret-sources/src-1000-0000')).toEqual([
      { schedule: { interval_days: 30, enabled: true } },
      { schedule: { interval_days: 30, enabled: false } },
      { schedule: null },
    ])
    await h.run('secret schedule Postgres')
    expect(h.text()).toContain('a cada 30 dias')
    expect(await h.run('secret schedule Postgres --every 400')).toBe(false)
  })
})

describe('secret: rotação', () => {
  it('rotate mostra o plano, confirma e acompanha até o fim', async () => {
    const h = consoleHarness(
      {
        'GET /api/secret-sources': [source()],
        'POST /api/secret-sources/src-1000-0000/plan': plan(),
        'POST /api/secret-rotations': () => ({ status: 202, json: { rotation_id: 'r-9' } }),
        'GET /api/secret-rotations/r-9': {
          rotation: rotation({ id: 'r-9' }),
          items: [
            {
              id: 'it-1',
              binding_id: 'b-1',
              service_instance_id: 'i',
              project_name: 'loja',
              service_name: 'api',
              environment_name: 'production',
              variable_name: 'DATABASE_URL',
              mode: 'value',
              write_result: 'succeeded',
              redeploy_result: 'succeeded',
              error_message: null,
            },
          ],
          done: true,
        },
      },
      { answers: ['s'] },
    )
    expect(await h.run('secret rotate Postgres')).toBe(true)
    expect(h.prompts[0]).toContain('Rotacionar Postgres?')
    expect(h.text()).toContain('Plano de rotação: Postgres')
    expect(h.text()).toContain('loja/api@production | DATABASE_URL | concluída | concluída')
    expect(h.bodies('POST /api/secret-rotations')).toEqual([{ plan_id: 'plan-1' }])
  })

  it('--dry-run só planeja; recusar a confirmação não executa', async () => {
    const h = consoleHarness(
      { 'GET /api/secret-sources': [source()], 'POST /api/secret-sources/src-1000-0000/plan': plan() },
      { answers: ['n'] },
    )
    await h.run('secret rotate Postgres --dry-run')
    expect(h.text()).toContain('simulação')
    await h.run('secret rotate Postgres')
    expect(h.calls.some((c) => c.url === '/api/secret-rotations')).toBe(false)
  })

  it('--project rotaciona todas as fontes; plano que falha fica de fora', async () => {
    const h = consoleHarness({
      'GET /api/secret-sources': [source(), source({ id: 'src-2000-0000', display_name: 'Redis' }), source({ id: 'src-3', project_id: 'p-blog' })],
      'POST /api/secret-sources/src-1000-0000/plan': plan(),
      'POST /api/secret-sources/src-2000-0000/plan': () => ({ status: 503, json: { code: 'railway_unavailable', message: 'Railway indisponível' } }),
      'POST /api/secret-rotations': () => ({ status: 202, json: { rotation_id: 'r-9' } }),
    })
    await h.run('secret rotate --project loja -y --no-wait')
    expect(h.text()).toContain('Redis: plano não gerado')
    expect(h.bodies('POST /api/secret-rotations')).toEqual([{ plan_id: 'plan-1' }])
    expect(h.text()).toContain('rotação r-9 iniciada')
  })

  it('reapply pede o plano de reaplicação', async () => {
    const h = consoleHarness({
      'GET /api/secret-sources': [source()],
      'POST /api/secret-sources/src-1000-0000/plan': { ...plan(), kind: 'reapply' },
    })
    await h.run('secret reapply Postgres --dry-run')
    expect(h.bodies('POST /api/secret-sources/src-1000-0000/plan')).toEqual([{ kind: 'reapply' }])
    expect(h.text()).toContain('Plano de reaplicação: Postgres')
  })

  it('history lista as rotações e open leva às telas', async () => {
    const h = consoleHarness({
      'GET /api/secret-sources': [source()],
      'GET /api/secret-sources/src-1000-0000/rotations': { items: [rotation({ trigger: 'schedule', status: 'partially_failed' })], total: 1, page: 1, per_page: 20 },
    })
    await h.run('secret history Postgres; open segredos; open custos')
    expect(h.text()).toMatch(/rotação \| agenda \| falha parcial/)
    expect(h.navigated).toEqual(['/secrets', '/costs'])
  })
})
