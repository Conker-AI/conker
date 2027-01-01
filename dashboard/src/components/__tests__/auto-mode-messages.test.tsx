import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ChatComposerFrame } from '@/components/chat/composer'
import { SearchControl } from '@/components/gateway/mode-chips'
import { ComposerModeProvider, useComposerMode } from '@/components/gateway/mode-control'
import type { AutoSettings, Research } from '@/lib/gateway/auto-settings'
import { stubMatchMedia, stubResizeObserver } from './jsdom-shims.test'

const proposal = (research: Research): AutoSettings => ({ complexity: 'hard', think: false, research, modelId: 'm1', reasons: { complexity: 'a', think: 'b', research: 'c' } })
/** Lets time pass, then lets what the last render scheduled run too. */
const pause = async (ms: number) => {
  await act(async () => void (await vi.advanceTimersByTimeAsync(ms)))
  await act(async () => void (await vi.advanceTimersByTimeAsync(1)))
}

/** A composer like the real one: sending reads the settings on screen, then empties the draft and its settings. */
function Chat({ propose, sent }: { propose: () => Promise<AutoSettings>; sent: (text: string, research: Research) => void }) {
  const [text, setText] = useState('')
  const [research, setResearch] = useState<Research>('off')
  const send = () => {
    sent(text, research)
    setText('')
    setResearch('off')
  }
  return (
    <ComposerModeProvider
      text={text}
      think={false}
      research={research}
      thinkAvailable
      harnessDisabled={false}
      sessionId="s"
      disabled={false}
      modelId=""
      setModel={() => undefined}
      propose={propose}
      apply={values => setResearch(values.researchMode)}
    >
      <ChatComposerFrame
        id="box"
        label="Message"
        placeholder=""
        value={text}
        onChange={setText}
        onSend={send}
        disabled={false}
        actions={
          <>
            <SearchControl />
            <button type="submit">Send</button>
          </>
        }
      />
      <Mode />
    </ComposerModeProvider>
  )
}
const Mode = () => <output aria-label="mode">{useComposerMode()?.current}</output>
const mode = () => screen.getByLabelText('mode').textContent
const type = (value: string) => fireEvent.change(screen.getByRole('textbox'), { target: { value } })
const send = () => fireEvent.click(screen.getByText('Send'))

describe('Auto over several messages', () => {
  beforeEach(() => {
    stubResizeObserver()
    stubMatchMedia()
    vi.useFakeTimers()
  })
  afterEach(() => {
    cleanup()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('decides again for the next message instead of showing Custom', async () => {
    const propose = vi.fn().mockResolvedValue(proposal('web')),
      sent = vi.fn()
    render(<Chat propose={propose} sent={sent} />)
    for (const message of ['What is in the news today?', 'And what about yesterday?']) {
      type(message)
      await pause(1000)
      send()
      await pause(10)
      expect(sent).toHaveBeenLastCalledWith(message, 'web')
      expect(mode()).toBe('auto')
    }
    expect(propose).toHaveBeenCalledTimes(2)
  })

  it('holds a quick Send until the settings are chosen, and sends once with them', async () => {
    let answer: (value: AutoSettings) => void = () => undefined
    const sent = vi.fn()
    render(<Chat propose={() => new Promise(resolve => (answer = resolve))} sent={sent} />)
    type('What is in the news today?')
    send()
    send()
    await pause(1000)
    expect(sent).not.toHaveBeenCalled()
    expect(screen.getByText('Choosing settings, then sending…')).not.toBeNull()
    answer(proposal('deep'))
    await pause(10)
    expect(sent.mock.calls).toEqual([['What is in the news today?', 'deep']])
  })

  it('sends with the settings on screen when Auto fails or takes too long', async () => {
    const sent = vi.fn()
    const view = render(<Chat propose={() => Promise.reject(new Error('down'))} sent={sent} />)
    type('What is in the news today?')
    send()
    await pause(1000)
    expect(sent.mock.calls).toEqual([['What is in the news today?', 'off']])
    view.unmount()
    render(<Chat propose={() => new Promise(() => undefined)} sent={sent} />)
    type('A second question here')
    send()
    await pause(14_000)
    expect(sent).toHaveBeenCalledTimes(1)
    await pause(1_100)
    expect(sent).toHaveBeenLastCalledWith('A second question here', 'off')
  })

  it('takes the Send back when the text is edited while waiting', async () => {
    const sent = vi.fn()
    render(<Chat propose={() => new Promise(() => undefined)} sent={sent} />)
    type('What is in the news today?')
    send()
    type('What is in the news today, in Spain?')
    await pause(20_000)
    expect(sent).not.toHaveBeenCalled()
  })

  it('never overrides a setting the owner chose before typing', async () => {
    const propose = vi.fn().mockResolvedValue(proposal('off')),
      sent = vi.fn()
    render(<Chat propose={propose} sent={sent} />)
    fireEvent.click(screen.getByRole('button', { name: 'Search' }))
    fireEvent.click(screen.getByRole('radio', { name: 'Deep' }))
    type('What is in the news today?')
    await pause(1000)
    expect(mode()).toBe('custom')
    expect(propose).not.toHaveBeenCalled()
    send()
    expect(sent).toHaveBeenLastCalledWith('What is in the news today?', 'deep')
    await pause(10)
    expect(mode()).toBe('auto')
  })
})
