// Notificações globais: o resultado das ações aparece na faixa (Flashbar) do topo da área de conteúdo.
// Sucesso some sozinho; erro fica até ser dispensado.

import Flashbar, { type FlashbarProps } from '@cloudscape-design/components/flashbar'
import { type ReactNode, createContext, useCallback, useContext, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

type Tone = 'success' | 'error' | 'info'
type Item = { id: number; tone: Tone; message: string }

export type Notifier = {
  success: (message: string) => void
  error: (message: string) => void
  info: (message: string) => void
}

type Store = { items: Item[]; dismiss: (id: number) => void }

const NOOP: Notifier = { success: () => undefined, error: () => undefined, info: () => undefined }
const NotifierContext = createContext<Notifier>(NOOP)
const StoreContext = createContext<Store>({ items: [], dismiss: () => undefined })

/** Tempo até a notificação sumir sozinha; erro não some (`null`). */
export const NOTIFY_MS: Record<Tone, number | null> = { success: 5000, info: 5000, error: null }

export function NotificationsProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Item[]>([])
  const seq = useRef(0)

  const dismiss = useCallback((id: number) => setItems((all) => all.filter((n) => n.id !== id)), [])
  const push = useCallback(
    (tone: Tone, message: string) => {
      const id = ++seq.current
      setItems((all) => [...all.slice(-4), { id, tone, message }])
      const ms = NOTIFY_MS[tone]
      if (ms !== null) setTimeout(() => dismiss(id), ms)
    },
    [dismiss],
  )
  const notifier = useMemo<Notifier>(
    () => ({ success: (m) => push('success', m), error: (m) => push('error', m), info: (m) => push('info', m) }),
    [push],
  )
  const store = useMemo(() => ({ items, dismiss }), [items, dismiss])

  return (
    <NotifierContext.Provider value={notifier}>
      <StoreContext.Provider value={store}>{children}</StoreContext.Provider>
    </NotifierContext.Provider>
  )
}

export function useNotify(): Notifier {
  return useContext(NotifierContext)
}

/** Faixa de notificações: vai no slot `notifications` do `AppLayout` (ou no topo de páginas sem ele). */
export function NotificationsBar() {
  const { t } = useTranslation()
  const { items, dismiss } = useContext(StoreContext)
  const flash: FlashbarProps.MessageDefinition[] = items.map((n) => ({
    id: String(n.id),
    type: n.tone,
    content: n.message,
    dismissible: true,
    dismissLabel: t('ui.dismiss'),
    onDismiss: () => dismiss(n.id),
  }))
  if (flash.length === 0) return null
  return <Flashbar items={flash} />
}
