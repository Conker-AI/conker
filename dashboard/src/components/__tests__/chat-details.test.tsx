import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { createStore } from 'zustand/vanilla'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ChatDetails } from '@/components/gateway/chat-details'
import { chatPageIn, chatPagePath } from '@/components/gateway/chat-pages'
import { ContextMemoryLine } from '@/components/gateway/context-memory-line'
import type { GatewayRuntimeClient, RuntimeMemory, RuntimeSessionDetail, RuntimeTurn } from '@/lib/gateway/runtime'
import { gatewayConversationLink, resolveGatewayRoute } from '@/components/gateway/navigation'
import type { GatewaySourcePrivacyState } from '@/components/gateway/source-privacy'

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

describe('chat pages', () => {
  it('reads the page from the address, and only for a chat', () => {
    expect(chatPageIn('?session=ses_1&view=context')).toBe('context')
    expect(chatPageIn('?session=ses_1&view=thinking')).toBeNull()
    expect(chatPageIn('?view=details')).toBeNull()
  })
  it('opens a new chat at an address the app knows', () => {
    const link = gatewayConversationLink('ses_2')
    expect(link).toBe(chatPagePath('ses_2', null))
    expect(resolveGatewayRoute(link.split('?')[0])).toBe('chat')
  })
})

describe('ChatDetails', () => {
  const show = (turns: RuntimeTurn[]) => {
    const onResume = vi.fn()
    render(
      <MemoryRouter>
        <ChatDetails
          current={{ id: 'ses_1', turns, thinking: [] } as unknown as RuntimeSessionDetail}
          client={{} as GatewayRuntimeClient}
          privacy={createStore(() => ({ sessionIds: [] })) as unknown as GatewaySourcePrivacyState}
          active
          busy={false}
          onResume={onResume}
        />
      </MemoryRouter>,
    )
    return { onResume }
  }
  it('lists every answer, newest first, with its model and time', () => {
    show([turn('a', 1), turn('b', 2)])
    expect(screen.getAllByText(/model-/).map(node => node.textContent)).toEqual([expect.stringMatching(/model-b · 12 s$/), expect.stringMatching(/model-a · 12 s$/)])
  })
  it('keeps the way on for an answer that is missing, and the way back to the chat', () => {
    const { onResume } = show([turn('a', 1, { status: 'acted_no_reply', acted: true })])
    fireEvent.click(screen.getByRole('button', { name: 'Ask only for the reply' }))
    expect(onResume).toHaveBeenCalledWith('a')
    expect(screen.getByRole('link', { name: 'Back to chat' }).getAttribute('href')).toBe('/chat?session=ses_1')
  })
})
