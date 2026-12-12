import Pagination from '@cloudscape-design/components/pagination'
import { act, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { initI18n } from '@/shared/i18n'
import { CloudscapeI18n } from './CloudscapeI18n'

function ui() {
  return (
    <CloudscapeI18n>
      <Pagination currentPageIndex={1} pagesCount={3} onChange={() => undefined} />
    </CloudscapeI18n>
  )
}

describe('textos dos componentes do Cloudscape', () => {
  it('a paginação segue o idioma ativo e troca sem recarregar', async () => {
    render(ui())
    expect(screen.getByRole('button', { name: 'Página anterior' })).toBeInTheDocument()
    await act(async () => void initI18n('en'))
    expect(screen.getByRole('button', { name: 'Previous page' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Página anterior' })).not.toBeInTheDocument()
  })
})
