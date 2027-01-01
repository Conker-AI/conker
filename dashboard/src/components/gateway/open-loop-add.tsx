import { useEffect, useState, type FormEvent } from 'react'
import { Plus } from 'lucide-react'
import { SearchableSelect } from '@/app/activity/searchable-select'
import { FormActions, OverlayBody, TaskDialogContent } from '@/components/design-system'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { loopProblem, type OpenLoop, type OpenLoopsClient } from '@/lib/gateway/open-loops'
import type { RuntimeSession } from '@/lib/gateway/runtime'

const TEXT_LIMIT = 500
const makers = [
  { id: 'owner', label: 'I did' },
  { id: 'conker', label: 'Conker did' },
] as const

/** Files one promise by hand. Each promise belongs to a chat, so the form asks which one (the newest to start with). */
export function AddOpenLoopDialog({ client, chats, onClose, onAdded }: { client: OpenLoopsClient; chats: (signal?: AbortSignal) => Promise<RuntimeSession[]>; onClose: () => void; onAdded: (loop: OpenLoop) => void }) {
  const [text, setText] = useState('')
  const [by, setBy] = useState<'owner' | 'conker'>('owner')
  const [due, setDue] = useState('')
  const [open, setOpen] = useState<RuntimeSession[] | null>(null)
  const [chat, setChat] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    const controller = new AbortController()
    chats(controller.signal)
      .then(all => {
        const usable = all.filter(item => item.status === 'open').sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        setOpen(usable)
        setChat(usable[0]?.id ?? '')
      })
      .catch(() => {
        if (controller.signal.aborted) return
        setOpen([])
        setError('Your chats didn’t load, so this can’t be saved yet. Close this and try again.')
      })
    return () => controller.abort()
  }, [chats])

  const save = async (event: FormEvent) => {
    event.preventDefault()
    if (!text.trim() || !chat || pending) return
    setPending(true)
    setError(null)
    try {
      onAdded(await client.add({ sessionId: chat, text: text.trim(), promisedBy: by, dueOn: due || null }))
    } catch (cause) {
      setError(loopProblem(cause))
      setPending(false)
    }
  }

  return (
    <Dialog open onOpenChange={next => !next && !pending && onClose()}>
      <TaskDialogContent title="Add a promise" description="Conker keeps it on this list until you mark it done." showCloseButton={!pending}>
        <form onSubmit={save} className="flex min-h-0 flex-1 flex-col">
          <OverlayBody>
            <div className="space-y-5">
              <div className="space-y-2">
                <Label htmlFor="loop-text">What was promised?</Label>
                <Textarea id="loop-text" autoFocus required rows={2} maxLength={TEXT_LIMIT} value={text} onChange={event => setText(event.target.value)} placeholder="Send Maya the invoice" />
              </div>
              <div className="space-y-2">
                <p id="loop-by" className="text-sm font-medium">
                  Who promised it?
                </p>
                <div role="group" aria-labelledby="loop-by" className="flex gap-2">
                  {makers.map(item => (
                    <Button key={item.id} type="button" size="sm" variant={by === item.id ? 'secondary' : 'outline'} aria-pressed={by === item.id} onClick={() => setBy(item.id)}>
                      {item.label}
                    </Button>
                  ))}
                </div>
              </div>
              <div className="space-y-2">
                <Label htmlFor="loop-due" className="flex">
                  By when? (optional)
                </Label>
                <Input id="loop-due" type="date" className="w-44" value={due} onChange={event => setDue(event.target.value)} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="loop-chat">Chat it belongs to</Label>
                {open?.length === 0 && !error ? (
                  <p className="text-sm text-muted-foreground">You have no chats yet. Start one first, then add the promise.</p>
                ) : (
                  <SearchableSelect id="loop-chat" label="Chats" value={chat} options={(open ?? []).map(item => ({ value: item.id, label: item.title || 'Untitled chat' }))} onChange={setChat} disabled={pending || !open?.length} />
                )}
              </div>
            </div>
          </OverlayBody>
          <FormActions
            inset
            description={
              error && (
                <span role="alert" className="text-destructive-foreground">
                  {error}
                </span>
              )
            }
          >
            <Button type="button" variant="outline" disabled={pending} onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending || !text.trim() || !chat}>
              <Plus />
              {pending ? 'Adding…' : 'Add promise'}
            </Button>
          </FormActions>
        </form>
      </TaskDialogContent>
    </Dialog>
  )
}
