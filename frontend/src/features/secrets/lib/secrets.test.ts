import { describe, expect, it } from 'vitest'

import { maskedPreview, placeholders, templateProblem, usesReference, validVariableName } from './secrets'

describe('regras de vínculo', () => {
  it('valida nomes de variável como o Railway', () => {
    expect(validVariableName('ConnectionStrings__DefaultConnection')).toBe(true)
    expect(validVariableName('1ABC')).toBe(false)
    expect(validVariableName('A-B')).toBe(false)
  })

  it('placeholders ignoram referências do Railway', () => {
    expect(placeholders('Host=${{Postgres.PGHOST}};Password={{password}}')).toEqual(['password'])
    expect(usesReference('Host=${{Postgres.PGHOST}}')).toBe(true)
  })

  it('aponta template vazio, sem placeholder e com placeholder de outro tipo', () => {
    expect(templateProblem('', 'database')).toEqual({ problem: 'empty' })
    expect(templateProblem('Password=fixa', 'database')).toEqual({ problem: 'none' })
    expect(templateProblem('{{secret_access_key}}', 'database')).toEqual({ problem: 'unknown', name: 'secret_access_key' })
    expect(templateProblem('{{access_key_id}}:{{secret_access_key}}', 'bucket')).toBeNull()
  })

  it('prévia mascara o segredo e mantém o resto', () => {
    expect(maskedPreview('Host=db;Password={{password}}')).toBe('Host=db;Password=••••••••')
  })
})
