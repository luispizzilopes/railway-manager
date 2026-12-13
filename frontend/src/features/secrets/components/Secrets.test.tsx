import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { BindingView, RotationDetail, SecretPlan, SecretRotation, SourceDetail, SourceSummary } from '@/shared/api/types'
import { chooseOption, mockFetch, renderWithProviders, rowOf, sessionAs } from '@/test/utils'
import { Layout } from '@/app/layout/Layout'
import { SecretSource } from './SecretSource'
import { ProjectSecrets, Secrets } from './Secrets'

afterEach(() => vi.unstubAllGlobals())

const NOW = new Date().toISOString()

function rotation(over: Partial<SecretRotation> = {}): SecretRotation {
  return {
    id: 'r-1',
    source_id: 's-1',
    source_name: 'Kerdos DB',
    project_name: 'Kerdos',
    environment_name: 'production',
    target: { kind: 'database', railway_service_id: 'svc-db', engine: 'postgres' },
    kind: 'rotate',
    trigger: 'manual',
    requested_by: 'ana',
    status: 'succeeded',
    error_message: null,
    created_at: NOW,
    started_at: NOW,
    finished_at: NOW,
    ...over,
  }
}

function summary(over: Partial<SourceSummary> = {}): SourceSummary {
  return {
    id: 's-1',
    project_id: 'p-1',
    environment_id: 'e-1',
    display_name: 'Kerdos DB',
    target: { kind: 'database', railway_service_id: 'svc-db', engine: 'postgres' },
    schedule: { interval_days: 30, enabled: true, next_rotation_at: NOW },
    created_at: NOW,
    updated_at: NOW,
    project_name: 'Kerdos',
    environment_name: 'production',
    railway_environment_id: 'rw-env',
    binding_count: 1,
    last_rotation: rotation(),
    ...over,
  }
}

const binding: BindingView = {
  id: 'b-1',
  source_id: 's-1',
  service_instance_id: 'i-api',
  variable_name: 'ConnectionStrings__DefaultConnection',
  mode: 'template',
  field: null,
  template: 'Host=db;Password={{password}}',
  project_name: 'Kerdos',
  service_name: 'Kerdos API',
  environment_name: 'production',
  observed_state: 'running',
}

const detail = (over: Partial<SourceDetail> = {}): SourceDetail => ({ ...summary(), bindings: [binding], ...over })

const plan: SecretPlan = {
  id: 'plan-1',
  source_id: 's-1',
  kind: 'rotate',
  source: null,
  bindings: [
    {
      binding_id: 'b-1',
      service_instance_id: 'i-api',
      project_name: 'Kerdos',
      service_name: 'Kerdos API',
      environment_name: 'production',
      variable_name: 'ConnectionStrings__DefaultConnection',
      mode: 'template',
      current_state: 'running',
      redeploy: 'redeploy',
      warning: null,
    },
    {
      binding_id: 'b-2',
      service_instance_id: 'i-worker',
      project_name: 'Kerdos',
      service_name: 'Kerdos Worker',
      environment_name: 'production',
      variable_name: 'DB_PASSWORD',
      mode: 'value',
      current_state: 'stopped',
      redeploy: 'skip_not_running',
      warning: null,
    },
  ],
  warnings: [],
  created_at: NOW,
  expires_at: NOW,
}

const partial: RotationDetail = {
  rotation: rotation({ status: 'partially_failed' }),
  items: [
    {
      id: 'it-1',
      binding_id: 'b-1',
      service_instance_id: 'i-api',
      project_name: 'Kerdos',
      service_name: 'Kerdos API',
      environment_name: 'production',
      variable_name: 'ConnectionStrings__DefaultConnection',
      mode: 'template',
      write_result: 'succeeded',
      redeploy_result: 'succeeded',
      error_message: null,
    },
    {
      id: 'it-2',
      binding_id: 'b-2',
      service_instance_id: 'i-worker',
      project_name: 'Kerdos',
      service_name: 'Kerdos Worker',
      environment_name: 'production',
      variable_name: 'DB_PASSWORD',
      mode: 'value',
      write_result: 'failed',
      redeploy_result: 'skipped',
      error_message: 'Railway indisponível',
    },
  ],
  done: true,
}

const history = { items: [rotation()], total: 1, page: 1, per_page: 20 }

function sourceRoutes(extra: Record<string, unknown> = {}) {
  return {
    'GET /api/secret-sources/s-1': detail(),
    'GET /api/secret-sources/s-1/rotations': history,
    'GET /api/projects': { projects: [{ id: 'p-1', name: 'Kerdos', display_name: null }] },
    'GET /api/projects/p-1/instances': {
      instances: [{ instance: { id: 'i-api' }, project: { id: 'p-1' }, service: { name: 'Kerdos API' }, environment: { name: 'production' } }],
    },
    ...extra,
  }
}

describe('tela Segredos', () => {
  const projects = { projects: [{ id: 'p-1', name: 'Kerdos', display_name: null }, { id: 'p-2', name: 'blog', display_name: 'Blog' }] }

  it('lista os projetos com o total de fontes e a última rotação', async () => {
    mockFetch({ 'GET /api/projects': projects, 'GET /api/secret-sources': [summary(), summary({ id: 's-2', last_rotation: null })] })
    renderWithProviders(<Secrets />)
    const rows = (await screen.findAllByTestId('secret-project-row')).map(rowOf)
    expect(within(rows[0]).getByRole('link', { name: 'Kerdos' })).toHaveAttribute('href', '/secrets/projects/p-1')
    expect(within(rows[0]).getByText('2')).toBeInTheDocument()
    expect(within(rows[0]).getByText('Concluída')).toBeInTheDocument()
    expect(within(rows[1]).getByRole('link', { name: 'Blog' })).toBeInTheDocument()
    expect(within(rows[1]).getByText('0')).toBeInTheDocument()
    expect(within(rows[1]).getByText('Nunca')).toBeInTheDocument()
  })

  it('dentro do projeto lista só as fontes dele', async () => {
    mockFetch({
      'GET /api/projects/p-1': { project: projects.projects[0] },
      'GET /api/secret-sources': [
        summary(),
        summary({ id: 's-2', display_name: 'Arquivos', target: { kind: 'bucket', railway_bucket_id: 'b' }, schedule: null, last_rotation: null, binding_count: 0 }),
        summary({ id: 's-3', project_id: 'p-2', display_name: 'Outro projeto' }),
      ],
    })
    renderWithProviders(<ProjectSecrets />, { route: '/secrets/projects/p-1', path: '/secrets/projects/:projectId' })
    expect(await screen.findByRole('heading', { name: 'Kerdos' })).toBeInTheDocument()
    const rows = (await screen.findAllByTestId('secret-source-row')).map(rowOf)
    expect(rows).toHaveLength(2)
    expect(within(rows[0]).getByRole('link', { name: 'Kerdos DB' })).toHaveAttribute('href', '/secrets/s-1')
    expect(within(rows[0]).getByText('Banco Postgres')).toBeInTheDocument()
    expect(within(rows[1]).getByText('Bucket')).toBeInTheDocument()
    expect(within(rows[1]).getByText('Só manual')).toBeInTheDocument()
    expect(screen.queryByText('Outro projeto')).not.toBeInTheDocument()
  })

  it('projeto sem fontes mostra o estado vazio e cadastra já no projeto', async () => {
    window.localStorage.setItem('rm:environment', 'production')
    const calls = mockFetch({
      'GET /api/projects/p-1': { project: projects.projects[0] },
      'GET /api/secret-sources': [],
      'GET /api/projects/p-1/secret-candidates': [],
    })
    renderWithProviders(<ProjectSecrets />, { route: '/secrets/projects/p-1', path: '/secrets/projects/:projectId' })
    expect(await screen.findByText('Nenhuma fonte de segredo')).toBeInTheDocument()
    await userEvent.click(screen.getAllByRole('button', { name: 'Nova fonte' })[0])
    await waitFor(() => expect(calls.some((c) => c.url === '/api/projects/p-1/secret-candidates')).toBe(true))
  })

  it('operator não vê a tela nem consulta a API', async () => {
    const calls = mockFetch({ 'GET /api/session': sessionAs('operator', 'otto') })
    renderWithProviders(<Secrets />)
    expect(await screen.findByText('Somente administradores gerenciam a rotação de segredos.')).toBeInTheDocument()
    expect(calls.some((c) => c.url.startsWith('/api/secret'))).toBe(false)
  })

  it('o menu mostra Segredos só para admin e master', async () => {
    mockFetch({ 'GET /api/session': sessionAs('operator', 'otto') })
    const { unmount } = renderWithProviders(<Layout onLogout={() => undefined} />, { route: '/projects' })
    await waitFor(() => expect(screen.getByRole('link', { name: 'Agendas' })).toBeInTheDocument())
    expect(screen.queryByRole('link', { name: 'Segredos' })).not.toBeInTheDocument()
    unmount()
    mockFetch({ 'GET /api/session': sessionAs('admin', 'ana') })
    renderWithProviders(<Layout onLogout={() => undefined} />, { route: '/projects' })
    expect(await screen.findByRole('link', { name: 'Segredos' })).toBeInTheDocument()
  })
})

describe('rotacionar todos', () => {
  it('planeja cada fonte, confirma o conjunto e acompanha cada rotação', async () => {
    const calls = mockFetch({
      'GET /api/projects/p-1': { project: { id: 'p-1', name: 'Kerdos', display_name: null } },
      'GET /api/secret-sources': [summary(), summary({ id: 's-2', display_name: 'Kerdos Redis' })],
      'POST /api/secret-sources/s-1/plan': plan,
      'POST /api/secret-sources/s-2/plan': () => ({ status: 503, json: { code: 'railway_unavailable', message: 'Railway indisponível' } }),
      'POST /api/secret-rotations': () => ({ status: 202, json: { rotation_id: 'r-9' } }),
      'GET /api/secret-rotations/r-9': { rotation: rotation({ id: 'r-9' }), items: [], done: true },
    })
    renderWithProviders(<ProjectSecrets />, { route: '/secrets/projects/p-1', path: '/secrets/projects/:projectId' })
    await userEvent.click(await screen.findByRole('button', { name: 'Rotacionar todos' }))

    const dialog = await screen.findByRole('dialog', { name: 'Rotacionar todas as fontes do projeto' })
    const rows = within(dialog).getAllByTestId('batch-plan-row').map(rowOf)
    expect(within(rows[0]).getByText('Kerdos DB')).toBeInTheDocument()
    expect(within(rows[0]).getAllByText('2')).toHaveLength(1)
    expect(within(rows[1]).getByText(/Plano não gerado/)).toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Rotacionar 1 fonte' }))

    const progress = await screen.findByTestId('batch-progress')
    const done = within(progress).getAllByTestId('batch-progress-row').map(rowOf)
    expect(done).toHaveLength(1)
    expect(within(done[0]).getByRole('link', { name: 'Kerdos DB' })).toHaveAttribute('href', '/secrets/s-1')
    expect(await within(done[0]).findByText('Concluída')).toBeInTheDocument()
    expect(calls.filter((c) => c.method === 'POST' && c.url === '/api/secret-rotations').map((c) => c.body)).toEqual([{ plan_id: 'plan-1' }])
  })

  it('sem fontes o botão não aparece', async () => {
    mockFetch({ 'GET /api/projects/p-1': { project: { id: 'p-1', name: 'Kerdos', display_name: null } }, 'GET /api/secret-sources': [] })
    renderWithProviders(<ProjectSecrets />, { route: '/secrets/projects/p-1', path: '/secrets/projects/:projectId' })
    expect(await screen.findByText('Nenhuma fonte de segredo')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Rotacionar todos' })).not.toBeInTheDocument()
  })
})

describe('fonte personalizada', () => {
  const candidates = [
    {
      railway_environment_id: 'rw-env',
      name: 'production',
      databases: [{ railway_service_id: 'svc-api', name: 'Kerdos API', image: null, suggested_engine: null }],
      buckets: [],
    },
  ]

  it('com "todos os ambientes" não cadastra fonte: pede um ambiente no cabeçalho', async () => {
    window.localStorage.setItem('rm:environment', '*')
    mockFetch({
      'GET /api/projects/p-1': { project: { id: 'p-1', name: 'Kerdos', display_name: null } },
      'GET /api/secret-sources': [],
    })
    renderWithProviders(<ProjectSecrets />, { route: '/secrets/projects/p-1', path: '/secrets/projects/:projectId' })
    expect(await screen.findByText('Nenhuma fonte de segredo')).toBeInTheDocument()
    for (const button of screen.getAllByRole('button', { name: 'Nova fonte' })) expect(button).toHaveAttribute('aria-disabled', 'true')
  })

  it('cadastra uma variável de serviço com o gerador escolhido (ambiente do cabeçalho)', async () => {
    window.localStorage.setItem('rm:environment', 'production')
    const calls = mockFetch({
      'GET /api/projects/p-1': { project: { id: 'p-1', name: 'Kerdos', display_name: null } },
      'GET /api/secret-sources': [],
      'GET /api/projects/p-1/secret-candidates': candidates,
      'POST /api/secret-sources': () => ({ status: 201, json: { ...summary(), id: 's-9' } }),
    })
    renderWithProviders(<ProjectSecrets />, { route: '/secrets/projects/p-1', path: '/secrets/projects/:projectId' })
    await userEvent.click((await screen.findAllByRole('button', { name: 'Nova fonte' }))[0])
    const form = await screen.findByRole('form', { name: 'Cadastrar fonte de segredo' })
    await within(form).findByText('Ambiente')
    // O ambiente não é escolhido no formulário: vem do cabeçalho.
    expect(within(form).getByText('production')).toBeInTheDocument()
    expect(within(form).queryByRole('button', { name: /Ambiente/ })).not.toBeInTheDocument()
    await userEvent.click(within(form).getByRole('radio', { name: 'Personalizada' }))
    await chooseOption(/^Serviço/, 'Kerdos API')
    await userEvent.type(within(form).getByLabelText(/Variável com o segredo/), 'JWT_SECRET')
    const length = within(form).getByLabelText(/^Tamanho/)
    await userEvent.clear(length)
    await userEvent.type(length, '8')
    expect(within(form).getByRole('button', { name: 'Cadastrar' })).toBeDisabled()
    await userEvent.clear(length)
    await userEvent.type(length, '64')
    await chooseOption(/Caracteres/, /hex/i)
    await userEvent.click(within(form).getByRole('button', { name: 'Cadastrar' }))
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.url === '/api/secret-sources')).toBe(true))
    expect(calls.find((c) => c.method === 'POST' && c.url === '/api/secret-sources')?.body).toEqual({
      project_id: 'p-1',
      railway_environment_id: 'rw-env',
      display_name: null,
      kind: 'custom',
      railway_service_id: 'svc-api',
      variable_name: 'JWT_SECRET',
      secret_length: 64,
      secret_charset: 'hex',
    })
  })

  it('o plano mostra o serviço de origem que recebe o novo valor', async () => {
    const target = { kind: 'custom' as const, railway_service_id: 'svc-api', service_name: 'Kerdos API', variable_name: 'JWT_SECRET', generator: { length: 48, charset: 'alphanumeric' as const } }
    mockFetch(
      sourceRoutes({
        'GET /api/secret-sources/s-1': detail({ target, display_name: 'Kerdos API · JWT_SECRET' }),
        'POST /api/secret-sources/s-1/plan': {
          ...plan,
          source: { service_name: 'Kerdos API', variable_name: 'JWT_SECRET', current_state: 'running', redeploy: 'redeploy' },
        },
      }),
    )
    renderWithProviders(<SecretSource />, { route: '/secrets/s-1', path: '/secrets/:id' })
    expect(await screen.findByText(/Personalizada · JWT_SECRET/)).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Geração do valor' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Rotacionar' }))
    const origin = rowOf(await screen.findByTestId('plan-source'))
    expect(within(origin).getByText('JWT_SECRET')).toBeInTheDocument()
    expect(within(origin).getByText('Redeploy')).toBeInTheDocument()
  })
})

describe('detalhe da fonte', () => {
  it('mostra vínculos com o template mascarado, agenda e histórico', async () => {
    mockFetch(sourceRoutes())
    renderWithProviders(<SecretSource />, { route: '/secrets/s-1', path: '/secrets/:id' })
    expect(await screen.findByRole('link', { name: 'Kerdos' })).toHaveAttribute('href', '/secrets/projects/p-1')
    expect(screen.queryByRole('link', { name: 'Segredos' })).not.toBeInTheDocument()
    const row = rowOf(await screen.findByTestId('binding-row'))
    expect(within(row).getByText('ConnectionStrings__DefaultConnection')).toBeInTheDocument()
    expect(within(row).getByText('Host=db;Password=••••••••')).toBeInTheDocument()
    expect(screen.getByRole('switch', { name: 'Rotacionar automaticamente' })).toBeChecked()
    expect(await screen.findByTestId('rotation-history-row')).toBeInTheDocument()
  })

  it('vínculo por template valida placeholders e mostra prévia mascarada', async () => {
    const calls = mockFetch(sourceRoutes({ 'POST /api/secret-sources/s-1/bindings': () => ({ status: 201, json: binding }) }))
    renderWithProviders(<SecretSource />, { route: '/secrets/s-1', path: '/secrets/:id' })
    await userEvent.click(await screen.findByRole('button', { name: 'Adicionar vínculo' }))
    const form = screen.getByRole('form', { name: 'Vínculo com variável' })
    await within(form).findByText('Serviço consumidor')
    await chooseOption(/Serviço consumidor/, /Kerdos API/)
    await userEvent.type(within(form).getByLabelText(/Variável de ambiente/), 'ConnectionStrings__DefaultConnection')
    const template = within(form).getByRole('textbox', { name: /^Template/ })
    await userEvent.type(template, 'Password=fixa')
    expect(within(form).getByText('O template precisa de ao menos um placeholder do segredo.')).toBeInTheDocument()
    expect(within(form).getByRole('button', { name: 'Salvar vínculo' })).toBeDisabled()

    await userEvent.click(within(form).getByRole('button', { name: '{{password}}' }))
    expect(within(form).getByTestId('template-preview')).toHaveTextContent('Password=fixa••••••••')
    await userEvent.click(within(form).getByRole('button', { name: 'Salvar vínculo' }))
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.url === '/api/secret-sources/s-1/bindings')).toBe(true))
    const sent = calls.find((c) => c.url === '/api/secret-sources/s-1/bindings')?.body
    expect(sent).toEqual({
      service_instance_id: 'i-api',
      variable_name: 'ConnectionStrings__DefaultConnection',
      mode: 'template',
      field: null,
      template: 'Password=fixa{{password}}',
    })
  })

  it('rotacionar mostra o plano, confirma e acompanha o resultado parcial com opção de reaplicar', async () => {
    const calls = mockFetch(
      sourceRoutes({
        'POST /api/secret-sources/s-1/plan': (c: { body: { kind: string } }) => ({ json: { ...plan, kind: c.body.kind } }),
        'POST /api/secret-rotations': () => ({ status: 202, json: { rotation_id: 'r-9' } }),
        'GET /api/secret-rotations/r-9': partial,
      }),
    )
    renderWithProviders(<SecretSource />, { route: '/secrets/s-1', path: '/secrets/:id' })
    await userEvent.click(await screen.findByRole('button', { name: 'Rotacionar' }))
    const dialog = await screen.findByRole('dialog', { name: 'Rotacionar segredo' })
    const planned = within(dialog).getAllByTestId('plan-binding').map(rowOf)
    expect(within(planned[1]).getByText('Sem redeploy (parado)')).toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Rotacionar agora' }))

    const progress = await screen.findByTestId('rotation-progress')
    expect(within(progress).getByText('Falha parcial')).toBeInTheDocument()
    const items = within(progress).getAllByTestId('rotation-item').map(rowOf)
    expect(within(items[1]).getByText('Falhou')).toBeInTheDocument()
    expect(within(items[1]).getByText('Railway indisponível')).toBeInTheDocument()
    expect(calls.find((c) => c.url === '/api/secret-rotations')?.body).toEqual({ plan_id: 'plan-1' })

    await userEvent.click(within(progress).getByRole('button', { name: 'Reaplicar' }))
    expect(await screen.findByRole('dialog', { name: 'Reaplicar segredo atual' })).toBeInTheDocument()
    expect(calls.filter((c) => c.url === '/api/secret-sources/s-1/plan').map((c) => c.body)).toEqual([{ kind: 'rotate' }, { kind: 'reapply' }])
  })
})
