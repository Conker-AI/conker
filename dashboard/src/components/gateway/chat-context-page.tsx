import { useState } from 'react'
import type { GatewayControlClient } from '@/lib/gateway/control'
import type { RuntimeTurn } from '@/lib/gateway/runtime'
import { ChatPage } from './chat-page'
import { ContextMemoryLine } from './context-memory-line'
import { ContextSettingsPanel } from './context-settings-panel'
import { ContextSummaryPanel } from './context-summary-panel'

type Props = {
  control: GatewayControlClient
  sessionId: string
  /** The chat's newest message: a new chat continues from it. */
  lastMessageId: string | null
  turns: readonly RuntimeTurn[]
  disabled: boolean
  /** Reloads the chat after a change. */
  onChanged: () => void
}

/** Everything the owner can change about what the AI keeps in mind in this chat. */
export function ChatContextPage({ control, sessionId, lastMessageId, turns, disabled, onChanged }: Props) {
  const [settingsRevision, setSettingsRevision] = useState(0)
  return (
    <ChatPage sessionId={sessionId} title="Context" description="What the AI keeps in mind in this chat.">
      <ContextMemoryLine turns={turns} />
      <ContextSettingsPanel client={control.chatContext} sessionId={sessionId} disabled={disabled} onChanged={onChanged} onSaved={setSettingsRevision} />
      <ContextSummaryPanel client={control.chatSummary} sessionId={sessionId} lastMessageId={lastMessageId} settingsRevision={settingsRevision} disabled={disabled} onChanged={onChanged} />
    </ChatPage>
  )
}
