// Textos internos dos componentes do Cloudscape no idioma ativo (paginação, filtros, seletor de datas…).
// Os textos que o componente recebe por `i18nStrings` vêm do namespace `cs` dos catálogos.

import { I18nProvider } from '@cloudscape-design/components/i18n'
import enMessages from '@cloudscape-design/components/i18n/messages/all.en'
import ptMessages from '@cloudscape-design/components/i18n/messages/all.pt-BR'
import { type ReactNode, useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { useLanguage } from '@/shared/i18n'

export function CloudscapeI18n({ children }: { children: ReactNode }) {
  const language = useLanguage()
  return (
    <I18nProvider locale={language} messages={[language === 'en' ? enMessages : ptMessages]}>
      {children}
    </I18nProvider>
  )
}

/** Textos de `i18nStrings` montados a partir do namespace `cs` (reativos ao idioma). */
export function useCloudscapeStrings() {
  const { t } = useTranslation('cs')
  return useMemo(
    () => ({
      appLayout: {
        navigation: t('appLayout.navigation'),
        navigationToggle: t('appLayout.navigationToggle'),
        navigationClose: t('appLayout.navigationClose'),
        toolsToggle: t('appLayout.toolsToggle'),
        toolsClose: t('appLayout.toolsClose'),
        tools: t('appLayout.tools'),
      },
      collectionPreferences: {
        title: t('table.columnsPreferences'),
        confirmLabel: t('table.confirm'),
        cancelLabel: t('table.cancel'),
        pageSizePreference: {
          title: t('table.pageSizeTitle'),
          options: [10, 20, 50].map((value) => ({ value, label: t('table.pageSizeOption', { count: value }) })),
        },
        wrapLinesPreference: { label: t('table.wrapLines') },
        stripedRowsPreference: { label: t('table.stripedRows') },
        contentDensityPreference: { label: t('table.density') },
      },
      textFilter: {
        filteringAriaLabel: t('table.filterAria'),
        filteringPlaceholder: t('table.filterPlaceholder'),
        filteringClearAriaLabel: t('table.clearFilter'),
        countText: (count: number) => t('table.count', { count }),
      },
    }),
    [t],
  )
}
