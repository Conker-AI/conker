import { useCallback, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { LayoutTemplate, MessageSquareText, ShieldCheck, SlidersHorizontal, Square, type LucideIcon } from 'lucide-react'
import { AnimatedIconButton } from '@/components/icons/animated/animated-icon'
import { SendIcon } from '@/components/icons/animated/icons'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useEnterSends } from '@/pwa/enter-key'
import { Textarea } from '@/components/ui/textarea'
import { useServerSetting } from '@/settings/server-setting'
import type { ChatContract } from '@/lib/chat/contract'
import { cn } from '@/lib/utils'
import { ComposerItemContext, composerGroups, itemSummary, ONE_MENU_BELOW, splitComposerItems, withItemValue, type ComposerItemId, type ComposerItemValues } from './composer-items'

/** The chat column; its width follows Chat width (Settings, Appearance) through --chat-width (styles/design-system.css). */
export const conversationColumn = 'mx-auto w-full max-w-(--chat-width) px-4 sm:px-6'

type ComposerFrameProps = {
  id: string; label: string; placeholder: string; value: string
  onChange: (value: string) => void; onSend: () => void; disabled: boolean
  inputRef?: RefObject<HTMLTextAreaElement | null>; controls?: ReactNode; actions: ReactNode; feedback?: ReactNode; input?: ReactNode
  /** The registered controls about the next message or this chat: grouped under named buttons on the bar. */
  settings?: ReactNode
}

type GroupSection = { id: string; label: string; nodes: ReactNode[] }

/**
 * One button for a group of controls: its name, plus what is set inside. The menu stays mounted so the
 * controls keep loading and reporting their values while it is closed.
 */
function ComposerGroup({ label, icon: Icon, values, sections }: { label: string; icon: LucideIcon; values: string[]; sections: GroupSection[] }) {
  const set = values.join(' · ')
  return <Popover>
    <PopoverTrigger render={<Button type="button" size="sm" variant={set ? 'secondary' : 'ghost'} className={cn('min-w-0 max-w-52 shrink-0 rounded-full font-normal', !set && 'text-muted-foreground')} aria-label={set ? `${label}: ${set}` : label} title={set || undefined} />}>
      <Icon className="size-4" /><span className="truncate">{label}{set && <span className="text-muted-foreground"> · {set}</span>}</span>
    </PopoverTrigger>
    <PopoverContent portalProps={{ keepMounted: true }} side="top" align="start" aria-label={label} className="w-[min(20rem,calc(100vw-2rem))]"><div className="space-y-4">
      {sections.map(section => <div key={section.id} role="group" aria-label={section.label} className="space-y-1">
        <p className="px-2 text-xs font-medium text-muted-foreground">{section.label}</p>
        <div className="flex flex-col [&_[data-label]]:not-sr-only [&_[data-label]]:truncate [&_[data-bar]]:hidden [&_button]:min-h-(--control-height) [&_button]:w-full [&_button]:justify-start [&_button]:gap-3 [&_button]:rounded-lg [&_button]:px-2 [&_button]:text-foreground pointer-coarse:[&_button]:min-h-11">{section.nodes}</div>
      </div>)}
    </div></PopoverContent>
  </Popover>
}

const groupIcons: Record<string, LucideIcon> = { prompt: LayoutTemplate, answer: MessageSquareText, access: ShieldCheck }

export function ChatComposerFrame({ id, label, placeholder, value, onChange, onSend, disabled, inputRef, controls, settings, actions, feedback, input }: ComposerFrameProps) {
  const localInput = useRef<HTMLTextAreaElement>(null)
  // Send with Ctrl+Enter: Enter always makes a new line and Ctrl (or Cmd) + Enter sends, on any screen.
  const ctrlSends = useServerSetting<'enter' | 'ctrl_enter'>('chats.send_with', 'enter') === 'ctrl_enter'
  const enterSends = useEnterSends() && !ctrlSends
  const spellCheck = useServerSetting('chats.spellcheck', true)
  const inputEl = inputRef ?? localInput
  const [moreValues, setMoreValues] = useState<ComposerItemValues>({})
  const report = useCallback((control: ComposerItemId, next: string | null) => setMoreValues(current => withItemValue(current, control, next)), [])
  const { items, actions: bar } = splitComposerItems(settings, actions)
  const toolbar = useRef<HTMLDivElement>(null)
  const [toolbarWidth, setToolbarWidth] = useState<number | null>(null)
  useLayoutEffect(() => {
    const element = toolbar.current
    if (!element) return
    const observer = new ResizeObserver(entries => {
      const next = entries.at(-1)?.contentRect.width
      if (next !== undefined) setToolbarWidth(Math.round(next))
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  useLayoutEffect(() => {
    const resize = () => {
      const field = inputEl.current
      if (!field) return
      // At most 30% of what is visible, so the on-screen keyboard always leaves room for the chat.
      const limit = Math.min(240, Math.max(64, Math.floor((window.visualViewport?.height ?? window.innerHeight) * 0.3)))
      field.style.height = '0px'
      field.style.height = `${Math.min(limit, Math.max(64, field.scrollHeight))}px`
    }
    resize()
    window.addEventListener('resize', resize)
    window.visualViewport?.addEventListener('resize', resize)
    return () => { window.removeEventListener('resize', resize); window.visualViewport?.removeEventListener('resize', resize) }
  }, [inputEl, value])
  // Each group is a button of its own while there is room; a narrow bar puts them all behind one Options button.
  const groups = composerGroups.map(group => ({ id: group.id, label: group.label, nodes: items.filter(item => group.items.includes(item.id)).map(item => item.node), values: itemSummary(Object.fromEntries(Object.entries(moreValues).filter(([id]) => group.items.includes(id as ComposerItemId)))) })).filter(group => group.nodes.length > 0)
  const oneMenu = toolbarWidth !== null && toolbarWidth < ONE_MENU_BELOW
  const single = (id: ComposerItemId) => items.filter(item => item.id === id).map(item => item.node)
  return <ComposerItemContext.Provider value={report}><form aria-label="Message composer" className="@container relative min-w-0 rounded-3xl border bg-card text-card-foreground shadow-composer transition-colors focus-within:border-foreground/16 has-[textarea:focus-visible]:border-ring has-[textarea:focus-visible]:ring-2 has-[textarea:focus-visible]:ring-ring" onSubmit={event => { event.preventDefault(); onSend() }}>
    {input ?? <><Label htmlFor={id} className="sr-only">{label}</Label>
    <Textarea ref={inputEl} id={id} dir="auto" rows={2} value={value} placeholder={placeholder} disabled={disabled} aria-invalid={[...value].length > 16_000 || undefined} aria-describedby={`${id}-help`} enterKeyHint={enterSends ? 'send' : 'enter'} spellCheck={spellCheck} onChange={event => onChange(event.target.value)} onKeyDown={event => { if (enterSends && event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); onSend() } else if (ctrlSends && event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.nativeEvent.isComposing) { event.preventDefault(); onSend() } }} unstyled className="block [&>textarea]:max-h-[min(16.5rem,calc(var(--app-height)*0.3+1.5rem))] [&>textarea]:min-h-16 [&>textarea]:resize-none [&>textarea]:overflow-y-auto [&>textarea]:bg-transparent [&>textarea]:px-4 [&>textarea]:pb-2 [&>textarea]:pt-4 [&>textarea]:text-base" />
    <p id={`${id}-help`} className="sr-only">{ctrlSends ? 'Enter for a new line. Ctrl+Enter to send.' : enterSends ? 'Enter to send. Shift+Enter for a new line.' : 'Enter for a new line. Use the Send button to send.'}</p></>}
    <div ref={toolbar} className="flex min-w-0 flex-wrap items-center gap-x-1 gap-y-1 px-3 pb-3 pointer-coarse:gap-3">
      {controls}{single('model')}
      {oneMenu ? groups.length > 0 && <ComposerGroup label="Options" icon={SlidersHorizontal} values={groups.flatMap(group => group.values)} sections={groups} /> : groups.map(group => <ComposerGroup key={group.id} label={group.label} icon={groupIcons[group.id]} values={group.values} sections={[group]} />)}
      <div className="ml-auto flex shrink-0 items-center gap-1 pointer-coarse:gap-3">{single('media')}{single('enhance')}{bar}</div>
    </div>
    {feedback && <div className="px-4 pb-3">{feedback}</div>}
  </form></ComposerItemContext.Provider>
}

export function ChatComposer({ chat, inputRef, controls, settings, actions, dictating = false, input }: { chat: ChatContract; inputRef?: RefObject<HTMLTextAreaElement | null>; controls?: ReactNode; settings?: ReactNode; actions?: ReactNode; dictating?: boolean; input?: ReactNode }) {
  const overLimit = [...chat.draft].length > 16_000
  const send = () => { if (!dictating && chat.send.availability === 'enabled') void chat.send.run() }
  const generation = chat.generation
  return <ChatComposerFrame id="gateway-composer" label={`Message ${chat.activeAgentName}`} placeholder={`Reply to ${chat.activeAgentName}...`} value={chat.draft} inputRef={inputRef} disabled={chat.setDraft.availability !== 'enabled'} onChange={value => { if (chat.setDraft.availability === 'enabled') void chat.setDraft.run(value) }} onSend={send} controls={controls} settings={settings} input={input} actions={<>
    {actions}
    {generation ? <Button type="button" variant="outline" size="sm" className="rounded-full" disabled={generation.stop.availability !== 'enabled'} onClick={() => { if (generation.stop.availability === 'enabled') void generation.stop.run() }}><Square />{generation.phase === 'stopping' ? 'Stopping...' : 'Stop'}</Button> : <AnimatedIconButton icon={SendIcon} type="submit" size="icon" className="size-9 shrink-0 rounded-full" aria-label="Send message" disabled={dictating || chat.send.availability !== 'enabled'} title={dictating ? 'Finish voice typing before sending' : chat.send.availability !== 'enabled' ? chat.send.reason : 'Send message'} />}
  </>} feedback={overLimit && <p role="alert" className="text-xs text-destructive-foreground">Use 16,000 characters or fewer.</p>} />
}
