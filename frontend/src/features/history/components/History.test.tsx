import { act, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'

import { PROJECT } from '@/test/fixtures'
import { chooseOption, mockFetch, renderWithProviders } from '@/test/utils'
import { writeEnvironment } from '@/shared/lib/environment'
import { History, filtersFrom } from './History'

const EMPTY = { items: [], total: 0, page: 1, per_page: 50 }

describe('histórico', () => {
  it('lê os filtros da querystring e os envia à API', async () => {
    const calls = mockFetch({ 'GET /api/history': EMPTY, 'GET /api/projects': { projects: [PROJECT] } })
    renderWithProviders(<History />, { route: '/history?kind=stop&result=failed&from=2026-11-01&page=2' })
    await screen.findByText('Nenhuma operação encontrada com esses filtros.')
    const url = calls.find((c) => c.url.startsWith('/api/history'))!.url
    const params = new URLSearchParams(url.split('?')[1])
    expect(Object.fromEntries(params)).toEqual({ kind: 'stop', result: 'failed', from: '2026-11-01', page: '2' })
    expect(screen.getByRole('button', { name: /Tipo/ })).toHaveTextContent('Desligar')
  })

  it('aplicar filtros grava na querystring e volta à primeira página', async () => {
    mockFetch({ 'GET /api/history': EMPTY, 'GET /api/projects': { projects: [PROJECT] } })
    renderWithProviders(<History />, { route: '/history?page=3' })
    await screen.findByText('Nenhuma operação encontrada com esses filtros.')
    await chooseOption(/Projeto/, 'loja')
    await chooseOption(/Resultado/, 'Falhou')
    await userEvent.click(screen.getByRole('button', { name: 'Filtrar' }))
    await waitFor(() =>
      expect(screen.getByTestId('location')).toHaveTextContent(`/history?project=${PROJECT.railway_project_id}&result=failed`),
    )
    // O ambiente não é mais um campo da tela: vem do cabeçalho.
    expect(screen.queryByLabelText('Ambiente')).not.toBeInTheDocument()
  })

  it('consulta só o ambiente selecionado no cabeçalho e não mostra dados do anterior ao trocar', async () => {
    window.localStorage.setItem('rm:environment', 'staging')
    const row = (env: string) => ({
      item: {
        id: `it-${env}`,
        operation_id: 'op-1',
        service_instance_id: 'i-1',
        label: { project_id: 'p-1', project_name: 'loja', railway_project_id: 'rp', service_name: `api-${env}`, railway_service_id: 'rs', environment_name: env, railway_environment_id: 're' },
        previous_state: 'running',
        desired_state: 'stopped',
        final_state: 'stopped',
        deployment_id: null,
        result: 'succeeded',
        error_message: null,
        started_at: null,
        finished_at: null,
        duration_ms: 1000,
      },
      kind: 'stop',
      scope: 'instance',
      requested_by: 'chefe',
      trigger: 'manual',
      schedule_name: null,
      scheduled_action_label: null,
      operation_status: 'succeeded',
      created_at: '2026-11-17T21:00:05Z',
    })
    const calls = mockFetch({
      'GET /api/projects': { projects: [PROJECT] },
      'GET /api/history': (call: { url: string }) => {
        const env = new URLSearchParams(call.url.split('?')[1]).get('environment') ?? ''
        return { json: { items: [row(env)], total: 1, page: 1, per_page: 50 } }
      },
    })
    renderWithProviders(<History />, { route: '/history?page=2' })
    expect(await screen.findByText('api-staging')).toBeInTheDocument()
    expect(new URLSearchParams(calls.find((c) => c.url.startsWith('/api/history'))!.url.split('?')[1]).get('environment')).toBe('staging')

    act(() => writeEnvironment('production'))
    // Enquanto a nova consulta não volta, nada do ambiente anterior fica na tabela.
    expect(screen.queryByText('api-staging')).not.toBeInTheDocument()
    expect(await screen.findByText('api-production')).toBeInTheDocument()
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(/^\/history$/))
  })

  it('origem "ação agendada" no filtro e na linha', async () => {
    const entry = {
      item: {
        id: 'it-1',
        operation_id: 'op-1',
        service_instance_id: 'i-1',
        label: {
          project_id: 'p-1',
          project_name: 'loja',
          railway_project_id: 'rp',
          service_name: 'api',
          railway_service_id: 'rs',
          environment_name: 'production',
          railway_environment_id: 're',
        },
        previous_state: 'running',
        desired_state: 'stopped',
        final_state: 'stopped',
        deployment_id: null,
        result: 'succeeded',
        error_message: null,
        started_at: null,
        finished_at: null,
        duration_ms: 1000,
      },
      kind: 'stop',
      scope: 'batch',
      requested_by: 'agendador',
      trigger: 'scheduled_action',
      schedule_name: null,
      scheduled_action_label: 'todos os projetos',
      operation_status: 'succeeded',
      created_at: '2026-11-17T21:00:05Z',
    }
    const calls = mockFetch({
      'GET /api/history': { items: [entry], total: 1, page: 1, per_page: 50 },
      'GET /api/projects': { projects: [PROJECT] },
    })
    renderWithProviders(<History />, { route: '/history?trigger=scheduled_action' })
    expect(await screen.findByTestId('history-row')).toHaveTextContent('ação agendada: todos os projetos')
    expect(screen.getByRole('button', { name: /Origem/ })).toHaveTextContent('Ação agendada')
    expect(calls.find((c) => c.url.startsWith('/api/history'))!.url).toContain('trigger=scheduled_action')

    // O detalhe abre sob demanda.
    expect(screen.queryByText('Pedido por')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /Ver detalhes de api/ }))
    expect(screen.getByText('Pedido por')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /Ocultar detalhes de api/ }))
    expect(screen.queryByText('Pedido por')).not.toBeInTheDocument()
  })

  it('filtersFrom ignora vazios e página 1', () => {
    // `environment` de links antigos é ignorado: o ambiente vem do cabeçalho.
    expect(filtersFrom(new URLSearchParams('kind=&page=1&environment=prod&result=failed'))).toEqual({ result: 'failed' })
  })
})
