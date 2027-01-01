import { Link } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import { InlineDetails } from '@/components/design-system/overlays'
import { formatTime } from '@/lib/date-format'
import type { GatewayRuntimeClient, RuntimeSessionDetail, RuntimeTurn } from '@/lib/gateway/runtime'
import { ModelRoutingEvidence, TurnFailureGuidance } from './model-routing-evidence'
import { memoryRetrievalSummary } from './plain-status'
import type { GatewaySourcePrivacyState } from './source-privacy'
import { TurnUsageDisclosure } from './turn-usage-disclosure'

type Props = {
  current: RuntimeSessionDetail
  client: GatewayRuntimeClient
  privacy: GatewaySourcePrivacyState
  /** False while the chat is off screen: no usage is read then. */
  active: boolean
  /** True while a send or a resume runs. */
  busy: boolean
  /** Turns the chat already explains in place, so their guidance is not repeated here. */
  explained: readonly string[]
  onResume: (turnId: string) => void
  onClose: () => void
}

const words = (value: string) => value.replaceAll('_', ' ')

/** "14:02 · Claude Sonnet · 12 s": when the answer started, what wrote it and how long it took. */
function headline(turn: RuntimeTurn): string {
  const took = turn.endedAt ? Math.max(0, Math.round((Date.parse(turn.endedAt) - Date.parse(turn.startedAt)) / 1000)) : null
  return [formatTime(turn.startedAt, { hour: '2-digit', minute: '2-digit' }), turn.model || 'Model not recorded', took === null ? null : `${took} s`].filter(Boolean).join(' · ')
}

function TurnMemory({ memory }: { memory: RuntimeTurn['memory'] }) {
  const { retrieval, notices } = memory
  if (!retrieval) return null
  return (
    <details>
      <summary className="cursor-pointer rounded-sm focus-visible:outline-2 focus-visible:outline-ring">{memoryRetrievalSummary(retrieval)}</summary>
      <div className="space-y-1 py-2">
        <p>
          {retrieval.records} records supplied
          {retrieval.mode ? ` · ${retrieval.mode}` : ''}
        </p>
        {retrieval.reranking && (
          <p>
            Relevance ranking: {words(retrieval.reranking.status)}
            {retrieval.reranking.model ? ` · ${retrieval.reranking.model}` : ''}
          </p>
        )}
        {notices.map((notice, index) => (
          <p key={index}>{notice}</p>
        ))}
      </div>
    </details>
  )
}

/** How each answer was made: model, time, tokens, cost, memory and errors. Opened from the chat's "..." menu, newest first. */
export function ChatDetails({ current, client, privacy, active, busy, explained, onResume, onClose }: Props) {
  const turns = [...current.turns].reverse()
  return (
    <InlineDetails title="Details" description="How each answer in this chat was made, newest first." onClose={onClose}>
      <div className="max-h-[45dvh] min-h-0 overflow-y-auto px-4 py-3">
        {turns.length === 0 && <p className="text-sm text-muted-foreground">No answers yet.</p>}
        <ul className="space-y-4">
          {turns.map(turn => (
            <li key={turn.id} className="space-y-1 text-xs text-muted-foreground">
              <p className="break-words text-sm font-medium text-foreground">{headline(turn)}</p>
              <p className="break-words">{[words(turn.status), turn.provider].filter(Boolean).join(' · ')}</p>
              {turn.approvalRequestId && turn.status === 'awaiting_approval' && (
                <Button variant="outline" size="sm" render={<Link to={`/inbox?request=${encodeURIComponent(turn.approvalRequestId)}`} />}>
                  Review action
                </Button>
              )}
              {['awaiting_approval', 'acted_no_reply'].includes(turn.status) && (
                <Button variant="outline" size="sm" disabled={busy} onClick={() => onResume(turn.id)}>
                  {turn.status === 'acted_no_reply' ? 'Ask only for the reply' : 'Continue after approval'}
                </Button>
              )}
              {!explained.includes(turn.id) && <TurnFailureGuidance status={turn.status} detail={turn.detail} hasAction={Boolean(turn.action)} />}
              <ModelRoutingEvidence detail={turn.detail} />
              <TurnUsageDisclosure
                client={client}
                turnId={turn.id}
                sessionId={current.id}
                sourcePrivacy={privacy}
                active={active}
                refreshKey={`${turn.status}:${turn.endedAt}:${current.thinking?.find(row => row.turnId === turn.id)?.status ?? ''}`}
              />
              <TurnMemory memory={turn.memory} />
              {turn.action && <p>Action: {words(turn.action.state)}</p>}
            </li>
          ))}
        </ul>
      </div>
    </InlineDetails>
  )
}
