import type { ReactNode } from 'react'
import { LayoutFrame } from '@/components/layouts/layout-frame'
import '@/styles/connected-workspace.css'

export function ConnectedWorkspaceShell({ children, header, sidebar }: { children: ReactNode; header: ReactNode; sidebar: ReactNode }) {
  return (
    <LayoutFrame variant="canvas" className="conker-workspace" sidebar={sidebar} header={header}>
      <div id="conker-workspace-document" tabIndex={-1} className="flex min-h-0 flex-1 flex-col outline-none">
        {children}
      </div>
    </LayoutFrame>
  )
}
