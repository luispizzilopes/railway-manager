import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { card, dashboard } from '@/test/fixtures'
import { chooseOption, mockFetch, renderWithProviders } from '@/test/utils'
import { Logs } from './Logs'

const LOGS = {
  deployment_id: 'd-1',
  deployment_status: 'SUCCESS',
  is_current: true,
  truncated: false,
  lines: [{ timestamp: '2026-11-18T10:00:01.000Z', severity: 'error', message: 'falhou ao conectar' }],
}

function routes(extra: Record<string, unknown> = {}) {
  return {
    'GET /api/dashboard': dashboard([card({ id: 'i-1', service_name: 'api' }), card({ id: 'i-2', service_name: 'worker' })]),
    'GET /api/instances/i-1/deployments': { deployments: [{ id: 'd-1', status: 'SUCCESS', created_at: null, is_current: true }] },
    'GET /api/instances/i-1/logs': LOGS,
    ...extra,
  }
}

afterEach(() => vi.unstubAllGlobals())

describe('tela Logs', () => {
  it('escolher projeto e serviço (no ambiente do cabeçalho) mostra os logs e grava a instância na URL', async () => {
    mockFetch(routes())
    renderWithProviders(<Logs />, { route: '/logs', path: '/logs' })
    expect(await screen.findByText('Escolha um serviço')).toBeInTheDocument()
    // Não há mais seletor de ambiente na tela.
    expect(screen.queryByRole('button', { name: /Ambiente/ })).not.toBeInTheDocument()
    await chooseOption(/Projeto/, 'loja')
    await chooseOption(/Serviço/, 'api')
    expect(await screen.findByText('falhou ao conectar')).toBeInTheDocument()
    expect(screen.getByTestId('location')).toHaveTextContent('/logs?instance=i-1')
  })

  it('abre por link já com a instância e o filtro aplicados', async () => {
    const calls = mockFetch(routes())
    renderWithProviders(<Logs />, { route: '/logs?instance=i-1&severity=error', path: '/logs' })
    expect(await screen.findByText('falhou ao conectar')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Projeto/ })).toHaveTextContent('loja')
    expect(screen.getByRole('button', { name: /Serviço/ })).toHaveTextContent('api')
    expect(screen.getByLabelText('ERRO')).toBeChecked()
    const logCall = calls.find((c) => c.url.includes('/logs?'))!
    expect(new URL(logCall.url, 'http://x').searchParams.get('severity')).toBe('error')
  })

  it('instância que não é mais gerenciada mostra aviso e permite escolher outra', async () => {
    mockFetch(routes())
    renderWithProviders(<Logs />, { route: '/logs?instance=sumiu', path: '/logs' })
    expect(await screen.findByText('Serviço não encontrado')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Projeto/ })).toBeEnabled()
  })

  it('só oferece serviços do ambiente selecionado e avisa sobre instância de outro ambiente', async () => {
    const data = dashboard([card({ id: 'i-1', service_name: 'api' })])
    data.projects[0].environments.push({
      environment: { id: 'e-2', project_id: 'p-1', railway_environment_id: 'rw-e-2', name: 'staging', is_ephemeral: false },
      instances: [card({ id: 'i-9', service_name: 'api-staging' })],
    })
    mockFetch(routes({ 'GET /api/dashboard': data }))
    renderWithProviders(<Logs />, { route: '/logs?instance=i-9', path: '/logs' })
    // Padrão: production. A instância de staging não tem os logs exibidos.
    expect(await screen.findByText('Fora do ambiente selecionado')).toBeInTheDocument()
    expect(screen.queryByText('falhou ao conectar')).not.toBeInTheDocument()
    // O projeto já segue a instância do link; o serviço só lista o ambiente selecionado.
    expect(screen.getByRole('button', { name: /Projeto/ })).toHaveTextContent('loja')
    await userEvent.click(screen.getByRole('button', { name: /Serviço/ }))
    expect(screen.getByRole('option', { name: 'api' })).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: 'api-staging' })).not.toBeInTheDocument()
    await userEvent.keyboard('{Escape}')

    await userEvent.click(screen.getByRole('button', { name: 'Mudar para staging' }))
    expect(window.localStorage.getItem('rm:environment')).toBe('staging')
    expect(screen.queryByText('Fora do ambiente selecionado')).not.toBeInTheDocument()
  })

  it('sem serviços gerenciados orienta a importar', async () => {
    mockFetch(routes({ 'GET /api/dashboard': dashboard([]) }))
    renderWithProviders(<Logs />, { route: '/logs', path: '/logs' })
    expect(await screen.findByText('Nenhum serviço gerenciado')).toBeInTheDocument()
  })
})
