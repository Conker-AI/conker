import { useRef, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { Play } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { FormActions, OverlayBody, TaskDialogContent } from '@/components/design-system'
import type { GatewayControlClient } from '@/lib/gateway/control'
import type { GatewayRuntimeClient } from '@/lib/gateway/runtime'
import { requestId, TeamRunError } from '@/lib/gateway/team-runs'
import type { GatewayTeam } from '@/lib/gateway/teams'
import { gatewayError } from '@/lib/gateway/transport'
import { rememberTeamRun } from '@/lib/team-run-memory'
import { firstRole } from '@/lib/team-run-view'

const TITLE_LENGTH = 60
const TASK_LIMIT = 8000
/** The chat a run belongs to is named after the team and the task's first line. */
const chatTitle = (team: string, task: string) => `${team}: ${task.split('\n')[0]}`.slice(0, TITLE_LENGTH)

/** Gives a saved team one task. It makes the run and opens it; the owner then starts each role there. */
export function StartTeamRunDialog({ control, runtime, team, onClose, onStarted }: { control: GatewayControlClient; runtime: GatewayRuntimeClient; team: GatewayTeam; onClose: () => void; onStarted: (runId: string) => void }) {
  const [text, setText] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<{ text: string; needsModel: boolean } | null>(null)
  // A second press after a lost reply sends the same request in the same chat, so it never makes two runs.
  const sent = useRef<{ text: string; request: string } | null>(null)
  const chat = useRef<string | null>(null)
  const budget = team.definition.budget

  const start = async (event: FormEvent) => {
    event.preventDefault()
    const task = text.trim()
    if (!task || pending) return
    setPending(true)
    setError(null)
    if (sent.current?.text !== task) sent.current = { text: task, request: requestId('start') }
    try {
      chat.current ??= (await runtime.createSession(chatTitle(team.definition.name, task))).sessionId
      const run = await control.teamRuns.start(team, { request: sent.current.request, sessionId: chat.current, text: task })
      rememberTeamRun(run.id)
      onStarted(run.id)
    } catch (cause) {
      const code = cause instanceof TeamRunError ? cause.code : null
      setError({
        text: code === 'revision_conflict' ? 'This team changed since you opened it. Close it, open it again, then start.' : cause instanceof TeamRunError ? cause.message : gatewayError(cause).message,
        needsModel: code === 'models_required',
      })
      setPending(false)
    }
  }

  return (
    <Dialog open onOpenChange={open => !open && !pending && onClose()}>
      <TaskDialogContent title={`Give ${team.definition.name} a task`} description={`${firstRole(team.definition).name} goes first. You start each role yourself.`} showCloseButton={!pending}>
        <form onSubmit={start} className="flex min-h-0 flex-1 flex-col">
          <OverlayBody>
            <div className="space-y-2">
              <Label htmlFor="team-task">What should they do?</Label>
              <Textarea id="team-task" value={text} rows={5} maxLength={TASK_LIMIT} required disabled={pending} onChange={event => setText(event.target.value)} />
            </div>
            <p className="text-xs text-muted-foreground">
              The team stops at {budget.maxTokens.toLocaleString()} tokens{budget.maxCostCents ? ` or $${(budget.maxCostCents / 100).toFixed(2)}` : ''}. Conker checks that between answers, so the last answer can go a little over.
            </p>
            {error && (
              <p role="alert" className="text-sm text-destructive-foreground">
                {error.text}{' '}
                {error.needsModel && (
                  <Link className="underline underline-offset-4" to="/settings?group=models">
                    Open Models
                  </Link>
                )}
              </p>
            )}
          </OverlayBody>
          <FormActions inset>
            <Button type="button" variant="outline" disabled={pending} onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending || !text.trim()}>
              <Play />
              {pending ? 'Opening…' : 'Continue'}
            </Button>
          </FormActions>
        </form>
      </TaskDialogContent>
    </Dialog>
  )
}
