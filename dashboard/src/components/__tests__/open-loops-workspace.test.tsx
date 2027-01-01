import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { GatewayOpenLoops } from '@/components/gateway/open-loops-workspace'
import { toastManager } from '@/components/ui/toast'
import type { OpenLoop, OpenLoopPage, OpenLoopsClient } from '@/lib/gateway/open-loops'
import type { RuntimeSession } from '@/lib/gateway/runtime'
import { GatewayError } from '@/lib/gateway/transport'

vi.mock('@/components/ui/toast', () => ({ toastManager: { add: vi.fn() } }))
const toast = vi.mocked(toastManager.add)

afterEach(() => {
  cleanup()
  toast.mockClear()
})

const loop = (over: Partial<OpenLoop> = {}): OpenLoop => ({
  id: `loop_${'0'.repeat(32)}`,
  sessionId: 'sess_1',
  sessionTitle: 'Taxes',
  messageId: 'msg_1',
  quote: null,
  text: 'Send the form to the accountant',
  promisedBy: 'owner',
  dueOn: null,
  overdue: false,
  state: 'open',
  revision: 1,
  createdAt: 1,
  updatedAt: 1,
  ...over,
})
const page = (items: OpenLoop[], nextAfter: string | null = null): OpenLoopPage => ({ today: '2026-11-23', timeZone: 'UTC', items, nextAfter })

type List = OpenLoopsClient['list']
const session = (over: Partial<RuntimeSession> = {}): RuntimeSession => ({ id: 'sess_1', parentId: null, title: 'Taxes', status: 'open', createdAt: '2026-11-01T10:00:00Z', closedAt: null, summary: null, ...over })
function show(list: List, writes: Partial<OpenLoopsClient> = {}, chats: () => Promise<RuntimeSession[]> = async () => [session()]) {
  render(
    <MemoryRouter>
      <GatewayOpenLoops client={{ list, ...writes } as OpenLoopsClient} chats={chats} />
    </MemoryRouter>,
  )
}
const checkAgain = () => screen.getByRole('button', { name: 'Check again' }) as HTMLButtonElement

describe('GatewayOpenLoops', () => {
  it('shows a loading state while the first read is under way, and the refresh button is off', async () => {
    let resolve: (value: OpenLoopPage) => void = () => undefined
    show(vi.fn().mockReturnValue(new Promise<OpenLoopPage>(done => (resolve = done))))
    expect(screen.getByRole('status', { name: 'Loading' })).not.toBeNull()
    expect(checkAgain().disabled).toBe(true)
    await act(async () => resolve(page([])))
    expect(screen.queryByRole('status', { name: 'Loading' })).toBeNull()
    expect(checkAgain().disabled).toBe(false)
  })

  it('explains the page without typed commands', async () => {
    show(vi.fn().mockResolvedValue(page([])))
    await screen.findByText('Nothing is waiting on a promise.')
    expect(screen.getByRole('heading', { name: 'Open loops' })).not.toBeNull()
    expect(screen.getByText(/Mark one done when it’s finished/)).not.toBeNull()
    expect(screen.queryByText(/conker loops/)).toBeNull()
  })

  it('reads the open ones first and marks "Still open" as the pressed filter', async () => {
    const list = vi.fn().mockResolvedValue(page([]))
    show(list)
    await screen.findByText('Nothing is waiting on a promise.')
    expect(list).toHaveBeenCalledWith('open', null, expect.any(AbortSignal))
    const group = screen.getByRole('group', { name: 'Show' })
    expect(within(group).getByRole('button', { name: 'Still open' }).getAttribute('aria-pressed')).toBe('true')
    expect(within(group).getByRole('button', { name: 'Done' }).getAttribute('aria-pressed')).toBe('false')
  })

  it('lists each promise with who made it, the day, and a link to the message in its chat', async () => {
    show(vi.fn().mockResolvedValue(page([loop({ dueOn: '2026-12-01' }), loop({ id: `loop_${'1'.repeat(32)}`, text: 'Book the venue', promisedBy: 'conker', dueOn: null, sessionId: 'sess_2', messageId: null, sessionTitle: '' })])))
    const rows = await screen.findAllByRole('listitem')
    expect(rows).toHaveLength(2)
    const due = new Date('2026-12-01T12:00:00').toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })
    expect(within(rows[0]).getByText('Send the form to the accountant')).not.toBeNull()
    expect(within(rows[0]).getByText(`You promised · due ${due}`)).not.toBeNull()
    expect(within(rows[0]).getByRole('link', { name: 'Taxes' }).getAttribute('href')).toBe('/chat?session=sess_1&message=msg_1')
    expect(within(rows[1]).getByText('Conker promised · no day set')).not.toBeNull()
    expect(within(rows[1]).getByRole('link', { name: 'a chat' }).getAttribute('href')).toBe('/chat?session=sess_2')
  })

  it('marks an overdue promise, and only that one', async () => {
    show(vi.fn().mockResolvedValue(page([loop({ overdue: true, dueOn: '2026-11-01' }), loop({ id: `loop_${'2'.repeat(32)}`, text: 'Later one' })])))
    const rows = await screen.findAllByRole('listitem')
    expect(within(rows[0]).getByText('Overdue')).not.toBeNull()
    expect(within(rows[1]).queryByText('Overdue')).toBeNull()
  })

  it('switches to Done, reads that list and says when nothing is done yet', async () => {
    const list = vi
      .fn()
      .mockResolvedValueOnce(page([loop()]))
      .mockResolvedValueOnce(page([]))
    show(list)
    await screen.findByText('Send the form to the accountant')
    fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    expect(screen.queryByText('Send the form to the accountant')).toBeNull()
    expect(screen.getByRole('status', { name: 'Loading' })).not.toBeNull()
    await screen.findByText('Nothing is marked done yet.')
    expect(list).toHaveBeenLastCalledWith('done', null, expect.any(AbortSignal))
    expect(screen.getByRole('button', { name: 'Done' }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByRole('button', { name: 'Still open' }).getAttribute('aria-pressed')).toBe('false')
  })

  it('reads again on Check again', async () => {
    const list = vi
      .fn()
      .mockResolvedValueOnce(page([]))
      .mockResolvedValueOnce(page([loop({ text: 'New promise' })]))
    show(list)
    await screen.findByText('Nothing is waiting on a promise.')
    fireEvent.click(checkAgain())
    expect(checkAgain().disabled).toBe(true)
    await screen.findByText('New promise')
    expect(list).toHaveBeenCalledTimes(2)
  })

  it('shows a failed first read as an error with a way to try again, then the list', async () => {
    const list = vi
      .fn()
      .mockRejectedValueOnce(new GatewayError('network'))
      .mockResolvedValueOnce(page([loop()]))
    show(list)
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('This didn’t load')
    expect(screen.queryByRole('status', { name: 'Loading' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await screen.findByText('Send the form to the accountant')
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('offers Show more when there is another page, and adds its promises below the first', async () => {
    const list = vi
      .fn()
      .mockResolvedValueOnce(page([loop()], 'cursor_1'))
      .mockResolvedValueOnce(page([loop({ id: `loop_${'3'.repeat(32)}`, text: 'Second page promise' })]))
    show(list)
    await screen.findByText('Send the form to the accountant')
    fireEvent.click(screen.getByRole('button', { name: 'Show more' }))
    await screen.findByText('Second page promise')
    expect(list).toHaveBeenLastCalledWith('open', 'cursor_1')
    expect(screen.getAllByRole('listitem')).toHaveLength(2)
    expect(screen.queryByRole('button', { name: 'Show more' })).toBeNull()
  })

  it('shows Loading… on the button while the next page is read', async () => {
    let resolve: (value: OpenLoopPage) => void = () => undefined
    const list = vi
      .fn()
      .mockResolvedValueOnce(page([loop()], 'cursor_1'))
      .mockReturnValueOnce(new Promise<OpenLoopPage>(done => (resolve = done)))
    show(list)
    await screen.findByText('Send the form to the accountant')
    fireEvent.click(screen.getByRole('button', { name: 'Show more' }))
    const busy = screen.getByRole('button', { name: 'Loading…' }) as HTMLButtonElement
    expect(busy.disabled).toBe(true)
    await act(async () => resolve(page([])))
    expect(screen.queryByRole('button', { name: 'Loading…' })).toBeNull()
  })

  it('keeps the last result and says so when a later page cannot be read', async () => {
    const list = vi
      .fn()
      .mockResolvedValueOnce(page([loop()], 'cursor_1'))
      .mockRejectedValueOnce(new GatewayError('network'))
    show(list)
    await screen.findByText('Send the form to the accountant')
    fireEvent.click(screen.getByRole('button', { name: 'Show more' }))
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toBe('Couldn’t update this. It shows the last result.')
    expect(screen.getByText('Send the form to the accountant')).not.toBeNull()
    expect(screen.getByRole('button', { name: 'Show more' })).not.toBeNull()
  })

  it('does not ask for more when there is no next page', async () => {
    const list = vi.fn().mockResolvedValue(page([loop()]))
    show(list)
    await screen.findByText('Send the form to the accountant')
    expect(screen.queryByRole('button', { name: 'Show more' })).toBeNull()
    expect(list).toHaveBeenCalledTimes(1)
  })

  it('drops an answer that arrives after the list was left, without an error', async () => {
    let reject: (error: unknown) => void = () => undefined
    const list = vi
      .fn()
      .mockReturnValueOnce(new Promise<OpenLoopPage>((_, fail) => (reject = fail)))
      .mockResolvedValueOnce(page([]))
    show(list)
    fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    await act(async () => reject(new GatewayError('aborted')))
    await screen.findByText('Nothing is marked done yet.')
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
  })
})

describe('changing a promise', () => {
  const lastUndo = () => (toast.mock.calls.at(-1)?.[0] as { actionProps?: { onClick: () => void } }).actionProps

  it('marks one done, reads the list again, and Undo puts it back at the new revision', async () => {
    const list = vi.fn().mockResolvedValue(page([loop()]))
    const setState = vi.fn(async (_: Pick<OpenLoop, 'id' | 'revision'>, state: OpenLoop['state']) => loop({ state, revision: 2 }))
    show(list, { setState })
    fireEvent.click(await screen.findByRole('button', { name: 'Done: Send the form to the accountant' }))
    await waitFor(() => expect(list).toHaveBeenCalledTimes(2))
    expect(setState).toHaveBeenCalledWith(loop(), 'done')
    expect(toast.mock.calls[0][0]).toMatchObject({ title: 'Marked done', description: 'Send the form to the accountant' })
    await act(async () => lastUndo()?.onClick())
    expect(setState).toHaveBeenLastCalledWith(loop({ state: 'done', revision: 2 }), 'open')
    expect(lastUndo()).toBeUndefined()
  })

  it('drops one, and opens a finished one again', async () => {
    const setState = vi.fn(async (_: Pick<OpenLoop, 'id' | 'revision'>, state: OpenLoop['state']) => loop({ state }))
    const list = vi.fn(async (state: string) => page([loop({ state: state as OpenLoop['state'] })]))
    show(list as never, { setState })
    fireEvent.click(await screen.findByRole('button', { name: 'Drop: Send the form to the accountant' }))
    await waitFor(() => expect(setState).toHaveBeenCalledWith(loop(), 'dropped'))
    fireEvent.click(screen.getByRole('button', { name: 'Dropped' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Open again: Send the form to the accountant' }))
    await waitFor(() => expect(setState).toHaveBeenLastCalledWith(loop({ state: 'dropped' }), 'open'))
  })

  it('says why a change was not saved, and never says it was', async () => {
    show(vi.fn().mockResolvedValue(page([loop()])), { setState: vi.fn().mockRejectedValue(new GatewayError('upstream-denied', 403)) })
    fireEvent.click(await screen.findByRole('button', { name: 'Done: Send the form to the accountant' }))
    expect((await screen.findByRole('alert')).textContent).toContain('needs the next Conker update')
    expect(toast).not.toHaveBeenCalled()
  })
})

describe('adding a promise', () => {
  const open = () => fireEvent.click(screen.getByRole('button', { name: 'Add a promise' }))
  const submit = () => screen.getByRole('button', { name: 'Add promise' }) as HTMLButtonElement
  const write = (text: string) => fireEvent.change(screen.getByLabelText('What was promised?'), { target: { value: text } })

  it('files it in the newest open chat, then shows the open list again', async () => {
    const list = vi.fn().mockResolvedValue(page([]))
    const add = vi.fn().mockResolvedValue(loop())
    show(list, { add }, async () => [session(), session({ id: 'sess_2', title: '', createdAt: '2026-11-20T10:00:00Z' }), session({ id: 'sess_3', status: 'closed', createdAt: '2026-11-22T10:00:00Z' })])
    await screen.findByText('Nothing is waiting on a promise.')
    open()
    await screen.findByText('Untitled chat')
    expect(submit().disabled).toBe(true)
    write('  Call Maya ')
    fireEvent.click(screen.getByRole('button', { name: 'Conker did' }))
    fireEvent.change(screen.getByLabelText('By when? (optional)'), { target: { value: '2026-12-01' } })
    fireEvent.click(submit())
    await waitFor(() => expect(list).toHaveBeenCalledTimes(2))
    expect(add).toHaveBeenCalledWith({ sessionId: 'sess_2', text: 'Call Maya', promisedBy: 'conker', dueOn: '2026-12-01' })
    expect(screen.queryByLabelText('What was promised?')).toBeNull()
  })

  it('goes back to Still open when added from another list', async () => {
    const list = vi.fn().mockResolvedValue(page([]))
    show(list, { add: vi.fn().mockResolvedValue(loop()) })
    fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    await screen.findByText('Nothing is marked done yet.')
    open()
    await screen.findByText('Taxes')
    write('Call Maya')
    fireEvent.click(submit())
    await waitFor(() => expect(list).toHaveBeenLastCalledWith('open', null, expect.any(AbortSignal)))
  })

  it('keeps what was written when saving fails, and closes on Cancel', async () => {
    show(vi.fn().mockResolvedValue(page([])), { add: vi.fn().mockRejectedValue(new GatewayError('http', 409)) })
    open()
    await screen.findByText('Taxes')
    write('Call Maya')
    fireEvent.click(screen.getByRole('button', { name: 'I did' }))
    fireEvent.click(submit())
    expect((await screen.findByRole('alert')).textContent).toContain('This couldn’t be saved')
    expect((screen.getByLabelText('What was promised?') as HTMLTextAreaElement).value).toBe('Call Maya')
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByLabelText('What was promised?')).toBeNull())
  })

  it('asks for a chat first when there is none, and says so when chats do not load', async () => {
    show(vi.fn().mockResolvedValue(page([])), {}, async () => [])
    open()
    expect(await screen.findByText(/You have no chats yet/)).not.toBeNull()
    cleanup()
    show(vi.fn().mockResolvedValue(page([])), {}, () => Promise.reject(new GatewayError('network')))
    open()
    expect((await screen.findByRole('alert')).textContent).toContain('Your chats didn’t load')
  })

  it('closes on Escape, but stays open while a promise is being saved', async () => {
    let finish: (value: OpenLoop) => void = () => undefined
    const add = vi.fn().mockReturnValue(new Promise<OpenLoop>(done => (finish = done)))
    show(vi.fn().mockResolvedValue(page([])), { add })
    open()
    await screen.findByText('Taxes')
    const form = () => screen.getByLabelText('What was promised?').closest('form') as HTMLFormElement
    fireEvent.submit(form())
    expect(add).not.toHaveBeenCalled()
    fireEvent.keyDown(form(), { key: 'Escape' })
    await waitFor(() => expect(screen.queryByLabelText('What was promised?')).toBeNull())
    open()
    await screen.findByText('Taxes')
    write('Call Maya')
    fireEvent.click(submit())
    expect(screen.getByRole('button', { name: 'Adding…' })).not.toBeNull()
    fireEvent.keyDown(form(), { key: 'Escape' })
    expect(screen.queryByLabelText('What was promised?')).not.toBeNull()
    await act(async () => finish(loop()))
    expect(screen.queryByLabelText('What was promised?')).toBeNull()
  })

  it('says nothing when the form was closed before the chats arrived', async () => {
    let fail: (error: unknown) => void = () => undefined
    show(vi.fn().mockResolvedValue(page([])), {}, () => new Promise((_, reject) => (fail = reject)))
    open()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await act(async () => fail(new GatewayError('aborted')))
    expect(screen.queryByRole('alert')).toBeNull()
  })
})
