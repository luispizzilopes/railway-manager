import { act, renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { useTableCollection } from './useTableCollection'

const items = Array.from({ length: 45 }, (_, i) => ({ name: `servico-${String(i).padStart(2, '0')}`, n: i }))

describe('useTableCollection', () => {
  it('filtra, ordena e pagina em 20 itens por padrão', () => {
    const { result } = renderHook(() =>
      useTableCollection('teste', items, {
        filtering: { filteringFunction: (item, text) => item.name.includes(text) },
        sorting: {},
      }),
    )
    expect(result.current.items).toHaveLength(20)
    expect(result.current.collectionProps).toBeDefined()
    expect(result.current.paginationProps.pagesCount).toBe(3)

    act(() => result.current.actions.setFiltering('servico-4'))
    expect(result.current.filteredItemsCount).toBe(5)
    expect(result.current.items).toHaveLength(5)

    act(() => result.current.actions.setFiltering(''))
    act(() => result.current.actions.setSorting({ sortingColumn: { sortingField: 'n' }, isDescending: true }))
    expect(result.current.items[0].n).toBe(44)
  })

  it('lembra o tamanho de página da tela', () => {
    const first = renderHook(() => useTableCollection('lembrar', items))
    act(() => first.result.current.setPageSize(10))
    const second = renderHook(() => useTableCollection('lembrar', items))
    expect(second.result.current.pageSize).toBe(10)
    expect(second.result.current.items).toHaveLength(10)
  })
})
