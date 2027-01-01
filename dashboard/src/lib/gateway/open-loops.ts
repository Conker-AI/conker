import { z } from 'zod'
import type { GatewayAuthClient } from './auth'
import { createPiClient, piData } from './pi-client'
import { GatewayError, gatewayError } from './transport'

const loop = z
  .object({
    id: z.string().regex(/^loop_[0-9a-f]{32}$/),
    sessionId: z.string(),
    sessionTitle: z.string(),
    messageId: z.string().nullable(),
    quote: z.string().nullable(),
    text: z.string(),
    promisedBy: z.enum(['owner', 'conker']),
    dueOn: z.string().nullable(),
    overdue: z.boolean(),
    state: z.enum(['open', 'done', 'dropped']),
    revision: z.number().int(),
    createdAt: z.number(),
    updatedAt: z.number(),
  })
  .strict()
/** What Pi's GET /open-loops sends: promises in visible chats, soonest due first and undated last. */
const loopPage = z.object({ today: z.string(), timeZone: z.string(), items: z.array(loop).max(100), nextAfter: z.string().nullable() }).strict()

export type OpenLoop = z.infer<typeof loop>
export type OpenLoopPage = z.infer<typeof loopPage>
export type OpenLoopFilter = 'open' | 'done' | 'dropped'
export type NewOpenLoop = { sessionId: string; text: string; promisedBy: 'owner' | 'conker'; dueOn: string | null }
const receipt = z.object({ loop }).strict()
const loopId = z.string().regex(/^loop_[0-9a-f]{32}$/)

/** Why a promise was not saved, in his words. Pi answers 403 when it is older than this screen. */
export function loopProblem(error: unknown): string {
  const status = error instanceof GatewayError ? error.status : undefined
  if (status === 403) return 'Your server can’t change promises from the app yet. It needs the next Conker update.'
  if (status === 404) return 'This promise or its chat is no longer there. Check again to see the current list.'
  if (status === 409) return 'This couldn’t be saved: the list changed, or it is full. Check again, then retry.'
  return gatewayError(error).message
}

export function createOpenLoopsClient(auth: Pick<GatewayAuthClient, 'request'>) {
  const pi = createPiClient(auth)
  return {
    async list(state: OpenLoopFilter, after?: string | null, signal?: AbortSignal): Promise<OpenLoopPage> {
      const query = { state, limit: 50, ...(after ? { after } : {}) }
      return piData(pi.GET('/open-loops', { params: { query }, signal }), loopPage)
    },
    async add(made: NewOpenLoop, signal?: AbortSignal): Promise<OpenLoop> {
      const body = { session_id: made.sessionId, text: made.text, promised_by: made.promisedBy, due_on: made.dueOn }
      return (await piData(pi.POST('/open-loops', { body, signal }), receipt)).loop
    },
    /** Marks a promise done, dropped or open again, at the revision the screen shows. */
    async setState(current: Pick<OpenLoop, 'id' | 'revision'>, state: OpenLoop['state'], signal?: AbortSignal): Promise<OpenLoop> {
      if (!loopId.safeParse(current.id).success) throw new GatewayError('validation')
      const next = (await piData(pi.POST('/open-loops/{loop_id}/state', { params: { path: { loop_id: current.id } }, body: { state, expected_revision: current.revision }, signal }), receipt)).loop
      if (next.id !== current.id) throw new GatewayError('invalid-response')
      return next
    },
  }
}

export type OpenLoopsClient = ReturnType<typeof createOpenLoopsClient>
