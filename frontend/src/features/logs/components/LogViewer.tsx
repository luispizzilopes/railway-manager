import Alert from '@cloudscape-design/components/alert'
import Box from '@cloudscape-design/components/box'
import Button from '@cloudscape-design/components/button'
import Checkbox from '@cloudscape-design/components/checkbox'
import FormField from '@cloudscape-design/components/form-field'
import Input from '@cloudscape-design/components/input'
import SpaceBetween from '@/shared/components/SpaceBetween/SpaceBetween'
import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { ApiError } from '@/shared/api/client'
import type { LogLine, LogSeverity } from '@/shared/api/types'
import { i18n } from '@/shared/i18n'
import { errorMessage } from '@/shared/i18n/errors'
import { RouterLink } from '@/shared/components/RouterLink/RouterLink'
import { EmptyState, ErrorState, Skeleton } from '@/shared/components/States/States'
import { useNotify } from '@/shared/notifications/Notifications'
import { logBox, logList, logMessage, logRow, logSeverityStyle, logTime } from '@/features/logs/components/logStyles'
import { formatTime, stripAnsi, toText } from '@/features/logs/lib/utils'

/** Rótulo da severidade no idioma ativo. */
export const severityLabel = (level: LogSeverity): string => i18n.t(`logs:severity.${level}`)

/** Linhas maiores que isto aparecem cortadas, com "ver mais". */
const LONG_LINE = 2000
const AT_END_PX = 24

const CREDENTIAL_CODES = new Set(['integration_not_configured', 'credential_invalid', 'credential_undecipherable'])

/** Trechos da mensagem, marcando as ocorrências da busca (sem HTML: tudo vira nó de texto). */
export function highlight(text: string, query: string): ReactNode {
  const needle = query.trim().toLowerCase()
  if (!needle) return text
  const lower = text.toLowerCase()
  const parts: ReactNode[] = []
  let from = 0
  for (let at = lower.indexOf(needle); at !== -1; at = lower.indexOf(needle, from)) {
    if (at > from) parts.push(text.slice(from, at))
    parts.push(<mark key={at}>{text.slice(at, at + needle.length)}</mark>)
    from = at + needle.length
  }
  if (from === 0) return text
  if (from < text.length) parts.push(text.slice(from))
  return parts
}

function countMatches(lines: LogLine[], query: string): number {
  const needle = query.trim().toLowerCase()
  if (!needle) return 0
  let total = 0
  for (const line of lines) {
    const text = stripAnsi(line.message).toLowerCase()
    for (let at = text.indexOf(needle); at !== -1; at = text.indexOf(needle, at + needle.length)) total += 1
  }
  return total
}

function Row({ line, query, wrap }: { line: LogLine; query: string; wrap: boolean }) {
  const { t } = useTranslation('logs')
  const [expanded, setExpanded] = useState(false)
  const message = stripAnsi(line.message)
  const long = message.length > LONG_LINE
  const shown = long && !expanded ? message.slice(0, LONG_LINE) : message
  return (
    <li style={logRow}>
      <time style={logTime} dateTime={line.timestamp} title={line.timestamp}>
        {formatTime(line.timestamp)}
      </time>
      <span style={logSeverityStyle(line.severity)}>{line.severity ? severityLabel(line.severity) : '—'}</span>
      <span style={logMessage(wrap)}>
        {highlight(shown, query)}
        {long && (
          <>
            {' '}
            <Button variant="inline-link" onClick={() => setExpanded(!expanded)}>
              {expanded ? t('viewer.seeLess') : t('viewer.seeMore')}
            </Button>
          </>
        )}
      </span>
    </li>
  )
}

/** Mensagem do estado de erro, separando credencial, indisponibilidade e falha genérica. */
function Failure({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const { t } = useTranslation('logs')
  if (error instanceof ApiError && CREDENTIAL_CODES.has(error.code)) {
    return (
      <Alert type="error" action={<RouterLink to="/settings">{t('viewer.goSettings')}</RouterLink>}>
        <span role="alert">{t('viewer.credential', { message: errorMessage(error) })}</span>
      </Alert>
    )
  }
  if (error instanceof ApiError && (error.code === 'railway_unavailable' || error.status === 503)) {
    return <ErrorState error={new Error(t('viewer.unavailable'))} onRetry={onRetry} />
  }
  return <ErrorState error={error} onRetry={onRetry} />
}

export interface LogViewerProps {
  lines: LogLine[]
  loading?: boolean
  error?: unknown
  /** Falha ao acompanhar: as linhas continuam na tela. */
  notice?: string | null
  truncated?: boolean
  /** A instância nunca teve deploy. */
  noDeployment?: boolean
  /** Nome do arquivo baixado, sem extensão. */
  fileName?: string
  onRetry?: () => void
  /** Controles extras da barra (por exemplo, pausar o acompanhamento). */
  toolbar?: ReactNode
}

export function LogViewer({ lines, loading, error, notice, truncated, noDeployment, fileName = 'logs', onRetry, toolbar }: LogViewerProps) {
  const { t } = useTranslation('logs')
  const toast = useNotify()
  const [wrap, setWrap] = useState(true)
  const [query, setQuery] = useState('')
  const [atEnd, setAtEnd] = useState(true)
  const box = useRef<HTMLDivElement>(null)
  const stick = useRef(true)
  const matches = useMemo(() => countMatches(lines, query), [lines, query])

  // Segue o fim da lista só se a pessoa já estava no fim (rolar para cima congela a vista).
  useLayoutEffect(() => {
    const el = box.current
    if (el && stick.current) el.scrollTop = el.scrollHeight
  }, [lines])

  useEffect(() => {
    stick.current = true
    setAtEnd(true)
  }, [noDeployment, loading])

  function onScroll() {
    const el = box.current
    if (!el) return
    const end = el.scrollHeight - el.scrollTop - el.clientHeight < AT_END_PX
    stick.current = end
    setAtEnd(end)
  }

  function goToEnd() {
    const el = box.current
    if (el) el.scrollTop = el.scrollHeight
    stick.current = true
    setAtEnd(true)
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(toText(lines))
      toast.success(t('viewer.copied', { count: lines.length }))
    } catch {
      toast.error(t('viewer.copyFailed'))
    }
  }

  function download() {
    const url = URL.createObjectURL(new Blob([toText(lines)], { type: 'text/plain;charset=utf-8' }))
    const link = document.createElement('a')
    link.href = url
    link.download = `${fileName}.txt`
    link.click()
    URL.revokeObjectURL(url)
  }

  let body: ReactNode
  if (error && lines.length === 0) {
    body = <Failure error={error} onRetry={onRetry} />
  } else if (loading && lines.length === 0) {
    body = <Skeleton label={t('viewer.loading')} />
  } else if (noDeployment) {
    body = <EmptyState title={t('viewer.noDeployTitle')}>{t('viewer.noDeployBody')}</EmptyState>
  } else if (lines.length === 0) {
    body = <EmptyState title={t('viewer.noLogsTitle')}>{t('viewer.noLogsBody')}</EmptyState>
  } else {
    body = (
      <div style={logBox} ref={box} onScroll={onScroll} role="log" aria-label={t('viewer.logLabel')} tabIndex={0}>
        <ol style={logList}>
          {lines.map((line, i) => (
            <Row key={`${line.timestamp}-${i}`} line={line} query={query} wrap={wrap} />
          ))}
        </ol>
      </div>
    )
  }

  return (
    <SpaceBetween size="s">
      <SpaceBetween direction="horizontal" size="s" alignItems="end">
        <FormField stretch label={t('viewer.searchLabel')}>
          <Input type="search" value={query} onChange={(e) => setQuery(e.detail.value)} placeholder={t('viewer.searchPlaceholder')} />
        </FormField>
        <Checkbox checked={wrap} onChange={(e) => setWrap(e.detail.checked)}>
          {t('viewer.wrap')}
        </Checkbox>
        {toolbar}
        <Button onClick={() => void copy()} disabled={lines.length === 0}>
          {t('viewer.copy')}
        </Button>
        <Button onClick={download} disabled={lines.length === 0}>
          {t('viewer.download')}
        </Button>
      </SpaceBetween>
      <Box color="text-body-secondary" variant="small">
        <span aria-live="polite">
          {t('viewer.lineCount', { count: lines.length })}
          {query.trim() && t('viewer.matches', { count: matches })}
          {truncated && t('viewer.truncated')}
        </span>
      </Box>
      {notice && (
        <Alert type="warning">
          <span role="status">{notice}</span>
        </Alert>
      )}
      {body}
      {!atEnd && lines.length > 0 && <Button onClick={goToEnd}>{t('viewer.jump')}</Button>}
    </SpaceBetween>
  )
}
