import type { ReactNode } from 'react'
import { LayoutFrame } from '@/components/layouts/layout-frame'
import { conversationViews } from './conversation-view-list'
import { ConnectedShellContext } from './workspace-shell-context'
import { useServerSetting } from '@/settings/server-setting'
import '@/styles/connected-workspace.css'

export function ConnectedWorkspaceShell({ children, header, sidebar }: { children: ReactNode; header: ReactNode; sidebar: ReactNode }) {
  // Settings > Appearance > Chat views: the chat offers only the views he chose.
  const chosen = useServerSetting('appearance.chat_views', ['context', 'thinking', 'logs'])
  const views = conversationViews.map(item => item.id).filter(id => chosen.includes(id))
  return <ConnectedShellContext.Provider value={{ views }}>
  <LayoutFrame variant="canvas" className="conker-workspace" sidebar={sidebar} header={header}>
    <div id="conker-workspace-document" tabIndex={-1} className="flex min-h-0 flex-1 flex-col outline-none">{children}</div>
  </LayoutFrame>
  </ConnectedShellContext.Provider>
}
