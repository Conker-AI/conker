import { useEffect, useRef, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeft } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { conversationColumn } from '@/components/chat/composer'
import { chatPagePath } from './chat-pages'

/** A full page of the open chat, in the chat's own column, in place of the messages. */
export function ChatPage({ sessionId, title, description, children }: { sessionId: string; title: string; description: string; children: ReactNode }) {
  const heading = useRef<HTMLHeadingElement>(null)
  // The page took the place of the messages, so reading starts at its title.
  useEffect(() => heading.current?.focus({ preventScroll: true }), [])
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className={`${conversationColumn} space-y-5 pb-[max(2.5rem,var(--safe-bottom))] pt-4 [overflow-wrap:anywhere]`}>
        <Button variant="ghost" size="sm" className="-ml-2" render={<Link to={chatPagePath(sessionId, null)} />}>
          <ArrowLeft />
          Back to chat
        </Button>
        <div className="space-y-1">
          <h2 ref={heading} tabIndex={-1} className="text-2xl font-semibold outline-none">
            {title}
          </h2>
          <p className="text-muted-foreground">{description}</p>
        </div>
        {children}
      </div>
    </div>
  )
}
