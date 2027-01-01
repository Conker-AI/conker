import type { ReactNode } from 'react'
import { ChatFeatureError } from '@/components/chat/chat-feature-error'

/** One raised block of a chat page: a plain title, what it is, then its content at reading size. */
export function ViewCard({ title, description, error, children }: { title: string; description?: string; error?: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="space-y-4 rounded-xl border bg-card p-5 text-card-foreground">
      <div className="space-y-1">
        <h3 className="text-base font-semibold">{title}</h3>
        {description && <p className="text-sm text-muted-foreground">{description}</p>}
      </div>
      {children}
      {error && <ChatFeatureError text={error} />}
    </section>
  )
}
