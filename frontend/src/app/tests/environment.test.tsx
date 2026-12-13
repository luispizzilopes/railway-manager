// Ambiente global: escolhido no cabeçalho, filtra as telas e é usado pelas ações e cadastros.

import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'

import { Layout } from '@/app/layout/Layout'
import { Dashboard } from '@/features/dashboard/components/Dashboard'
import { ProjectDetail } from '@/features/projects/components/ProjectDetail'
import { ScheduleEditor } from '@/features/schedules/components/Schedules'
import type { Dashboard as DashboardData, Environment, InstanceView } from '@/shared/api/types'
import { PLAN, PROJECT, card, dashboard } from '@/test/fixtures'
import { mockFetch, renderWithProviders } from '@/test/utils'

const PROD: Environment = { id: 'e-1', project_id: 'p-1', railway_environment_id: 'rw-e-1', name: 'production', is_ephemeral: false }
const STAGING: Environment = { id: 'e-2', project_id: 'p-1', railway_environment_id: 'rw-e-2', name: 'staging', is_ephemeral: false }

/** Projeto com `api` em production e `api-stg` em staging. */
function twoEnvironments(): DashboardData {
  const data = dashboard([card({ id: 'i-1', service_name: 'api' })])
  data.projects[0].environments.push({ environment: STAGING, instances: [card({ id: 'i-2', service_name: 'api-stg', state: 'failed' })] })
  return data
}

const services = () => screen.getAllByTestId('instance-row').map((r) => r.textContent)

/** Abre o seletor de ambiente do cabeçalho (em jsdom a barra recolhe: usa o último gatilho). */
async function chooseEnvironment(name: string) {
  const triggers = await screen.findAllByRole('button', { name: /Ambiente selecionado/, hidden: true })
  await userEvent.click(triggers[triggers.length - 1])
  await userEvent.click(await screen.findByText(name))
}

describe('ambiente global', () => {
  it('o cabeçalho troca o ambiente, a Visão geral acompanha e a escolha persiste', async () => {
    mockFetch({ 'GET /api/dashboard': twoEnvironments() })
    renderWithProviders(
      <>
        <Layout onLogout={() => undefined} />
        <Dashboard />
      </>,
    )
    // Sem escolha guardada, começa em production: nada de staging aparece (nem em "atenção").
    await waitFor(() => expect(services()).toEqual(['api']))
    expect(screen.queryByText(/api-stg/)).not.toBeInTheDocument()

    await chooseEnvironment('staging')
    await waitFor(() => expect(services()).toEqual(['api-stg']))
    expect(screen.queryByText(/^api$/)).not.toBeInTheDocument()
    expect(window.localStorage.getItem('rm:environment')).toBe('staging')
    expect(screen.getByTestId('stat-monitored')).toHaveTextContent('1')
    expect(screen.getByTestId('stat-failed')).toHaveTextContent('1')

    await chooseEnvironment('Todos os ambientes')
    await waitFor(() => expect(services()).toEqual(['api', 'api-stg']))
  })

  it('ações do projeto na Visão geral valem só para o ambiente selecionado', async () => {
    window.localStorage.setItem('rm:environment', 'staging')
    const calls = mockFetch({ 'GET /api/dashboard': twoEnvironments(), 'POST /api/operations/plan': PLAN })
    renderWithProviders(<Dashboard />)
    await waitFor(() => expect(services()).toEqual(['api-stg']))
    await userEvent.click(screen.getByRole('button', { name: 'Desligar todos' }))
    await waitFor(() => expect(calls.some((c) => c.url === '/api/operations/plan')).toBe(true))
    expect(calls.find((c) => c.url === '/api/operations/plan')!.body).toEqual({
      kind: 'stop',
      target: { type: 'project', project_id: 'p-1', environment_id: 'e-2' },
    })
  })

  it('lote de projetos leva o nome do ambiente selecionado', async () => {
    window.localStorage.setItem('rm:environment', 'staging')
    const calls = mockFetch({ 'GET /api/dashboard': twoEnvironments(), 'POST /api/operations/plan': PLAN })
    renderWithProviders(<Dashboard />)
    await waitFor(() => expect(services()).toEqual(['api-stg']))
    await userEvent.click(screen.getByRole('checkbox', { name: /Selecionar/ }))
    await userEvent.click(screen.getByRole('button', { name: /Desligar selecionados/ }))
    await waitFor(() => expect(calls.some((c) => c.url === '/api/operations/plan')).toBe(true))
    expect(calls.find((c) => c.url === '/api/operations/plan')!.body).toEqual({
      kind: 'stop',
      target: { type: 'batch', project_ids: ['p-1'], environment_name: 'staging' },
    })
  })

  it('detalhe do projeto: lista e liga/desliga só o ambiente selecionado, sem seletor próprio', async () => {
    window.localStorage.setItem('rm:environment', 'staging')
    const view = (id: string, name: string, environment: Environment): InstanceView => ({
      instance: {
        id,
        service_id: `s-${id}`,
        environment_id: environment.id,
        observed_state: 'running',
        not_found: false,
        latest_deployment_id: null,
        latest_deployment_status: 'SUCCESS',
        custom_domains: [],
        last_observed_at: new Date().toISOString(),
        last_sync_error: null,
      },
      project: PROJECT,
      service: { id: `s-${id}`, project_id: 'p-1', railway_service_id: '00000000-0000-4000-8000-000000000020', name },
      environment,
    })
    const calls = mockFetch({
      'GET /api/projects/p-1': { project: PROJECT },
      'GET /api/projects/p-1/instances': { instances: [view('i-1', 'api', PROD), view('i-2', 'api-stg', STAGING)] },
      'GET /api/projects/p-1/environments': { environments: [PROD, STAGING] },
      'GET /api/dashboard': twoEnvironments(),
      'POST /api/operations/plan': PLAN,
    })
    renderWithProviders(<ProjectDetail />, { route: '/projects/p-1', path: '/projects/:id' })
    const table = await screen.findByRole('table', { name: 'Serviços' })
    await within(table).findByText('api-stg')
    expect(within(table).queryByText('api')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Filtrar por ambiente' })).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Desligar ambiente' }))
    await waitFor(() => expect(calls.some((c) => c.url === '/api/operations/plan')).toBe(true))
    expect(calls.find((c) => c.url === '/api/operations/plan')!.body).toEqual({
      kind: 'stop',
      target: { type: 'project', project_id: 'p-1', environment_id: 'e-2' },
    })
  })

  it('importar do Railway oferece ambientes que ainda não estão no cabeçalho (ex.: staging recém-criado)', async () => {
    window.localStorage.setItem('rm:environment', 'production')
    mockFetch({
      'GET /api/projects/p-1': { project: PROJECT },
      'GET /api/projects/p-1/instances': { instances: [] },
      'GET /api/projects/p-1/environments': { environments: [PROD] },
      'GET /api/dashboard': dashboard([card({ id: 'i-1', service_name: 'api' })]),
      'GET /api/projects/p-1/railway-instances': {
        environments: [
          { environment: { id: 'rw-e-1', name: 'production', is_ephemeral: false }, instances: [] },
          { environment: { id: 'rw-e-2', name: 'staging', is_ephemeral: false }, instances: [{ service_id: 'rs-1', service_name: 'api-stg', state: 'running', managed: false }] },
        ],
      },
    })
    renderWithProviders(<ProjectDetail />, { route: '/projects/p-1', path: '/projects/:id' })
    await userEvent.click(await screen.findByRole('button', { name: 'Importar do Railway' }))
    expect(await screen.findByRole('heading', { name: 'staging' })).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: 'api-stg' })).toBeEnabled()
  })

  it('nova agenda usa o ambiente do cabeçalho, sem escolha no formulário', async () => {
    window.localStorage.setItem('rm:environment', 'staging')
    const calls = mockFetch({
      'GET /api/dashboard': twoEnvironments(),
      'GET /api/projects/p-1/environments': { environments: [PROD, STAGING] },
      'GET /api/projects/p-1/instances': { instances: [] },
      'POST /api/schedules': () => ({ status: 201, json: { schedule: {}, next_runs: [], warnings: [] } }),
    })
    renderWithProviders(
      <ScheduleEditor view={null} projects={[PROJECT]} defaultTimezone="UTC" onSaved={() => {}} onClose={() => {}} />,
    )
    await waitFor(() => expect(screen.getByTestId('schedule-environment')).toHaveTextContent('staging'))
    await userEvent.type(screen.getByLabelText('Nome'), 'noite')
    await userEvent.click(screen.getByRole('button', { name: 'Criar agenda' }))
    await waitFor(() => expect(calls.some((c) => c.method === 'POST')).toBe(true))
    expect(calls.find((c) => c.method === 'POST')!.body).toMatchObject({ target: { type: 'project', environment_id: 'e-2' } })
  })

  it('nova agenda não é enviada quando o projeto não tem o ambiente selecionado', async () => {
    window.localStorage.setItem('rm:environment', 'staging')
    const calls = mockFetch({
      'GET /api/dashboard': twoEnvironments(),
      'GET /api/projects/p-1/environments': { environments: [PROD] },
      'GET /api/projects/p-1/instances': { instances: [] },
    })
    renderWithProviders(
      <ScheduleEditor view={null} projects={[PROJECT]} defaultTimezone="UTC" onSaved={() => {}} onClose={() => {}} />,
    )
    await userEvent.type(screen.getByLabelText('Nome'), 'noite')
    await waitFor(() => expect(calls.some((c) => c.url === '/api/projects/p-1/environments')).toBe(true))
    await userEvent.click(screen.getByRole('button', { name: 'Criar agenda' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('O projeto escolhido não tem o ambiente staging.')
    expect(calls.filter((c) => c.method !== 'GET')).toHaveLength(0)
  })
})
