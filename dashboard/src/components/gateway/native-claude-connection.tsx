import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import type { GatewayControlClient } from '@/lib/gateway/control'
import type { GatewayAuthStore } from '@/lib/gateway/auth-store'
import { NATIVE_CLAUDE_CODE, type NativeClaudeProblem, type NativeClaudeStatus } from '@/lib/gateway/native-claude'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { WorkspaceSection } from '@/components/design-system'

import { nativeClaudeConnectionRules } from './subscription-rules'
import { useSubscriptionActionFocus } from './subscription-focus'
import { useSubscriptionConnection } from './use-subscription-connection'
import { SubscriptionFeedback, SubscriptionRefresh } from './subscription-status'

/** Why a server sign-in stopped or was not started, in the owner's words. */
const reasons: Record<NativeClaudeProblem, string> = {
  runtime_unavailable: 'Claude Code isn’t running on the server. Check the subscriptions service in System, then try again.',
  server_busy: 'The server is busy with an update, a backup or a recovery. Try again when it has finished.',
  no_sign_in_link: 'Claude Code didn’t show a sign-in link. Try again.',
  code_mismatch: 'That code is from a different sign-in. Paste the code the page showed after you opened the link above.',
  code_rejected: 'Claude didn’t accept that code. A code works once and expires soon: sign in again and paste the new one.',
  sign_in_failed: 'The sign-in stopped before it finished. Sign in again.',
}

/** The one-line state. A server (codeEntry present) signs in by a pasted code; the workspace by the browser. */
function summary(value: NativeClaudeStatus, current: boolean, onServer: boolean) {
  if (!current) return `Last checked: ${value.connected ? 'connected' : value.loginState === 'pending' ? 'sign-in pending' : 'not connected'}`
  // On a server the reason below says why it is unavailable; the line only gives the state.
  if (!value.available) return !onServer ? 'Managed on the server, not from this page.' : value.problem ? 'Not connected' : 'Claude Code isn’t running on the server.'
  if (value.connected) return 'Connected · inference not yet verified'
  if (value.loginState === 'pending') return !onServer ? 'Waiting for you to finish sign-in in the browser' : value.codeEntry ? 'Waiting for the code from Claude’s sign-in page' : 'Checking the code with Claude…'
  if (onServer && value.loginState === 'expired') return 'Not connected · the sign-in waited 10 minutes for its code and stopped'
  if (onServer && value.loginState === 'canceled') return 'Not connected · sign-in canceled'
  if (onServer && value.loginState === 'failed') return 'Not connected · sign-in failed'
  return 'Not connected'
}

export function NativeClaudeConnection({ client, authStore }: { client: GatewayControlClient; authStore: GatewayAuthStore }) {
  const state = useSubscriptionConnection(client.claude, authStore, nativeClaudeConnectionRules)
  const current = state.phase === 'current'
  const value = state.phase === 'uncertain' || state.phase === 'inactive' || (state.phase === 'unavailable' && state.notice !== 'paused') ? null : state.value
  const focus = useSubscriptionActionFocus(state.source, authStore, state.phase)
  // The pasted code belongs to one sign-in and is dropped once sent: never kept for another.
  const [draft, setDraft] = useState<{ loginId: string; code: string; invalid: boolean } | null>(null)
  const onServer = value?.codeEntry != null
  const entry = value && current && value.codeEntry && value.loginId ? value.loginId : null
  const pasted = draft && value?.loginId === draft.loginId ? draft : null
  const reason = value && !value.connected && value.problem ? reasons[value.problem] : null
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!entry || !current) return
    const code = (pasted?.code ?? '').trim()
    if (!NATIVE_CLAUDE_CODE.test(code)) return setDraft({ loginId: entry, code: pasted?.code ?? '', invalid: true })
    setDraft(null)
    void state.apply({ operation: 'code', loginId: entry, code })
  }
  return (
    <WorkspaceSection
      title="Claude Code"
      description="Sign in using the official Claude Code app and your own subscription. Claude Code keeps the credentials; Conker runs text requests through that app."
      action={<SubscriptionRefresh phase={state.phase} paused={state.pollingPaused} refresh={state.refresh} focusRef={focus.target} />}
    >
      <SubscriptionFeedback {...state} />
      {value && (
        <p role="status" className="text-sm text-muted-foreground">
          {summary(value, current, onServer)}
        </p>
      )}
      {current && reason && <p className="text-sm text-foreground">{reason}</p>}
      {value?.available && onServer && value.loginState === 'pending' && value.authorizationUrl && (
        <div className="flex flex-col gap-3">
          <ol className="list-decimal space-y-1 ps-5 text-sm text-foreground">
            <li>Open Claude’s sign-in page and sign in with your Claude account. Any device works.</li>
            <li>Copy the code the page shows, paste it here and finish.</li>
          </ol>
          <div>
            <Button size="sm" render={<a href={value.authorizationUrl} target="_blank" rel="noreferrer noopener" />}>
              Open Claude sign-in
            </Button>
          </div>
          {entry && (
            <form className="flex flex-col gap-2" onSubmit={submit}>
              <Label htmlFor="claude-sign-in-code">Code from the sign-in page</Label>
              <div className="flex flex-col gap-2 sm:flex-row">
                <Input
                  id="claude-sign-in-code"
                  nativeInput
                  className="sm:flex-1"
                  value={pasted?.code ?? ''}
                  onChange={event => setDraft({ loginId: entry, code: event.target.value, invalid: false })}
                  autoComplete="off"
                  autoCapitalize="off"
                  autoCorrect="off"
                  spellCheck={false}
                  aria-invalid={pasted?.invalid || undefined}
                  aria-describedby={pasted?.invalid ? 'claude-sign-in-code-hint' : undefined}
                />
                <Button type="submit" size="sm" onClick={focus.remember}>
                  Finish sign-in
                </Button>
              </div>
              {pasted?.invalid && (
                <p id="claude-sign-in-code-hint" className="text-sm text-destructive">
                  Paste the whole code, including the part after “#”.
                </p>
              )}
            </form>
          )}
        </div>
      )}
      {value?.available && (
        <div className="flex flex-wrap gap-2">
          {value.loginState === 'pending' ? (
            <>
              <Button
                variant="outline"
                size="sm"
                aria-disabled={!current}
                className="aria-disabled:opacity-50"
                onClick={event => {
                  if (current) {
                    focus.remember(event)
                    void state.apply({ operation: 'cancel', loginId: value.loginId! })
                  }
                }}
              >
                Cancel sign-in
              </Button>
              {value.authorizationUrl && !onServer && (
                <Button size="sm" render={<a href={value.authorizationUrl} target="_blank" rel="noreferrer noopener" />}>
                  Continue sign-in
                </Button>
              )}
            </>
          ) : value.connected ? (
            <Button
              variant="outline"
              size="sm"
              aria-disabled={!current}
              className="aria-disabled:opacity-50"
              onClick={event => {
                if (current) {
                  focus.remember(event)
                  void state.apply({ operation: 'logout' })
                }
              }}
            >
              Disconnect Claude Code
            </Button>
          ) : (
            <>
              <Button
                size="sm"
                aria-disabled={!current}
                className="aria-disabled:opacity-50"
                onClick={event => {
                  if (current) {
                    focus.remember(event)
                    void state.apply({ operation: 'login', billing: 'subscription' })
                  }
                }}
              >
                Sign in with Claude subscription
              </Button>
              {!onServer && (
                <Button
                  size="sm"
                  variant="outline"
                  aria-disabled={!current}
                  className="aria-disabled:opacity-50"
                  onClick={event => {
                    if (current) {
                      focus.remember(event)
                      void state.apply({ operation: 'login', billing: 'api' })
                    }
                  }}
                >
                  Use Claude Console
                </Button>
              )}
            </>
          )}
        </div>
      )}
      {value && !value.available && !onServer && (
        <p className="text-sm text-muted-foreground">
          Sign in once from an SSH session on the server with <code className="font-mono text-xs">conker providers claude login</code>. Once it’s connected, Claude models appear under Models.
        </p>
      )}
      <p className="text-xs text-muted-foreground">Choose provider “claude-code” with model “sonnet”, “opus”, or “haiku” below. Native tool execution is separate from Conker’s text-only model roles.</p>
      {value?.available && !onServer && (
        <p className="text-sm">
          <Link className="underline underline-offset-4" to="/system?tab=terminal">
            Open the native Codex / Claude terminal
          </Link>
        </p>
      )}
    </WorkspaceSection>
  )
}
