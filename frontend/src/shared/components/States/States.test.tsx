import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import { EmptyState, ErrorState, Skeleton } from './States'

describe('estados padrão', () => {
  it('carregando mostra texto de estado', () => {
    render(<Skeleton />)
    expect(screen.getByRole('status', { name: 'Carregando…' })).toBeInTheDocument()
  })

  it('vazio mostra título, explicação e a ação', () => {
    render(
      <EmptyState title="Nenhum projeto ainda" action={<button>Importar</button>}>
        Importe um projeto para começar.
      </EmptyState>,
    )
    expect(screen.getByText('Nenhum projeto ainda')).toBeInTheDocument()
    expect(screen.getByText('Importe um projeto para começar.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Importar' })).toBeInTheDocument()
  })

  it('erro mostra a mensagem e permite tentar novamente', async () => {
    const onRetry = vi.fn()
    render(<ErrorState error={new Error('falhou')} onRetry={onRetry} />)
    expect(screen.getByRole('alert')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Tentar novamente' }))
    expect(onRetry).toHaveBeenCalled()
  })

  it('sem erro não renderiza nada', () => {
    const { container } = render(<ErrorState error={null} />)
    expect(container).toBeEmptyDOMElement()
  })
})
