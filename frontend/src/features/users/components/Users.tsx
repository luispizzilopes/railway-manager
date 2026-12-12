// Gestão de usuários: só o master. Cada usuário tem um papel (permissões em cascata).

import Box from '@cloudscape-design/components/box'
import Button from '@cloudscape-design/components/button'
import ButtonDropdown from '@cloudscape-design/components/button-dropdown'
import ContentLayout from '@cloudscape-design/components/content-layout'
import Form from '@cloudscape-design/components/form'
import FormField from '@cloudscape-design/components/form-field'
import Header from '@cloudscape-design/components/header'
import Input from '@cloudscape-design/components/input'
import Pagination from '@cloudscape-design/components/pagination'
import Select from '@cloudscape-design/components/select'
import SpaceBetween from '@/shared/components/SpaceBetween/SpaceBetween'
import StatusIndicator from '@cloudscape-design/components/status-indicator'
import Table from '@cloudscape-design/components/table'
import TextFilter from '@cloudscape-design/components/text-filter'
import { useQuery } from '@tanstack/react-query'
import { type FormEvent, useState } from 'react'
import { Trans, useTranslation } from 'react-i18next'

import { api } from '@/shared/api/client'
import type { AssignableRole, ManagedUser } from '@/shared/api/types'
import { ConfirmDialog, Modal } from '@/shared/components/Modal/Modal'
import { EmptyState, ErrorState } from '@/shared/components/States/States'
import { errorMessage } from '@/shared/i18n/errors'
import { useCloudscapeStrings } from '@/shared/i18n/CloudscapeI18n'
import { useFeedbackMutation } from '@/shared/hooks/useFeedbackMutation'
import { useTableCollection } from '@/shared/hooks/useTableCollection'
import { relativeTime } from '@/shared/lib/format'
import { roleLabel, useSession } from '@/features/auth/lib/session'

const ROLES: AssignableRole[] = ['viewer', 'operator', 'admin']
const roleOptions = () => ROLES.map((r) => ({ value: r, label: roleLabel(r) }))

function CreateUserForm({ onDone }: { onDone: () => void }) {
  const { t } = useTranslation('users')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [role, setRole] = useState<AssignableRole>('viewer')
  const create = useFeedbackMutation({
    mutationFn: () => api.createUser({ username: username.trim(), password, role }),
    success: t('create.done'),
    invalidate: [['users']],
    onSuccess: onDone,
  })

  function submit(e: FormEvent) {
    e.preventDefault()
    create.mutate()
  }

  return (
    <form onSubmit={submit} aria-label={t('create.label')}>
      <Form
        actions={
          <SpaceBetween direction="horizontal" size="xs">
            <Button variant="link" formAction="none" onClick={onDone}>
              {t('ui.cancel', { ns: 'common' })}
            </Button>
            <Button variant="primary" formAction="submit" loading={create.isPending} disabled={username.trim().length < 3 || password.length < 8}>
              {t('create.submit')}
            </Button>
          </SpaceBetween>
        }
      >
        <SpaceBetween size="m">
          <FormField stretch label={t('create.username')} description={t('create.usernameHint')}>
            <Input value={username} autoComplete={false} onChange={(e) => setUsername(e.detail.value)} autoFocus />
          </FormField>
          <FormField stretch label={t('create.password')} description={t('create.passwordHint')}>
            <Input type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.detail.value)} />
          </FormField>
          <FormField stretch label={t('create.role')} description={t(`hint.${role}`)}>
            <Select
              selectedOption={roleOptions().find((o) => o.value === role) ?? null}
              options={roleOptions()}
              onChange={(e) => setRole(e.detail.selectedOption.value as AssignableRole)}
            />
          </FormField>
        </SpaceBetween>
      </Form>
    </form>
  )
}

function PasswordForm({ user, onDone }: { user: ManagedUser; onDone: () => void }) {
  const { t } = useTranslation('users')
  const [password, setPassword] = useState('')
  const reset = useFeedbackMutation({
    mutationFn: () => api.setUserPassword(user.id, password),
    success: t('password.done'),
    onSuccess: onDone,
  })
  return (
    <form
      aria-label={t('password.label', { user: user.username })}
      onSubmit={(e) => {
        e.preventDefault()
        reset.mutate()
      }}
    >
      <Form
        actions={
          <SpaceBetween direction="horizontal" size="xs">
            <Button variant="link" formAction="none" onClick={onDone}>
              {t('ui.cancel', { ns: 'common' })}
            </Button>
            <Button variant="primary" formAction="submit" loading={reset.isPending} disabled={password.length < 8}>
              {t('password.submit')}
            </Button>
          </SpaceBetween>
        }
      >
        <FormField stretch label={t('password.field')} description={t('create.passwordHint')}>
          <Input type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.detail.value)} autoFocus />
        </FormField>
      </Form>
    </form>
  )
}

export function Users() {
  const { t } = useTranslation('users')
  const strings = useCloudscapeStrings()
  const { can } = useSession()
  const users = useQuery({ queryKey: ['users'], queryFn: api.users, enabled: can('master') })
  const [creating, setCreating] = useState(false)
  const [resetting, setResetting] = useState<ManagedUser | null>(null)
  const [removing, setRemoving] = useState<ManagedUser | null>(null)
  const update = useFeedbackMutation({
    mutationFn: (v: { id: string; role?: AssignableRole; is_active?: boolean }) => api.updateUser(v.id, { role: v.role, is_active: v.is_active }),
    success: t('updated'),
    invalidate: [['users']],
  })
  const remove = useFeedbackMutation({
    mutationFn: (id: string) => api.removeUser(id),
    success: t('removed'),
    invalidate: [['users']],
    onSuccess: () => setRemoving(null),
  })
  const list = users.data?.users ?? []
  const { items, filteredItemsCount, collectionProps, filterProps, paginationProps, actions } = useTableCollection('users', list, {
    filtering: { filteringFunction: (u, text) => u.username.toLowerCase().includes(text.trim().toLowerCase()) },
    selection: {},
    sorting: { defaultState: { sortingColumn: { sortingField: 'username' } } },
  })
  const selected = collectionProps.selectedItems?.[0]

  if (!can('master')) return <Box color="text-body-secondary">{t('denied')}</Box>

  return (
    <ContentLayout
      header={
        <Header
          variant="h1"
          description={t('subtitle')}
          actions={
            <Button variant="primary" onClick={() => setCreating(true)}>
              {t('new')}
            </Button>
          }
        >
          {t('title')}
        </Header>
      }
    >
      <SpaceBetween size="m">
        <ErrorState error={users.error ?? update.error} onRetry={() => void users.refetch()} />
        <Table
          {...collectionProps}
          variant="container"
          selectionType="single"
          trackBy="id"
          loading={users.isPending}
          loadingText={t('loading')}
          items={items}
          ariaLabels={{
            tableLabel: t('table'),
            selectionGroupLabel: t('selectAria'),
            itemSelectionLabel: (_, u) => t('selectRow', { user: u.username }),
            allItemsSelectionLabel: () => t('selectAria'),
          }}
          header={
            <Header
              variant="h2"
              counter={users.data ? `(${list.length})` : undefined}
              actions={
                <ButtonDropdown
                  disabled={!selected}
                  items={[
                    { id: 'toggle', text: selected?.is_active ? t('deactivate') : t('activate'), disabled: update.isPending },
                    { id: 'reset', text: t('resetPassword') },
                    { id: 'remove', text: t('remove') },
                  ]}
                  onItemClick={(e) => {
                    if (!selected) return
                    if (e.detail.id === 'toggle') update.mutate({ id: selected.id, is_active: !selected.is_active })
                    else if (e.detail.id === 'reset') setResetting(selected)
                    else if (e.detail.id === 'remove') setRemoving(selected)
                  }}
                >
                  {t('actions')}
                </ButtonDropdown>
              }
            >
              {t('table')}
            </Header>
          }
          filter={<TextFilter {...filterProps} {...strings.textFilter} countText={strings.textFilter.countText(filteredItemsCount ?? 0)} />}
          pagination={<Pagination {...paginationProps} />}
          empty={
            users.data && list.length > 0 ? (
              <EmptyState title={t('table')} action={<Button onClick={() => actions.setFiltering('')}>{strings.textFilter.filteringClearAriaLabel}</Button>} />
            ) : (
              <EmptyState title={t('emptyTitle')}>{t('emptyBody')}</EmptyState>
            )
          }
          columnDefinitions={[
            { id: 'username', header: t('user'), sortingField: 'username', cell: (u) => <span data-testid="user-row">{u.username}</span> },
            {
              id: 'role',
              header: t('role'),
              cell: (u) => (
                <Select
                  ariaLabel={t('roleOf', { user: u.username })}
                  selectedOption={roleOptions().find((o) => o.value === u.role) ?? null}
                  options={roleOptions()}
                  disabled={update.isPending}
                  expandToViewport
                  onChange={(e) => update.mutate({ id: u.id, role: e.detail.selectedOption.value as AssignableRole })}
                />
              ),
            },
            {
              id: 'status',
              header: t('status'),
              cell: (u) => <StatusIndicator type={u.is_active ? 'success' : 'stopped'}>{u.is_active ? t('active') : t('inactive')}</StatusIndicator>,
            },
            { id: 'created', header: t('created'), cell: (u) => relativeTime(u.created_at) },
          ]}
        />
      </SpaceBetween>
      {creating && (
        <Modal title={t('create.label')} onClose={() => setCreating(false)}>
          <CreateUserForm onDone={() => setCreating(false)} />
        </Modal>
      )}
      {resetting && (
        <Modal title={t('password.title', { user: resetting.username })} onClose={() => setResetting(null)}>
          <PasswordForm user={resetting} onDone={() => setResetting(null)} />
        </Modal>
      )}
      {removing && (
        <ConfirmDialog
          title={t('removeTitle')}
          message={
            <p>
              <Trans t={t} i18nKey="removeMessage" values={{ user: removing.username }} components={{ 1: <strong /> }} />
            </p>
          }
          confirmLabel={t('remove')}
          danger
          busy={remove.isPending}
          error={remove.error ? errorMessage(remove.error) : undefined}
          onConfirm={() => remove.mutate(removing.id)}
          onClose={() => setRemoving(null)}
        />
      )}
    </ContentLayout>
  )
}
