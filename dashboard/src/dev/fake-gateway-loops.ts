/** Development-only open loops: a few promises, his and Conker's, one overdue and one done. Adding one and marking one last until the page reloads. */
type LoopState = 'open' | 'done' | 'dropped'
type Json = Record<string, unknown>
type Request = { body?: Json; query?: Record<string, string | number | boolean | readonly string[]> }

const pad = (value: number) => String(value).padStart(2, '0')
const day = (offset: number) => {
  const date = new Date(Date.now() + offset * 86_400_000)
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}
const SEED: [string, 'owner' | 'conker', number | null, LoopState, string][] = [
  ['Send Maya the invoice', 'owner', -2, 'open', 'Plan my week'],
  ['Check the train times for the tournament', 'conker', 1, 'open', 'Plan my week'],
  ['Book the dentist before the school trip', 'owner', 6, 'open', 'Study group'],
  ['Find a training partner for Thursdays', 'conker', null, 'open', 'Judo'],
  ['Return the library books', 'owner', -5, 'done', 'Study group'],
]

const loops = SEED.map(([text, by, due, state, title], index) => ({
  id: `loop_${String(index + 1).repeat(32)}`,
  sessionId: `ses_${String((index % 3) + 1).repeat(16)}`,
  sessionTitle: title,
  messageId: null as string | null,
  quote: null as string | null,
  text,
  promisedBy: by,
  dueOn: due === null ? null : day(due),
  overdue: state === 'open' && due !== null && due < 0,
  state,
  revision: 1,
  createdAt: Date.now() / 1000 - 86_400 * (index + 1),
  updatedAt: Date.now() / 1000 - 3600 * (index + 1),
}))

export function fakeOpenLoops(path: string, method: string, options: Request): Json | undefined {
  const base = '/api/control/pi/open-loops'
  if (path === base && method === 'GET') {
    const state = String(options.query?.state ?? 'open')
    return { today: day(0), timeZone: 'Europe/London', items: loops.filter(item => state === 'all' || item.state === state).sort((a, b) => (a.dueOn ?? '9999').localeCompare(b.dueOn ?? '9999')), nextAfter: null }
  }
  if (method !== 'POST') return undefined
  const at = Date.now() / 1000
  if (path === base) {
    const body = options.body as { session_id: string; text: string; promised_by: 'owner' | 'conker'; due_on: string | null }
    const made = {
      ...loops[0],
      id: `loop_${crypto.randomUUID().replaceAll('-', '')}`,
      sessionId: body.session_id,
      sessionTitle: 'This chat',
      text: body.text,
      promisedBy: body.promised_by,
      dueOn: body.due_on,
      overdue: !!body.due_on && body.due_on < day(0),
      state: 'open' as const,
      revision: 1,
      createdAt: at,
      updatedAt: at,
    }
    loops.unshift(made)
    return { loop: made }
  }
  const index = loops.findIndex(item => path === `${base}/${item.id}/state`)
  if (index < 0) return undefined
  const state = options.body?.state as LoopState
  loops[index] = { ...loops[index], state, overdue: state === 'open' && !!loops[index].dueOn && loops[index].dueOn < day(0), revision: loops[index].revision + 1, updatedAt: at }
  return { loop: loops[index] }
}
