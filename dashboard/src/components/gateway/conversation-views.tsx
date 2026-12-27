import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import { conversationColumn } from '@/components/chat/composer'
import type { GatewayControlClient } from '@/lib/gateway/control'
import type { GatewayRuntimeClient, RuntimeSessionDetail, RuntimeThinking, RuntimeTurn } from '@/lib/gateway/runtime'
import type { GatewaySourcePrivacyState } from './source-privacy'
import { ContextSettingsPanel } from './context-settings-panel'
import { ContextSummaryPanel } from './context-summary-panel'
import { TurnUsageDisclosure } from './turn-usage-disclosure'
import type { ConversationView } from './conversation-view-list'
import { ViewCard } from './view-card'
import { formatTime } from '@/lib/date-format'

type Props = {
  view: ConversationView
  detail: RuntimeSessionDetail | null
  loading: boolean
  onRetry: () => void
  runtime: GatewayRuntimeClient
  sourcePrivacy: GatewaySourcePrivacyState
  control?: GatewayControlClient
  disabled: boolean
  onChanged: () => void
}

const pages: Record<ConversationView, { title: string; description: string }> = {
  context: { title: 'Context', description: 'What Conker keeps in mind in this chat.' },
  thinking: { title: 'Thinking', description: 'The steps behind each answer, newest first.' },
  logs: { title: 'Logs', description: 'Which model ran, how long it took and what it used.' },
}

/** A view of the open chat as a full page in the chat's own column, in place of the messages. */
export function ConversationPage({ view, detail, loading, onRetry, runtime, sourcePrivacy, control, disabled, onChanged }: Props) {
  const heading = useRef<HTMLHeadingElement>(null)
  // The page took the place of the messages, so reading starts at its title.
  useEffect(() => heading.current?.focus({ preventScroll: true }), [view])
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className={`${conversationColumn} space-y-5 pb-[max(2.5rem,var(--safe-bottom))] pt-8 [overflow-wrap:anywhere]`}>
        <div className="space-y-1">
          <h2 ref={heading} tabIndex={-1} className="text-2xl font-semibold outline-none">
            {pages[view].title}
          </h2>
          <p className="text-muted-foreground">{pages[view].description}</p>
        </div>
        {!detail ? (
          loading ? (
            <p role="status" className="text-muted-foreground">
              Loading this chat…
            </p>
          ) : (
            <div role="alert" className="space-y-3">
              <p>This chat’s records didn’t load.</p>
              <Button variant="outline" size="sm" onClick={onRetry}>
                Try again
              </Button>
            </div>
          )
        ) : view === 'context' ? (
          <ContextView detail={detail} control={control} disabled={disabled} onChanged={onChanged} />
        ) : view === 'thinking' ? (
          <ThinkingView detail={detail} />
        ) : (
          <LogsView detail={detail} runtime={runtime} sourcePrivacy={sourcePrivacy} />
        )}
      </div>
    </div>
  )
}

const time = (value: string) => formatTime(value, { hour: '2-digit', minute: '2-digit' })
const seconds = (turn: RuntimeTurn) => (turn.endedAt ? Math.max(0, Math.round((Date.parse(turn.endedAt) - Date.parse(turn.startedAt)) / 1000)) : null)
const label = (status: string) => status.replaceAll('_', ' ')
const sentence = (status: string) => label(status).replace(/^./, first => first.toUpperCase())
const newestFirst = (detail: RuntimeSessionDetail) => [...detail.turns].reverse()

function Fact({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="grid gap-1 py-3 first:pt-0 last:pb-0 sm:grid-cols-[9rem_1fr] sm:gap-4">
      <dt className="text-sm text-muted-foreground">{name}</dt>
      <dd>{children}</dd>
    </div>
  )
}

/** First what the AI is using, in words; then everything the owner can change about it. */
function ContextView({ detail, control, disabled, onChanged }: { detail: RuntimeSessionDetail } & Pick<Props, 'control' | 'disabled' | 'onChanged'>) {
  const { memory } = detail
  const [settingsRevision, setSettingsRevision] = useState(0)
  const editable = control && detail.status !== 'forgotten'
  return (
    <>
      <ViewCard title="At a glance">
        <dl className="divide-y">
          <Fact name="Messages">
            {detail.messages.length} in this chat, {detail.turns.length} {detail.turns.length === 1 ? 'answer' : 'answers'}
          </Fact>
          <Fact name="Summary">{detail.summary ? 'Conker keeps a summary of this chat' : 'No summary yet'}</Fact>
          <Fact name="Memory">
            <p>
              {!memory.configured
                ? 'Memory is not set up'
                : !memory.retrieval
                  ? 'On. Nothing was looked up for this chat yet'
                  : `${memory.retrieval.records} ${memory.retrieval.records === 1 ? 'memory' : 'memories'} used · ${label(memory.retrieval.status)}`}
            </p>
            {memory.notices.map((notice, index) => (
              <p key={index} className="text-sm text-muted-foreground">
                {notice}
              </p>
            ))}
            <Link to="/memory" className="text-sm underline underline-offset-4">
              Open memory
            </Link>
          </Fact>
        </dl>
      </ViewCard>
      {editable && <ContextSettingsPanel client={control.chatContext} sessionId={detail.id} disabled={disabled} onChanged={onChanged} onSaved={setSettingsRevision} />}
      {editable && <ContextSummaryPanel client={control.chatSummary} sessionId={detail.id} lastMessageId={detail.messages.at(-1)?.id ?? null} settingsRevision={settingsRevision} disabled={disabled} onChanged={onChanged} />}
    </>
  )
}

const thought = (row: RuntimeThinking | undefined) =>
  !row ? null : row.status === 'completed' ? row.result : row.status === 'queued' || row.status === 'running' ? 'Thinking…' : `Thinking ${label(row.status)}${row.detail ? `: ${row.detail}` : ''}`

function ThinkingView({ detail }: { detail: RuntimeSessionDetail }) {
  if (!detail.turns.length) return <p>No steps yet. Each answer’s steps appear here, with what Conker concluded when Think first is on.</p>
  return (
    <ol className="space-y-5" aria-label="Recorded steps">
      {newestFirst(detail).map(turn => {
        const note = thought(detail.thinking?.find(row => row.turnId === turn.id))
        const took = seconds(turn)
        return (
          <li key={turn.id} className="space-y-3 rounded-xl border bg-card p-5 text-card-foreground">
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
              <h3 className="text-base font-semibold">{turn.model || 'Model not recorded'}</h3>
              <p className="text-sm text-muted-foreground">
                {time(turn.startedAt)} · {sentence(turn.status)}
                {took !== null ? ` · ${took} s` : ''}
              </p>
            </div>
            {note ? <p className="whitespace-pre-line leading-7">{note}</p> : <p className="text-muted-foreground">No background thinking for this answer.</p>}
            {turn.acted && <p className="text-sm">Action recorded{turn.action ? ` · ${label(turn.action.state)}` : ''}</p>}
            {turn.detail && <p className="text-sm text-muted-foreground">{turn.detail}</p>}
          </li>
        )
      })}
    </ol>
  )
}

const LOGS_AT_ONCE = 8

function LogsView({ detail, runtime, sourcePrivacy }: { detail: RuntimeSessionDetail } & Pick<Props, 'runtime' | 'sourcePrivacy'>) {
  const [shown, setShown] = useState(LOGS_AT_ONCE)
  if (!detail.turns.length) return <p>No completed work yet.</p>
  return (
    <>
      {newestFirst(detail)
        .slice(0, shown)
        .map(turn => {
          const took = seconds(turn)
          return (
            <section key={turn.id} className="space-y-3 rounded-xl border bg-card p-5 text-card-foreground">
              <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                <h3 className="text-base font-semibold">{turn.model || 'Model not recorded'}</h3>
                <p className="text-sm text-muted-foreground">
                  {time(turn.startedAt)}
                  {took !== null ? ` · ${took} s` : ''}
                </p>
              </div>
              <p>
                {sentence(turn.status)} · {turn.provider ?? 'Provider unknown'}
                {turn.acted ? ' · action recorded' : ''}
              </p>
              {turn.detail && <p className="text-sm text-muted-foreground">{turn.detail}</p>}
              {detail.status !== 'forgotten' && (
                <TurnUsageDisclosure
                  client={runtime}
                  turnId={turn.id}
                  sessionId={detail.id}
                  sourcePrivacy={sourcePrivacy}
                  active
                  refreshKey={`${turn.status}:${turn.endedAt}:${detail.thinking?.find(row => row.turnId === turn.id)?.status ?? ''}`}
                />
              )}
            </section>
          )
        })}
      {detail.turns.length > shown && (
        <Button variant="outline" onClick={() => setShown(value => value + LOGS_AT_ONCE)}>
          Show earlier ({detail.turns.length - shown})
        </Button>
      )}
    </>
  )
}
