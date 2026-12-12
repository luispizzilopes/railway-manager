// Densidade da interface (confortável ou compacta): a escolha fica neste navegador.
// O script inline do index.html aplica a mesma regra antes da primeira pintura.

import { Density, applyDensity } from '@cloudscape-design/global-styles'
import { useSyncExternalStore } from 'react'

export type DensityPreference = 'comfortable' | 'compact'

const KEY = 'rm:density'
const listeners = new Set<() => void>()

export function readDensity(): DensityPreference {
  try {
    return window.localStorage.getItem(KEY) === 'compact' ? 'compact' : 'comfortable'
  } catch {
    return 'comfortable'
  }
}

export function applyStoredDensity(pref: DensityPreference = readDensity()): DensityPreference {
  applyDensity(pref === 'compact' ? Density.Compact : Density.Comfortable)
  return pref
}

export function writeDensity(pref: DensityPreference) {
  try {
    if (pref === 'comfortable') window.localStorage.removeItem(KEY)
    else window.localStorage.setItem(KEY, pref)
  } catch {
    // sem persistência: vale só nesta visita
  }
  applyStoredDensity(pref)
  listeners.forEach((l) => l())
}

function subscribe(onChange: () => void) {
  listeners.add(onChange)
  return () => {
    listeners.delete(onChange)
  }
}

export function useDensity(): { density: DensityPreference; setDensity: (d: DensityPreference) => void } {
  const density = useSyncExternalStore(subscribe, readDensity, () => 'comfortable' as const)
  return { density, setDensity: writeDensity }
}
