import Alert from '@cloudscape-design/components/alert'
import Button from '@cloudscape-design/components/button'
import { useTranslation } from 'react-i18next'

import { useEnvironment } from '@/shared/hooks/useEnvironment'

/** Aviso para um item aberto por link que pertence a outro ambiente, com a troca a um clique. */
export function EnvironmentMismatch({ name }: { name: string }) {
  const { t } = useTranslation()
  const { setEnvironment } = useEnvironment()
  return (
    <Alert
      type="info"
      header={t('environment.otherTitle')}
      action={<Button onClick={() => setEnvironment(name)}>{t('environment.switchTo', { name })}</Button>}
    >
      {t('environment.otherBody', { name })}
    </Alert>
  )
}
