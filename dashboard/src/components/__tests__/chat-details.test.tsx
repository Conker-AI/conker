import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { createStore } from 'zustand/vanilla'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ChatDetails } from '@/components/gateway/chat-details'
import { ContextMemoryLine } from '@/components/gateway/context-memory-line'
import type { GatewayRuntimeClient, RuntimeMemory, RuntimeSessionDetail, RuntimeTurn } from '@/lib/gateway/runtime'
import type { GatewaySourcePrivacyState } from '@/components/gateway/source-privacy'

// jsdom has no layout, so it has no scrollIntoView.
HTMLElement.prototype.scrollIntoView = () => {}
afterEach(cleanup)

const memory = (retrieval?: RuntimeMemory['retrieval']): RuntimeMemory => ({ configured: true, pendingIngestion: 0, blockedDelivery: 0, pendingDeletion: 0, notices: [], ...(retrieval ? { retrieval } : {}) })
const recalled = (records: number, status = 'ok') => memory({ status, mode: null, records, reranking: null })
const turn = (id: string, minute: number, extra: Partial<RuntimeTurn> = {}): RuntimeTurn => ({
  id,
  sessionId: 'ses_1',
  status: 'complete',
  acted: false,
  startedAt: `2027-01-01T10:0${minute}:00Z`,
  endedAt: `2027-01-01T10:0${minute}:12Z`,
  provider: 'claude',
  model: `model-${id}`,
  inputTokens: null,
  outputTokens: null,
  costUsd: null,
  detail: null,
  action: null,
  memory: memory(),
  ...extra,
})

describe('ContextMemoryLine', () => {
  const line = (turns: RuntimeTurn[]) => {
    render(
      <MemoryRouter>
        <ContextMemoryLine turns={turns} />
      </MemoryRouter>,
    )
    return screen.getByRole('region', { name: 'Memory' }).textContent
  }
  it('says how many memories the newest answer used, whatever the order', () => {
    expect(line([turn('b', 2, { memory: recalled(3) }), turn('a', 1, { memory: recalled(1) })])).toContain('The last answer used 3 memories.')
  })
  it('says one memory, none, and not yet', () => {
    expect(line([turn('a', 1, { memory: recalled(1) })])).toContain('used 1 memory.')
    cleanup()
    expect(line([turn('a', 1, { memory: recalled(0) })])).toContain('used no memories.')
    cleanup()
    expect(line([turn('a', 1)])).toContain('No answer in this chat has looked in memory yet.')
  })
  it('says when memory was off or not working', () => {
    expect(line([turn('a', 1, { memory: recalled(0, 'disabled') })])).toContain('Memory was off for the last answer.')
    cleanup()
    expect(line([turn('a', 1, { memory: recalled(0, 'unavailable') })])).toContain('Memory: unavailable.')
  })
})

describe('ChatDetails', () => {
  const show = (turns: RuntimeTurn[]) => {
    const onResume = vi.fn()
    const onClose = vi.fn()
    render(
      <MemoryRouter>
        <ChatDetails
          current={{ id: 'ses_1', turns, thinking: [] } as unknown as RuntimeSessionDetail}
          client={{} as GatewayRuntimeClient}
          privacy={createStore(() => ({ sessionIds: [] })) as unknown as GatewaySourcePrivacyState}
          active
          busy={false}
          explained={[]}
          onResume={onResume}
          onClose={onClose}
        />
      </MemoryRouter>,
    )
    return { onResume, onClose }
  }
  it('lists every answer, newest first, with its model and time', () => {
    show([turn('a', 1), turn('b', 2)])
    expect(screen.getAllByText(/model-/).map(node => node.textContent)).toEqual([expect.stringMatching(/model-b · 12 s$/), expect.stringMatching(/model-a · 12 s$/)])
  })
  it('keeps the way on for an answer that is missing, and closes', () => {
    const { onResume, onClose } = show([turn('a', 1, { status: 'acted_no_reply', acted: true })])
    fireEvent.click(screen.getByRole('button', { name: 'Ask only for the reply' }))
    expect(onResume).toHaveBeenCalledWith('a')
    fireEvent.click(screen.getByRole('button', { name: 'Close details' }))
    expect(onClose).toHaveBeenCalled()
  })
})
