import Alert from '@cloudscape-design/components/alert'
import Box from '@cloudscape-design/components/box'
import Button from '@cloudscape-design/components/button'
import Container from '@cloudscape-design/components/container'
import FormField from '@cloudscape-design/components/form-field'
import Header from '@cloudscape-design/components/header'
import Input from '@cloudscape-design/components/input'
import SpaceBetween from '@/shared/components/SpaceBetween/SpaceBetween'
import { type FormEvent, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { AuthPage } from '@/features/auth/components/AuthPage'
import { errorMessage } from '@/shared/i18n/errors'
import { api } from '@/shared/api/client'
import { PRODUCT_NAME } from '@/shared/lib/brand'

export function Login({ onLogin, onCli }: { onLogin: () => void; onCli?: () => void }) {
  const { t } = useTranslation('auth')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await api.login(username.trim(), password)
      setPassword('')
      onLogin()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <AuthPage>
      <form onSubmit={submit}>
        <Container header={<Header variant="h1" description={t('login.subtitle')}>{t('login.title')}</Header>}>
          <SpaceBetween size="l">
            <Box variant="awsui-key-label">{PRODUCT_NAME}</Box>
            <FormField stretch label={t('login.username')}>
              <Input value={username} autoComplete="username" spellcheck={false} autoFocus onChange={(e) => setUsername(e.detail.value)} />
            </FormField>
            <FormField stretch label={t('login.password')}>
              <Input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.detail.value)} />
            </FormField>
            {error && (
              <Alert type="error">
                <span role="alert">{error}</span>
              </Alert>
            )}
            <SpaceBetween size="xs">
              <Button variant="primary" formAction="submit" loading={busy} disabled={!username.trim() || !password} fullWidth>
                {t('login.submit')}
              </Button>
              {onCli && (
                <Button formAction="none" onClick={onCli} fullWidth>
                  {t('login.toCli')}
                </Button>
              )}
            </SpaceBetween>
          </SpaceBetween>
        </Container>
      </form>
    </AuthPage>
  )
}
