import { createContext, useContext } from 'react'
import type { ConversationView } from './conversation-view-list'

export const ConnectedShellContext = createContext<{
  /** The views Settings > Appearance > Chat views offers, in their fixed order. */
  views: readonly ConversationView[]
} | null>(null)

export function useConnectedShell() {
  return useContext(ConnectedShellContext)
}
