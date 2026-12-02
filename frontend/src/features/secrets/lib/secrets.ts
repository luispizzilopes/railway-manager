// Regras da tela Segredos que espelham o backend (validação antecipada; o backend decide).

import type { BindingMode, SecretField, SourceTarget } from '@/shared/api/types'

export const FIELDS: Record<SourceTarget['kind'], SecretField[]> = {
  database: ['password'],
  bucket: ['access_key_id', 'secret_access_key'],
  custom: ['secret'],
}

export const LENGTH_MIN = 16
export const LENGTH_MAX = 256
export const LENGTH_DEFAULT = 48

export const validLength = (value: string) => Number.isInteger(Number(value)) && Number(value) >= LENGTH_MIN && Number(value) <= LENGTH_MAX

export const MODES: BindingMode[] = ['template', 'value', 'replace']

const VARIABLE = /^[A-Za-z_][A-Za-z0-9_]*$/

export function validVariableName(name: string): boolean {
  return VARIABLE.test(name.trim())
}

/** Placeholders `{{campo}}` do template, ignorando referências do Railway `${{...}}`. */
export function placeholders(template: string): string[] {
  return [...template.matchAll(/(?<!\$)\{\{\s*([^{}]*?)\s*\}\}/g)].map((m) => m[1])
}

export type TemplateProblem = 'empty' | 'unknown' | 'none'

/** Problema do template para o tipo da fonte, ou `null` quando está válido. */
export function templateProblem(template: string, kind: SourceTarget['kind']): { problem: TemplateProblem; name?: string } | null {
  if (!template.trim()) return { problem: 'empty' }
  const names = placeholders(template)
  const unknown = names.find((n) => !(FIELDS[kind] as string[]).includes(n))
  if (unknown !== undefined) return { problem: 'unknown', name: unknown }
  if (names.length === 0) return { problem: 'none' }
  return null
}

/** Prévia com o segredo mascarado. */
export function maskedPreview(template: string): string {
  return template.replace(/(?<!\$)\{\{\s*[^{}]*?\s*\}\}/g, '••••••••')
}

export const usesReference = (template: string) => template.includes('${{')
