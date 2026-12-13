// Ambiente global escolhido no cabeçalho: a escolha fica neste navegador.
// Ambientes do Railway são por projeto (IDs diferentes em cada um), então a escolha
// é pelo nome (`production`, `staging`…), que é o que se repete entre projetos.

import { useSyncExternalStore } from 'react'

/** Escolha guardada: nome do ambiente, `ALL` (todos) ou `null` (nunca escolhido). */
export type StoredEnvironment = string | null

/** Valor guardado para "todos os ambientes". */
export const ALL_ENVIRONMENTS = '*'

const KEY = 'rm:environment'
const listeners = new Set<() => void>()
// Sem localStorage (modo privado, cota), a escolha vale só nesta visita.
let memory: StoredEnvironment = null

export function readEnvironment(): StoredEnvironment {
  try {
    return window.localStorage.getItem(KEY)
  } catch {
    return memory
  }
}

export function writeEnvironment(value: string) {
  try {
    window.localStorage.setItem(KEY, value)
  } catch {
    // sem persistência: vale só nesta visita
    memory = value
  }
  listeners.forEach((l) => l())
}

function subscribe(onChange: () => void) {
  listeners.add(onChange)
  return () => {
    listeners.delete(onChange)
  }
}

export function useStoredEnvironment(): StoredEnvironment {
  return useSyncExternalStore(subscribe, readEnvironment, () => null)
}

/** Ambiente inicial quando não há escolha válida: `production`, senão o primeiro permanente. */
export function defaultEnvironment(names: { name: string; ephemeral: boolean }[]): string {
  const permanent = names.filter((n) => !n.ephemeral)
  return permanent.find((n) => n.name === 'production')?.name ?? permanent[0]?.name ?? names[0]?.name ?? ALL_ENVIRONMENTS
}
