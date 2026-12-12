import Select from '@cloudscape-design/components/select'
import { useTranslation } from 'react-i18next'

import { LANGUAGES, type Language, setLanguage, useLanguage } from '@/shared/i18n'

/** Seletor de idioma: a troca vale na hora e fica salva neste navegador. */
export function LanguageSwitcher() {
  const { t } = useTranslation()
  const language = useLanguage()
  const options = LANGUAGES.map((l) => ({ value: l, label: t(`language.${l}`) }))
  return (
    <Select
      ariaLabel={t('language.label')}
      selectedOption={options.find((o) => o.value === language) ?? null}
      options={options}
      onChange={(e) => void setLanguage(e.detail.selectedOption.value as Language)}
    />
  )
}
