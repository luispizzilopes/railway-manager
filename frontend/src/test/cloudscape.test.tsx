import AppLayout from '@cloudscape-design/components/app-layout'
import Flashbar from '@cloudscape-design/components/flashbar'
import Table from '@cloudscape-design/components/table'
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

// Fumaça: os componentes do Cloudscape montam no jsdom com o setup de testes do projeto.
describe('Cloudscape no jsdom', () => {
  it('renderiza AppLayout, Table e Flashbar', () => {
    render(
      <AppLayout
        navigationHide
        toolsHide
        notifications={<Flashbar items={[{ type: 'success', content: 'Salvo', id: 'a' }]} />}
        content={
          <Table
            items={[{ name: 'api' }]}
            columnDefinitions={[{ id: 'name', header: 'Nome', cell: (i: { name: string }) => i.name }]}
            trackBy="name"
          />
        }
      />,
    )
    expect(screen.getByText('Salvo')).toBeInTheDocument()
    expect(screen.getByText('api')).toBeInTheDocument()
  })
})
