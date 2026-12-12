import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'

import { mockFetch, renderWithProviders, sessionAs } from '@/test/utils'
import { Layout } from './Layout'

const sideNav = () => screen.getByRole('navigation', { name: 'Navegação lateral' })
const linkNames = (scope: HTMLElement) =>
  within(scope).getAllByRole('link').map((l) => l.textContent)

describe('layout', () => {
  it('a navegação lateral lista as telas agrupadas em seções', async () => {
    mockFetch({ 'GET /api/session': sessionAs('master', 'chefe') })
    renderWithProviders(<Layout onLogout={() => undefined} />, { route: '/projects' })
    await waitFor(() => expect(linkNames(sideNav())).toContain('Usuários'))
    expect(linkNames(sideNav())).toEqual([
      'Visão geral', 'Projetos', 'Agendas', 'Console', 'Logs', 'Histórico', 'Custos', 'Segredos', 'Usuários', 'Configurações',
    ])
    for (const group of ['Operação', 'Acompanhamento', 'Administração']) {
      expect(within(sideNav()).getByText(group)).toBeInTheDocument()
    }
  })

  it('viewer vê Configurações em Administração, sem Segredos e Usuários', async () => {
    mockFetch({ 'GET /api/session': sessionAs('viewer', 'vera') })
    renderWithProviders(<Layout onLogout={() => undefined} />, { route: '/projects' })
    await waitFor(() => expect(within(sideNav()).getByText('Administração')).toBeInTheDocument())
    await waitFor(() => expect(linkNames(sideNav())).not.toContain('Segredos'))
    expect(linkNames(sideNav())).toContain('Configurações')
    expect(linkNames(sideNav())).not.toContain('Usuários')
  })

  it('marca a tela atual na navegação', () => {
    mockFetch({})
    renderWithProviders(<Layout onLogout={() => undefined} />, { route: '/history' })
    expect(within(sideNav()).getByRole('link', { name: 'Histórico' })).toHaveAttribute('aria-current', 'page')
    expect(within(sideNav()).getByRole('link', { name: 'Visão geral' })).not.toHaveAttribute('aria-current')
  })

  it('custos fica no menu e marca a tela atual', () => {
    mockFetch({})
    renderWithProviders(<Layout onLogout={() => undefined} />, { route: '/costs' })
    expect(within(sideNav()).getByRole('link', { name: 'Custos' })).toHaveAttribute('aria-current', 'page')
  })

  it('a trilha mostra o caminho até a tela atual', () => {
    mockFetch({})
    renderWithProviders(<Layout onLogout={() => undefined} />, { route: '/projects' })
    const trail = screen.getByRole('navigation', { name: 'Trilha de navegação' })
    expect(within(trail).getByRole('link', { name: 'Início' })).toBeInTheDocument()
    expect(within(trail).getAllByText('Projetos').length).toBeGreaterThan(0)
  })

  it('o menu do usuário mostra o papel e troca tema e densidade com persistência', async () => {
    mockFetch({ 'GET /api/session': sessionAs('admin', 'ada') })
    renderWithProviders(<Layout onLogout={() => undefined} />)
    const trigger = await screen.findAllByRole('button', { name: /Menu do usuário/, hidden: true }).then((all) => all[all.length - 1])
    await userEvent.click(trigger)
    await userEvent.click(await screen.findByText('Escuro'))
    expect(window.localStorage.getItem('rm:theme')).toBe('dark')
    expect(document.body).toHaveClass('awsui-dark-mode')

    await userEvent.click(screen.getAllByRole('button', { name: /Menu do usuário/, hidden: true }).at(-1)!)
    await userEvent.click(await screen.findByText('Compacta'))
    expect(window.localStorage.getItem('rm:density')).toBe('compact')
    expect(document.body).toHaveClass('awsui-compact-mode')
  })

  it('Ctrl+K leva o foco à busca da barra superior', async () => {
    mockFetch({})
    renderWithProviders(<Layout onLogout={() => undefined} />)
    await userEvent.keyboard('{Control>}k{/Control}')
    expect(screen.getByRole('combobox', { name: 'Buscar tela ou ação', hidden: true })).toHaveFocus()
  })

  it('a busca da barra superior leva à tela escolhida', async () => {
    mockFetch({})
    renderWithProviders(<Layout onLogout={() => undefined} />)
    const search = screen.getByRole('combobox', { name: 'Buscar tela ou ação', hidden: true })
    await userEvent.click(search)
    await userEvent.type(search, 'Hist')
    await userEvent.click(await screen.findByRole('option', { name: /Histórico/, hidden: true }))
    expect(screen.getByTestId('location')).toHaveTextContent('/history')
  })

  describe('celular', () => {
    it('não oferece o console nem o modo CLI e não tem barra inferior própria', async () => {
      mockFetch({ 'GET /api/session': sessionAs('master', 'chefe') })
      renderWithProviders(<Layout onLogout={() => undefined} mobile onMode={() => undefined} />, { route: '/projects' })
      // No celular a navegação fica recolhida em uma gaveta até o botão ser acionado.
      await userEvent.click(screen.getByRole('button', { name: 'Abrir navegação' }))
      await waitFor(() => expect(linkNames(sideNav())).toContain('Usuários'))
      expect(linkNames(sideNav())).not.toContain('Console')
      expect(screen.queryByRole('button', { name: /Painel de detalhes|Abrir painel de detalhes/ })).not.toBeInTheDocument()
    })
  })

  it('a Visão geral também tem a barra lateral, e o menu Serviços leva às telas', async () => {
    mockFetch({ 'GET /api/session': sessionAs('master', 'chefe') })
    renderWithProviders(<Layout onLogout={() => undefined} />, { route: '/' })
    expect(within(sideNav()).getByRole('link', { name: 'Visão geral' })).toHaveAttribute('aria-current', 'page')
    const triggers = await screen.findAllByRole('button', { name: /Serviços/, hidden: true })
    await userEvent.click(triggers[triggers.length - 1])
    const items = await screen.findAllByText('Projetos')
    await userEvent.click(items[items.length - 1])
    expect(screen.getByTestId('location')).toHaveTextContent('/projects')
  })
})
