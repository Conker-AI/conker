import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { Sparkles } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import type { AutoMode, AutoSettings, AutoSettingsField, Research } from '@/lib/gateway/auto-settings'
import type { ChatEffort } from '@/lib/gateway/chat-names'
import type { ModelMenuLayout } from '@/lib/gateway/claude-models'
import { gatewayError } from '@/lib/gateway/transport'
import { useServerSetting } from '@/settings/server-setting'
import { ComposerSendContext } from '@/components/chat/composer-items'
import { composerModes, effectiveMode, modeLabel, offersModel, type ComposerMode, type ModeValues } from './composer-mode'
import { composerOutlined } from './composer-select'
import { effortLabel } from './use-chat-effort'

type Propose = (text: string, options: { sessionId?: string | null; harnessDisabled?: boolean; mode?: AutoMode; signal?: AbortSignal }) => Promise<AutoSettings>
type Props = {
  text: string
  think: boolean
  research: Research
  thinkAvailable: boolean
  harnessDisabled: boolean
  sessionId: string | null
  disabled: boolean
  /** The model chosen for the next message ('' is the default) and the way to choose another. */
  modelId: string
  setModel: (modelId: string) => void
  propose: Propose
  /** Writes think and research into the draft, where Pi saves them with the message. */
  apply: (values: { think: boolean; researchMode: Research }) => void
  children: ReactNode
}

/** What the model button tells the mode: the models on offer, the chat's effort and the way to set it. */
export type ModeBridge = { layout: ModelMenuLayout; effort: ChatEffort; ready: boolean; setEffort: (effort: ChatEffort) => void | Promise<void> }

/** What the chips read: the values on screen, what Auto chose and why, and the one way back to Auto. */
export type ComposerModeState = {
  current: ComposerMode | 'custom'
  disabled: boolean
  /** Auto's proposal while Auto is in effect, else null: a chip tags itself "auto" and shows its reason from it. */
  auto: AutoSettings | null
  think: boolean
  research: Research
  effort: ChatEffort
  apply: Props['apply']
  choose: (mode: ComposerMode) => void
  /** The owner set a value himself: Auto leaves this message alone. */
  takeOver: () => void
  /** The model button reports its models and effort here so a mode can set them. */
  connect: (bridge: ModeBridge | null) => void
  status: { kind: 'idle' | 'choosing' | 'error'; message?: string }
}
/** The longest Send waits for a decision; then the message goes with the settings on screen. */
const SEND_WAIT_MS = 15_000
const ModeContext = createContext<ComposerModeState | null>(null)
/** Null outside a composer, so a chip then renders nothing. */
// eslint-disable-next-line react-refresh/only-export-components -- the hook belongs with its provider
export const useComposerMode = () => useContext(ModeContext)

/** One composer per chat; remount it per draft so a mode never leaks between chats. A mode sets the model, effort, thinking and search together. */
export function ComposerModeProvider({ text, think, research, thinkAvailable, harnessDisabled, sessionId, disabled, modelId, setModel, propose, apply, children }: Props) {
  // The owner's Mode for a new chat starts each composer; a later change waits for the next one.
  const startMode = useServerSetting<'auto' | 'fast' | 'balanced' | 'deep'>('chats.default_mode', 'auto')
  const [mode, setMode] = useState<ComposerMode>(startMode)
  const [bridge, setBridge] = useState<ModeBridge | null>(null)
  const [proposal, setProposal] = useState<(AutoSettings & { text: string }) | null>(null)
  const [status, setStatus] = useState<ComposerModeState['status']>({ kind: 'idle' })
  const [taken, setTaken] = useState(false)
  /** The text Send is waiting on, then the same text once its settings are on screen. */
  const [waiting, setWaiting] = useState<string | null>(null)
  const [decided, setDecided] = useState<string | null>(null)
  const pendingSend = useRef<(() => void) | null>(null)
  const effort = bridge?.effort ?? 'auto'
  const values: ModeValues = { think, research, effort, modelId }
  const layout = bridge?.layout ?? null
  const current = taken ? 'custom' : effectiveMode(mode, values, proposal, thinkAvailable, layout)
  const trimmed = text.trim()
  // An emptied box (sent, or cleared by hand) starts a new message, so the last proposal no longer
  // counts. Settings the owner chose and that are still on stay his.
  const [filled, setFilled] = useState(Boolean(trimmed))
  if (filled !== Boolean(trimmed)) {
    setFilled(!filled)
    if (filled) {
      setTaken(current === 'custom' && (think || research !== 'off' || Boolean(modelId)))
      setProposal(null)
      setDecided(null)
      setStatus({ kind: 'idle' })
    }
  }
  // Editing after pressing Send takes the press back: nothing goes out that was not reviewed.
  if (waiting !== null && waiting !== trimmed) setWaiting(null)
  // Callbacks change identity on every parent render; only real input changes may restart a proposal.
  const latest = useRef({ propose, apply, setModel, thinkAvailable, bridge })
  useEffect(() => {
    latest.current = { propose, apply, setModel, thinkAvailable, bridge }
  })
  useEffect(() => {
    if (current === 'custom' || disabled || trimmed.length < 8 || proposal?.text === trimmed) return
    if (harnessDisabled) {
      queueMicrotask(() => setStatus({ kind: 'error', message: 'Conker needs helper models, which are off for this chat. Choose the settings yourself.' }))
      return
    }
    const controller = new AbortController()
    const timer = setTimeout(() => {
      setStatus({ kind: 'choosing' })
      latest.current
        .propose(trimmed, { sessionId, harnessDisabled, mode, signal: controller.signal })
        .then(async result => {
          if (controller.signal.aborted) return
          const now = latest.current
          setProposal({ ...result, text: trimmed })
          setStatus({ kind: 'idle' })
          now.apply({ think: result.think && now.thinkAvailable, researchMode: result.research })
          if (result.answerModelId && offersModel(now.bridge?.layout ?? null, result.answerModelId)) now.setModel(result.answerModelId)
          if (result.effort && now.bridge?.ready) await now.bridge.setEffort(result.effort)
          setDecided(trimmed)
        })
        .catch(error => {
          if (!controller.signal.aborted) setStatus({ kind: 'error', message: gatewayError(error).message })
          setDecided(trimmed)
        })
    }, 900)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [mode, current, disabled, trimmed, proposal?.text, harnessDisabled, sessionId])
  // A proposal still being applied (saving the chat's effort takes a moment) is not decided yet.
  const undecided = !taken && (current !== 'custom' || proposal?.text === trimmed) && !disabled && !harnessDisabled && trimmed.length >= 8 && decided !== trimmed
  // Send: when Auto has not decided this message yet, wait for it, then send with its settings.
  const gate = (send: () => void) => {
    if (!undecided) return send()
    pendingSend.current = send
    setWaiting(trimmed)
  }
  useEffect(() => {
    if (waiting === null) return
    const go = () => {
      setWaiting(null)
      setDecided(waiting)
      pendingSend.current?.()
    }
    if (!undecided) {
      // A render later, so the settings just applied are the ones the send reads.
      const next = setTimeout(go)
      return () => clearTimeout(next)
    }
    const limit = setTimeout(go, SEND_WAIT_MS)
    return () => clearTimeout(limit)
  }, [waiting, undecided])
  const choose = (next: ComposerMode) => {
    setMode(next)
    setTaken(false)
    setDecided(null)
    setStatus({ kind: 'idle' })
    setProposal(null)
  }
  const auto = current === mode ? proposal : null
  const shown: ComposerModeState['status'] = waiting === null ? status : { kind: 'choosing', message: 'Choosing settings, then sending…' }
  return (
    <ModeContext.Provider value={{ current, disabled, auto, think, research, effort, apply, choose, takeOver: () => setTaken(true), connect: setBridge, status: shown }}>
      <ComposerSendContext.Provider value={gate}>{children}</ComposerSendContext.Provider>
      {waiting !== null && (
        <p role="status" className="pt-2 text-center text-xs text-muted-foreground">
          Choosing settings, then sending…
        </p>
      )}
    </ModeContext.Provider>
  )
}

/** The modes: each one is a bias for Conker's own decision; changing a setting afterwards shows Custom. */
export function ModePresetControl() {
  const state = useComposerMode()
  // Show Auto's reasons (Settings, Models): off keeps what Auto chose and leaves out why.
  const showReasons = useServerSetting('models.auto_reasons', true)
  if (!state) return null
  const { current, auto, status, disabled, choose } = state
  // What Auto chose, shown on the bar itself so it is never a mystery; the reasons are one tap away.
  const summary = auto ? ` · ${[state.think && 'Think first', state.research !== 'off' && (state.research === 'deep' ? 'Deep research' : 'Web'), auto.effort && `${effortLabel(auto.effort)} effort`].filter(Boolean).join(' · ')}` : ''
  const reasons: [string, AutoSettingsField][] = [
    ['Think first', 'think'],
    ['Search', 'research'],
  ]
  const note =
    status.kind === 'choosing'
      ? (status.message ?? 'Choosing settings…')
      : status.kind === 'error'
        ? status.message
        : current === 'custom'
          ? 'Custom: you changed a setting. Pick a mode to let Conker decide again.'
          : auto
            ? 'Decided for you from your message. Change any setting to take over.'
            : 'Conker decides once you type your message.'
  return (
    <Popover>
      <PopoverTrigger render={<Button type="button" size="sm" variant="ghost" className={composerOutlined} disabled={disabled} aria-label={`Mode: ${modeLabel(current)}${summary}`} />}>
        <Sparkles className="size-4 @max-[24rem]:hidden" />
        {modeLabel(current)}
        {status.kind === 'choosing' ? '…' : ''}
        {summary && <span className="font-normal text-muted-foreground @max-[40rem]:hidden">{summary}</span>}
      </PopoverTrigger>
      <PopoverContent align="start" className="max-h-(--available-height) w-80 space-y-4 overflow-y-auto">
        <RadioGroup value={current === 'custom' ? '' : current} onValueChange={value => choose(value as ComposerMode)} aria-label="Mode" className="gap-2">
          {composerModes.map(item => (
            <Label key={item.id} className="flex items-start gap-2 font-normal">
              <RadioGroupItem value={item.id} className="mt-0.5" />
              <span className="space-y-0.5">
                <span className="block text-sm font-medium">{item.label}</span>
                <span className="block text-xs text-muted-foreground">{item.description}</span>
              </span>
            </Label>
          ))}
        </RadioGroup>
        {auto && showReasons && (
          <ul className="space-y-1 border-t pt-3 text-xs leading-5 text-muted-foreground">
            {reasons.map(([label, field]) => (
              <li key={field}>
                <span className="font-medium text-foreground">{label}:</span> {auto.reasons[field]}
              </li>
            ))}
            {auto.effort && (
              <li>
                <span className="font-medium text-foreground">Effort {auto.effort}:</span> {auto.reasons.effort}
              </li>
            )}
            {auto.reasons.model && (
              <li>
                <span className="font-medium text-foreground">Model:</span> {auto.reasons.model}
              </li>
            )}
          </ul>
        )}
        <p role="status" className="text-xs leading-5 text-muted-foreground">
          {note}
        </p>
      </PopoverContent>
    </Popover>
  )
}
