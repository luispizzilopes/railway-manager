import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'

import { PROJECT } from '@/test/fixtures'
import { mockFetch, renderWithProviders, sessionAs } from '@/test/utils'
import { Projects } from './Projects'

const second = { ...PROJECT, id: 'p-2', name: 'Blog', display_name: 'Blog', railway_project_id: 'rp-2' }
const ROUTES = {
  'GET /api/session': sessionAs('admin', 'ada'),
  'GET /api/projects': { projects: [PROJECT, second] },
  'GET /api/dashboard': { projects: [], indicators: {}, integration_ready: true, alerts: [] },
}

describe('lista de projetos', () => {
  it('filtra pelo nome e mostra o contador filtrado', async () => {
    mockFetch(ROUTES)
    renderWithProviders(<Projects />)
    await screen.findByRole('link', { name: 'Blog' })
    await userEvent.type(screen.getByRole('searchbox', { name: 'Buscar projeto' }), 'blog')
    await waitFor(() => expect(screen.queryByRole('link', { name: PROJECT.display_name ?? PROJECT.name })).not.toBeInTheDocument())
    expect(screen.getAllByText('1 projeto').length).toBeGreaterThan(0)
  })

  it('o menu Ações só habilita com uma linha selecionada', async () => {
    mockFetch(ROUTES)
    renderWithProviders(<Projects />)
    await screen.findByRole('link', { name: 'Blog' })
    expect(screen.getByRole('button', { name: 'Ações' })).toBeDisabled()
    await userEvent.click(screen.getByRole('radio', { name: 'Selecionar Blog' }))
    expect(screen.getByRole('button', { name: 'Ações' })).toBeEnabled()
    await userEvent.click(screen.getByRole('button', { name: 'Ações' }))
    await userEvent.click(await screen.findByText('Abrir projeto'))
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/projects/p-2'))
  })

  it('lista vazia explica e oferece importar', async () => {
    mockFetch({ ...ROUTES, 'GET /api/projects': { projects: [] } })
    renderWithProviders(<Projects />)
    expect(await screen.findByText('Nenhum projeto ainda')).toBeInTheDocument()
    const empty = screen.getByText('Importe a partir da conta ou cadastre pelo Railway Project ID.').closest('div')!
    expect(within(empty.parentElement!).getByRole('button', { name: 'Importar da conta' })).toBeInTheDocument()
  })
})
