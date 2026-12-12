import Alert from '@cloudscape-design/components/alert'
import Box from '@cloudscape-design/components/box'
import Button from '@cloudscape-design/components/button'
import Container from '@cloudscape-design/components/container'
import ContentLayout from '@cloudscape-design/components/content-layout'
import Form from '@cloudscape-design/components/form'
import FormField from '@cloudscape-design/components/form-field'
import Header from '@cloudscape-design/components/header'
import Input from '@cloudscape-design/components/input'
import KeyValuePairs from '@cloudscape-design/components/key-value-pairs'
import RadioGroup from '@cloudscape-design/components/radio-group'
import SpaceBetween from '@/shared/components/SpaceBetween/SpaceBetween'
import StatusIndicator from '@cloudscape-design/components/status-indicator'
import { useQuery } from '@tanstack/react-query'
import { type FormEvent, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { api, isUuid } from '@/shared/api/client'
import type { CredentialKind } from '@/shared/api/types'
import { LanguageSwitcher } from '@/shared/components/LanguageSwitcher/LanguageSwitcher'
import { ConfirmDialog } from '@/shared/components/Modal/Modal'
import { ErrorState } from '@/shared/components/States/States'
import { errorMessage } from '@/shared/i18n/errors'
import { useFeedbackMutation } from '@/shared/hooks/useFeedbackMutation'
import { type ThemePreference, useTheme } from '@/shared/lib/theme'
import { formatDateTime } from '@/shared/lib/format'
import { useSession } from '@/features/auth/lib/session'

/** Formulário de token. O valor digitado é descartado assim que enviado. */
export function CredentialForm({ replacing, onSaved }: { replacing: boolean; onSaved?: () => void }) {
  const { t } = useTranslation('settings')
  const [kind, setKind] = useState<CredentialKind>('account')
  const [token, setToken] = useState('')
  const [workspace, setWorkspace] = useState('')
  const workspaceInvalid = kind === 'workspace' && workspace.trim() !== '' && !isUuid(workspace)

  const save = useFeedbackMutation({
    mutationFn: (input: { kind: CredentialKind; token: string; workspace_id?: string }) => api.saveCredential(input),
    success: t('form.saved'),
    invalidate: [[]],
    onSuccess: () => onSaved?.(),
  })

  function submit(e: FormEvent) {
    e.preventDefault()
    const input = { kind, token, workspace_id: kind === 'workspace' ? workspace.trim() : undefined }
    // Não mantém o token em memória do componente depois de enviado.
    setToken('')
    save.mutate(input)
  }

  return (
    <form onSubmit={submit} aria-label={t('form.label')}>
      <Form
        actions={
          <Button
            variant="primary"
            formAction="submit"
            loading={save.isPending}
            disabled={!token.trim() || workspaceInvalid || (kind === 'workspace' && !workspace.trim())}
          >
            {save.isPending ? t('form.validating') : replacing ? t('form.replaceToken') : t('form.validateSave')}
          </Button>
        }
      >
        <SpaceBetween size="m">
          <FormField stretch label={t('form.kindLegend')} description={t('form.noProjectTokens')}>
            <RadioGroup
              value={kind}
              onChange={(e) => setKind(e.detail.value as CredentialKind)}
              items={[
                { value: 'account', label: t('form.account') },
                { value: 'workspace', label: t('form.workspace') },
              ]}
            />
          </FormField>
          {kind === 'workspace' && (
            <FormField stretch label={t('form.workspaceId')} errorText={workspaceInvalid ? t('form.invalidUuid') : undefined}>
              <Input
                value={workspace}
                invalid={workspaceInvalid}
                onChange={(e) => setWorkspace(e.detail.value)}
                placeholder="00000000-0000-0000-0000-000000000000"
              />
            </FormField>
          )}
          <FormField stretch label={t('form.token')} description={t('form.tokenHint')}>
            <Input type="password" autoComplete={false} value={token} onChange={(e) => setToken(e.detail.value)} />
          </FormField>
          {save.isSuccess && <Alert type="success">{t('form.saved')}</Alert>}
        </SpaceBetween>
      </Form>
    </form>
  )
}

const THEMES: ThemePreference[] = ['system', 'light', 'dark']

function Appearance() {
  const { t } = useTranslation('settings')
  const { preference, setPreference } = useTheme()
  const options = THEMES.map((value) => ({ value, label: t(`theme.${value}`) }))
  return (
    <Container header={<Header variant="h2">{t('theme.appearance')}</Header>}>
      <SpaceBetween size="l">
        <FormField stretch label={t('theme.legend')}>
          <RadioGroup value={preference} items={options} onChange={(e) => setPreference(e.detail.value as ThemePreference)} />
        </FormField>
        <FormField stretch label={t('language.title')} description={t('language.legend')}>
          <LanguageSwitcher />
        </FormField>
      </SpaceBetween>
    </Container>
  )
}

export function Settings() {
  const { t } = useTranslation('settings')
  const credential = useQuery({ queryKey: ['credential'], queryFn: api.credential })
  const canManage = useSession().can('admin')
  const [replacing, setReplacing] = useState(false)
  const [confirmRemove, setConfirmRemove] = useState(false)
  const remove = useFeedbackMutation({
    mutationFn: api.removeCredential,
    success: t('removed'),
    invalidate: [[]],
    onSuccess: () => setConfirmRemove(false),
  })
  const current = credential.data?.credential ?? null

  return (
    <ContentLayout header={<Header variant="h1" description={t('subtitle')}>{t('title')}</Header>}>
      <SpaceBetween size="l">
        <ErrorState error={credential.error} onRetry={() => void credential.refetch()} />
        <Container header={<Header variant="h2">{t('tokenCard')}</Header>}>
          <SpaceBetween size="m">
            {current ? (
              <>
                <KeyValuePairs
                  columns={3}
                  items={[
                    { label: t('info.type'), value: current.kind === 'account' ? t('info.account') : t('info.workspace') },
                    { label: t('info.linkedTo'), value: current.label },
                    { label: t('info.token'), value: <Box variant="code">••••••••{current.masked_suffix}</Box> },
                    {
                      label: t('info.status'),
                      value: <StatusIndicator type={current.status === 'valid' ? 'success' : 'error'}>{t(`status.${current.status}`)}</StatusIndicator>,
                    },
                    { label: t('info.validatedAt'), value: formatDateTime(current.validated_at) },
                  ]}
                />
                {current.status !== 'valid' && <Alert type="warning">{canManage ? t('reactivate') : t('inactive')}</Alert>}
                {!canManage ? null : replacing || current.status !== 'valid' ? (
                  <CredentialForm replacing onSaved={() => setReplacing(false)} />
                ) : (
                  <SpaceBetween direction="horizontal" size="xs">
                    <Button onClick={() => setReplacing(true)}>{t('replace')}</Button>
                    <Button onClick={() => setConfirmRemove(true)}>{t('remove')}</Button>
                  </SpaceBetween>
                )}
              </>
            ) : (
              credential.isSuccess &&
              (canManage ? <CredentialForm replacing={false} /> : <Box color="text-body-secondary">{t('none')}</Box>)
            )}
          </SpaceBetween>
        </Container>
        <Appearance />
      </SpaceBetween>
      {confirmRemove && (
        <ConfirmDialog
          title={t('removeTitle')}
          message={t('removeMessage')}
          confirmLabel={t('removeTitle')}
          danger
          busy={remove.isPending}
          error={remove.error ? errorMessage(remove.error) : undefined}
          onConfirm={() => remove.mutate()}
          onClose={() => setConfirmRemove(false)}
        />
      )}
    </ContentLayout>
  )
}
