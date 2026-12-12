import ContentLayout from '@cloudscape-design/components/content-layout'
import Container from '@cloudscape-design/components/container'
import Header from '@cloudscape-design/components/header'
import { Trans, useTranslation } from 'react-i18next'

import { Console } from './Console'

export function ConsolePage() {
  const { t } = useTranslation('console')
  return (
    <ContentLayout
      header={
        <Header variant="h1" description={<Trans t={t} i18nKey="m.ui.pageIntro" components={{ 1: <code /> }} />}>
          {t('m.ui.consoleTitle')}
        </Header>
      }
    >
      <Container>
        <Console variant="page" />
      </Container>
    </ContentLayout>
  )
}
