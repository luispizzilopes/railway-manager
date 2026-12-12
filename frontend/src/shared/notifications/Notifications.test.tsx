import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { NOTIFY_MS, NotificationsBar, NotificationsProvider, useNotify } from './Notifications'

function Trigger() {
  const notify = useNotify()
  return (
    <>
      <button onClick={() => notify.success('Salvo com sucesso')}>ok</button>
      <button onClick={() => notify.error('Falhou ao salvar')}>erro</button>
    </>
  )
}

function setup() {
  render(
    <NotificationsProvider>
      <NotificationsBar />
      <Trigger />
    </NotificationsProvider>,
  )
}

afterEach(() => vi.useRealTimers())

describe('notificações', () => {
  it('sucesso aparece e some sozinho', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    setup()
    await userEvent.setup({ advanceTimers: vi.advanceTimersByTime }).click(screen.getByText('ok'))
    expect(screen.getByText('Salvo com sucesso')).toBeInTheDocument()
    act(() => void vi.advanceTimersByTime((NOTIFY_MS.success ?? 0) + 10))
    expect(screen.queryByText('Salvo com sucesso')).not.toBeInTheDocument()
  })

  it('erro permanece até ser dispensado', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    setup()
    await user.click(screen.getByText('erro'))
    act(() => void vi.advanceTimersByTime(60_000))
    expect(screen.getByText('Falhou ao salvar')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Dispensar aviso' }))
    expect(screen.queryByText('Falhou ao salvar')).not.toBeInTheDocument()
  })
})
