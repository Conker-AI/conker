/** Pages of an open chat. Each takes the place of the messages, so nothing is read in a box on top of them. */
export type ChatPageId = 'context' | 'details'

/** The page an address names (`&view=context`), or null for the conversation itself. */
export function chatPageIn(search: string): ChatPageId | null {
  const params = new URLSearchParams(search)
  const view = params.get('view')
  return params.get('session') && (view === 'context' || view === 'details') ? view : null
}

/** The address of a chat's page; null is the conversation. Being an address, the back button returns to the chat. */
export const chatPagePath = (sessionId: string, page: ChatPageId | null) => `/chat?session=${encodeURIComponent(sessionId)}${page ? `&view=${page}` : ''}`
