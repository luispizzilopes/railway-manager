// Trilha de navegação: telas de detalhe informam o último item (ex.: nome do projeto).

import { type ReactNode, createContext, useContext, useEffect, useMemo, useState } from 'react'

type Tail = { label: string | null; setLabel: (label: string | null) => void }

const TailContext = createContext<Tail>({ label: null, setLabel: () => undefined })

export function BreadcrumbTailProvider({ children }: { children: ReactNode }) {
  const [label, setLabel] = useState<string | null>(null)
  const value = useMemo(() => ({ label, setLabel }), [label])
  return <TailContext.Provider value={value}>{children}</TailContext.Provider>
}

export function useBreadcrumbTailLabel(): string | null {
  return useContext(TailContext).label
}

/** Telas de detalhe chamam com o nome do recurso; `null`/`undefined` mantém só o nível da lista. */
export function useBreadcrumbTail(label: string | null | undefined) {
  const { setLabel } = useContext(TailContext)
  useEffect(() => {
    setLabel(label ?? null)
    return () => setLabel(null)
  }, [label, setLabel])
}
