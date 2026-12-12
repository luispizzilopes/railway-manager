import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { costReport, projectCost } from '@/test/fixtures'
import { mockFetch, renderWithProviders, sessionAs } from '@/test/utils'
import { Costs } from './Costs'

/** `Intl` separa o símbolo do valor com espaço não separável. */
const brl = (text: string) => text.replace(/\s/g, ' ')

afterEach(() => vi.unstubAllGlobals())

describe('tela Custos', () => {
  it('mostra totais, período, divisão por recurso e projetos', async () => {
    mockFetch({
      'GET /api/costs': costReport([projectCost(), projectCost({ project_id: 'p-2', name: 'blog', current: 1, estimated: 2 })]),
    })
    renderWithProviders(<Costs />)
    const summary = await screen.findByTestId('costs-summary')
    expect(brl(within(summary).getByTestId('cost-current').textContent ?? '')).toContain('US$ 13,50')
    expect(brl(within(summary).getByTestId('cost-estimated').textContent ?? '')).toContain('US$ 32,00')
    expect(within(summary).getAllByText('Memória').length).toBeGreaterThan(0)
    expect(screen.getByText(/Ciclo de .*2026 a .*2026/)).toBeInTheDocument()
    const rows = screen.getAllByTestId('cost-row')
    expect(rows.map((r) => within(r).getByRole('link').textContent)).toEqual(['loja', 'blog'])
    expect(screen.getByText(/podem? diferir da fatura/)).toBeInTheDocument()
  })

  it('expandir um projeto lista os serviços, inclusive os não gerenciados', async () => {
    mockFetch({ 'GET /api/costs': costReport() })
    renderWithProviders(<Costs />)
    const toggle = await screen.findByRole('button', { name: 'Mostrar serviços de loja' })
    expect(screen.queryByTestId('cost-service-row')).not.toBeInTheDocument()
    await userEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    const services = screen.getAllByTestId('cost-service-row')
    expect(services).toHaveLength(2)
    expect(within(services[0]).getByText('api')).toBeInTheDocument()
    expect(within(services[1]).getByText(/Não gerenciado · 00000000/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Ocultar serviços de loja' }))
    expect(screen.queryByTestId('cost-service-row')).not.toBeInTheDocument()
  })

  it('viewer só consulta: sem botão de atualizar', async () => {
    const calls = mockFetch({ 'GET /api/session': sessionAs('viewer', 'vera'), 'GET /api/costs': costReport() })
    renderWithProviders(<Costs />)
    expect(await screen.findByTestId('costs-summary')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Atualizar' })).not.toBeInTheDocument()
    expect(calls.some((c) => c.url === '/api/costs/refresh')).toBe(false)
  })

  it('operator força a releitura e a tela mostra o resultado novo', async () => {
    const calls = mockFetch({
      'GET /api/session': sessionAs('operator', 'otto'),
      'GET /api/costs': costReport(),
      'POST /api/costs/refresh': costReport([projectCost({ current: 99, estimated: 120, services: [] })]),
    })
    renderWithProviders(<Costs />)
    await userEvent.click(await screen.findByRole('button', { name: 'Atualizar' }))
    await waitFor(() => expect(brl(screen.getByTestId('cost-current').textContent ?? '')).toContain('US$ 99,00'))
    expect(calls.filter((c) => c.url === '/api/costs/refresh')).toHaveLength(1)
  })

  it('leitura anterior desatualizada e projeto indisponível', async () => {
    mockFetch({
      'GET /api/costs': costReport(
        [projectCost(), projectCost({ project_id: 'p-2', name: 'blog', status: 'unavailable', error: { code: 'railway_unavailable', message: 'x' } })],
        { stale: true, error: { code: 'railway_unavailable', message: 'Railway indisponível: x' } },
      ),
    })
    renderWithProviders(<Costs />)
    expect(await screen.findByText(/Não foi possível atualizar os custos/)).toBeInTheDocument()
    expect(screen.getByText(/totais consideram só os demais/)).toBeInTheDocument()
    const blog = screen.getAllByTestId('cost-row')[1]
    expect(within(blog).getByText('Indisponível')).toBeInTheDocument()
    expect(within(blog).queryByRole('button')).not.toBeInTheDocument()
  })

  it('sem projetos orienta a cadastrar', async () => {
    mockFetch({ 'GET /api/costs': costReport([], { period: null }) })
    renderWithProviders(<Costs />)
    expect(await screen.findByText('Nenhum projeto gerenciado')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Ir para projetos' })).toHaveAttribute('href', '/projects')
    expect(screen.getByText('Ciclo de cobrança atual')).toBeInTheDocument()
  })

  it('sem credencial orienta a cadastrar o token e não mostra valores', async () => {
    mockFetch({
      'GET /api/costs': () => ({ status: 409, json: { code: 'integration_not_configured', message: 'integração não configurada' } }),
    })
    renderWithProviders(<Costs />)
    expect(await screen.findByRole('link', { name: 'Configurar token' })).toHaveAttribute('href', '/settings')
    expect(screen.queryByTestId('costs-summary')).not.toBeInTheDocument()
  })
})
