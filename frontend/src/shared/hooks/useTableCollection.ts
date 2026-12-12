// Filtro, ordenação, paginação e seleção das tabelas, com o tamanho de página lembrado por tela.

import { type UseCollectionOptions, useCollection } from '@cloudscape-design/collection-hooks'
import { useState } from 'react'

export const DEFAULT_PAGE_SIZE = 20

function readPageSize(screen: string): number {
  try {
    const stored = Number(window.localStorage.getItem(`rm:table:${screen}`))
    return [10, 20, 50].includes(stored) ? stored : DEFAULT_PAGE_SIZE
  } catch {
    return DEFAULT_PAGE_SIZE
  }
}

type Options<T> = Omit<UseCollectionOptions<T>, 'pagination'> & { pageSize?: number }

/** `screen` identifica a tela para lembrar o tamanho de página neste navegador. */
export function useTableCollection<T>(screen: string, items: readonly T[], options: Options<T> = {}) {
  const [pageSize, setPageSizeState] = useState(() => options.pageSize ?? readPageSize(screen))
  const collection = useCollection([...items], { ...options, pagination: { pageSize } })

  function setPageSize(size: number) {
    setPageSizeState(size)
    try {
      window.localStorage.setItem(`rm:table:${screen}`, String(size))
    } catch {
      // sem persistência: vale só nesta visita
    }
  }

  return { ...collection, pageSize, setPageSize }
}
