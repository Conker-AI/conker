import type { LucideIcon } from 'lucide-react'
import { Layers, Lightbulb, ListTree } from 'lucide-react'

/** Views of one conversation, each a full page of the chat. Each reads saved Pi records only. */
export type ConversationView = 'context' | 'thinking' | 'logs'
export const conversationViews: readonly { id: ConversationView; label: string; icon: LucideIcon }[] = [
  { id: 'context', label: 'Context', icon: Layers },
  { id: 'thinking', label: 'Thinking', icon: Lightbulb },
  { id: 'logs', label: 'Logs', icon: ListTree },
]

/** The view an address names (`&view=context`), or null for the conversation itself. */
export function conversationViewIn(search: string): ConversationView | null {
  const params = new URLSearchParams(search)
  const view = params.get('view')
  return params.get('session') ? (conversationViews.find(item => item.id === view)?.id ?? null) : null
}

/** The address of one view of a chat; null is the conversation. Being an address, the back button returns to the chat. */
export const conversationViewPath = (sessionId: string, view: ConversationView | null) => `/chat?session=${encodeURIComponent(sessionId)}${view ? `&view=${view}` : ''}`

/** The pages of an open chat, Chat first. A view the owner hid in Settings still shows while it is open. */
export const chatPages = (sessionId: string, chosen: readonly ConversationView[], open: ConversationView | null) => [
  { value: 'chat', label: 'Chat', to: conversationViewPath(sessionId, null) },
  ...conversationViews.filter(item => chosen.includes(item.id) || item.id === open).map(item => ({ value: item.id, label: item.label, to: conversationViewPath(sessionId, item.id) })),
]
