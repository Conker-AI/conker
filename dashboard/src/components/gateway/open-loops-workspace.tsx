import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Check, Plus, RefreshCw, RotateCcw, X } from 'lucide-react'
import { PageHeader, WorkspaceAction } from '@/components/design-system'
import { InlineError } from '@/components/resilience/inline-error'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { toastManager } from '@/components/ui/toast'
import { dueLabel } from '@/lib/due-date'
import { loopProblem, type OpenLoop, type OpenLoopFilter, type OpenLoopPage, type OpenLoopsClient } from '@/lib/gateway/open-loops'
import type { RuntimeSession } from '@/lib/gateway/runtime'
import { gatewayConversationLink } from './navigation'
import { AddOpenLoopDialog } from './open-loop-add'
import { GatewayPageFrame } from './page-frame'

const filters: { id: OpenLoopFilter; label: string }[] = [
  { id: 'open', label: 'Still open' },
  { id: 'done', label: 'Done' },
  { id: 'dropped', label: 'Dropped' },
]
const empty: Record<OpenLoopFilter, string> = { open: 'Nothing is waiting on a promise.', done: 'Nothing is marked done yet.', dropped: 'Nothing was dropped.' }
const moved: Record<OpenLoop['state'], string> = { open: 'Open again', done: 'Marked done', dropped: 'Dropped' }

function details(loop: OpenLoop) {
  const who = loop.promisedBy === 'owner' ? 'You promised' : 'Conker promised'
  return `${who} · ${loop.dueOn ? `due ${dueLabel(loop.dueOn)}` : 'no day set'}`
}

/** What was promised, by you and by Conker, across every chat. He adds them, marks them done or drops them; each change has an Undo. */
export function GatewayOpenLoops({ client, chats }: { client: OpenLoopsClient; chats: (signal?: AbortSignal) => Promise<RuntimeSession[]> }) {
  const [filter, setFilter] = useState<OpenLoopFilter>('open')
  const [page, setPage] = useState<OpenLoopPage | null>(null)
  const [failed, setFailed] = useState<{ error: unknown } | null>(null)
  const [loading, setLoading] = useState(true)
  const [round, setRound] = useState(0)
  const [more, setMore] = useState(false)
  const [adding, setAdding] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  useEffect(() => {
    const controller = new AbortController()
    client
      .list(filter, null, controller.signal)
      .then(next => {
        setPage(next)
        setFailed(null)
      })
      .catch(error => {
        if (!controller.signal.aborted) setFailed({ error })
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })
    return () => controller.abort()
  }, [client, filter, round])
  const reload = () => {
    setLoading(true)
    setRound(value => value + 1)
  }
  const change = async (loop: OpenLoop, state: OpenLoop['state'], undo = true) => {
    setBusy(loop.id)
    setProblem(null)
    try {
      const next = await client.setState(loop, state)
      toastManager.add({ type: 'success', title: moved[state], description: loop.text, timeout: 6000, actionProps: undo ? { children: 'Undo', onClick: () => void change(next, loop.state, false) } : undefined })
      reload()
    } catch (error) {
      setProblem(loopProblem(error))
    } finally {
      setBusy(null)
    }
  }
  const added = () => {
    setAdding(false)
    toastManager.add({ type: 'success', title: 'Promise added', timeout: 4000 })
    if (filter === 'open') reload()
    else pick('open')
  }
  const pick = (next: OpenLoopFilter) => {
    setProblem(null)
    setFilter(next)
    setPage(null)
    setFailed(null)
    setLoading(true)
  }
  const showMore = () => {
    if (!page?.nextAfter) return
    setMore(true)
    client
      .list(filter, page.nextAfter)
      .then(next => {
        setPage({ ...next, items: [...page.items, ...next.items] })
        setFailed(null)
      })
      .catch(error => setFailed({ error }))
      .finally(() => setMore(false))
  }

  return (
    <>
      <GatewayPageFrame>
        <div className="mx-auto flex w-full max-w-4xl min-w-0 flex-col gap-5">
          <PageHeader
            actionsOnly
            title="Open loops"
            actions={
              <>
                <WorkspaceAction iconOnly aria-label="Check again" title="Check again" disabled={loading} onClick={reload}>
                  <RefreshCw className={loading ? 'animate-spin motion-reduce:animate-none' : undefined} />
                </WorkspaceAction>
                <WorkspaceAction keepVisible onClick={() => setAdding(true)}>
                  <Plus />
                  Add a promise
                </WorkspaceAction>
              </>
            }
          />
          <p className="text-sm text-muted-foreground">Things you or Conker said you would do, from all your chats. Mark one done when it’s finished, or drop it if it no longer matters.</p>
          <div role="group" aria-label="Show" className="flex flex-wrap gap-2">
            {filters.map(item => (
              <Button key={item.id} type="button" size="sm" variant={filter === item.id ? 'secondary' : 'outline'} aria-pressed={filter === item.id} onClick={() => pick(item.id)}>
                {item.label}
              </Button>
            ))}
          </div>
          {problem && (
            <p role="alert" className="text-sm text-destructive-foreground">
              {problem}
            </p>
          )}
          {failed && !page && <InlineError error={failed.error} title="This didn’t load" onRetry={reload} />}
          {!page && !failed && (
            <div className="space-y-3" role="status" aria-label="Loading">
              <Skeleton className="h-16 w-full" />
              <Skeleton className="h-16 w-full" />
            </div>
          )}
          {page && (
            <>
              {failed && (
                <p role="alert" className="text-sm text-destructive-foreground">
                  Couldn’t update this. It shows the last result.
                </p>
              )}
              {page.items.length === 0 && <p className="rounded-xl border px-4 py-4 text-sm text-muted-foreground">{empty[filter]}</p>}
              <ul className="flex flex-col gap-2">
                {page.items.map(loop => (
                  <li key={loop.id} className="flex flex-col gap-3 rounded-xl border px-4 py-3 sm:flex-row sm:items-center">
                    <div className="min-w-0 flex-1 space-y-1">
                      <p className="min-w-0 text-sm">{loop.text}</p>
                      <p className="text-xs text-muted-foreground">
                        {details(loop)}
                        {loop.overdue && (
                          <>
                            {' '}
                            · <span className="font-medium text-destructive-foreground">Overdue</span>
                          </>
                        )}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        In{' '}
                        <Link to={gatewayConversationLink(loop.sessionId, loop.messageId ?? undefined)} className="underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">
                          {loop.sessionTitle || 'a chat'}
                        </Link>
                      </p>
                    </div>
                    <div className="flex shrink-0 gap-2">
                      {loop.state === 'open' ? (
                        <>
                          <Button type="button" size="sm" variant="outline" aria-label={`Done: ${loop.text}`} disabled={busy !== null} onClick={() => void change(loop, 'done')}>
                            <Check />
                            Done
                          </Button>
                          <Button type="button" size="sm" variant="ghost" aria-label={`Drop: ${loop.text}`} disabled={busy !== null} onClick={() => void change(loop, 'dropped')}>
                            <X />
                            Drop
                          </Button>
                        </>
                      ) : (
                        <Button type="button" size="sm" variant="outline" aria-label={`Open again: ${loop.text}`} disabled={busy !== null} onClick={() => void change(loop, 'open')}>
                          <RotateCcw />
                          Open again
                        </Button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
              {page.nextAfter && (
                <Button type="button" variant="outline" className="self-start" disabled={more} onClick={showMore}>
                  {more ? 'Loading…' : 'Show more'}
                </Button>
              )}
            </>
          )}
        </div>
      </GatewayPageFrame>
      {adding && <AddOpenLoopDialog client={client} chats={chats} onClose={() => setAdding(false)} onAdded={added} />}
    </>
  )
}
