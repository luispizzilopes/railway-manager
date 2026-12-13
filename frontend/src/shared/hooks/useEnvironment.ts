// Ambiente global (fonte única): o cabeçalho escolhe, as telas filtram e as ações usam.

import { useQuery } from '@tanstack/react-query'
import { useCallback, useMemo } from 'react'

import { api } from '@/shared/api/client'
import type { Dashboard } from '@/shared/api/types'
import { ALL_ENVIRONMENTS, defaultEnvironment, useStoredEnvironment, writeEnvironment } from '@/shared/lib/environment'

export interface EnvironmentOption {
  name: string
  ephemeral: boolean
}

export interface EnvironmentScope {
  /** Nome do ambiente selecionado; `null` = todos os ambientes. */
  name: string | null
  /** A escolha já está resolvida contra os ambientes existentes: só então as telas consultam. */
  ready: boolean
  /** Ambientes conhecidos (dos serviços gerenciados): permanentes primeiro, em ordem alfabética. */
  options: EnvironmentOption[]
  setEnvironment: (name: string | null) => void
  /** O nome de ambiente dado pertence à seleção (sempre verdadeiro com "todos"). */
  matches: (environmentName: string) => boolean
}

export function environmentOptions(data: Dashboard | undefined): EnvironmentOption[] {
  const seen = new Map<string, boolean>()
  for (const p of data?.projects ?? []) {
    for (const { environment } of p.environments) {
      // Um nome efêmero em um projeto e permanente em outro conta como permanente.
      seen.set(environment.name, (seen.get(environment.name) ?? true) && environment.is_ephemeral)
    }
  }
  return [...seen.entries()]
    .map(([name, ephemeral]) => ({ name, ephemeral }))
    .sort((a, b) => Number(a.ephemeral) - Number(b.ephemeral) || a.name.localeCompare(b.name))
}

export function useEnvironment(): EnvironmentScope {
  const stored = useStoredEnvironment()
  // Mesma consulta do painel: o cache é compartilhado, sem requisição extra.
  const dashboard = useQuery({ queryKey: ['dashboard'], queryFn: api.dashboard })
  const options = useMemo(() => environmentOptions(dashboard.data), [dashboard.data])

  let resolved: string
  let ready: boolean
  if (dashboard.data) {
    ready = true
    resolved = stored === ALL_ENVIRONMENTS || options.some((o) => o.name === stored) ? stored! : defaultEnvironment(options)
  } else {
    // Sem a lista (carregando ou com erro), vale a escolha guardada; carregando, as telas aguardam.
    ready = Boolean(dashboard.error)
    resolved = stored ?? ALL_ENVIRONMENTS
  }
  const name = resolved === ALL_ENVIRONMENTS ? null : resolved

  const setEnvironment = useCallback((next: string | null) => writeEnvironment(next ?? ALL_ENVIRONMENTS), [])
  const matches = useCallback((environmentName: string) => name === null || environmentName === name, [name])
  return { name, ready, options, setEnvironment, matches }
}
