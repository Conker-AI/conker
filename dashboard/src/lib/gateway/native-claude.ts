import { z } from 'zod'
import type { GatewayAuthClient } from './auth'
import { GatewayError } from './transport'

const loginId = z.string().regex(/^login_[0-9a-f]{32}$/)
/** The code Claude's sign-in page shows ("code#state"): printable ASCII without spaces, one "#" (gateway native_claude.CODE). */
export const NATIVE_CLAUDE_CODE = /^[\x21\x22\x24-\x7e]{1,512}#[\x21\x22\x24-\x7e]{16,128}$/
export const nativeClaudeProblems = ['runtime_unavailable', 'server_busy', 'no_sign_in_link', 'code_mismatch', 'code_rejected', 'sign_in_failed'] as const
const status = z
  .object({
    available: z.boolean(),
    connected: z.boolean(),
    loginState: z.enum(['idle', 'pending', 'complete', 'failed', 'expired', 'canceled']),
    loginId: loginId.nullable(),
    authorizationUrl: z
      .string()
      .max(4096)
      .nullable()
      .refine(value => {
        if (!value) return true
        try {
          const url = new URL(value)
          return url.protocol === 'https:' && ['claude.ai', 'claude.com', 'console.anthropic.com', 'platform.claude.com'].includes(url.hostname) && !url.username && !url.password
        } catch {
          return false
        }
      }),
    credentialsIncluded: z.literal(false),
    runtime: z.literal('Claude Code'),
    models: z.array(z.string().max(200)).max(100),
    // A server's host helper only: the sign-in ends with the owner pasting the page's code.
    codeEntry: z.boolean().nullable().optional(),
    problem: z.enum(nativeClaudeProblems).nullable().optional(),
  })
  .strict()
  .refine(value => (value.loginState === 'pending') === Boolean(value.loginId))
  .refine(value => !value.codeEntry || (value.loginState === 'pending' && !!value.authorizationUrl))
const operation = z.discriminatedUnion('operation', [
  z.object({ operation: z.literal('login'), billing: z.enum(['subscription', 'api']).optional() }).strict(),
  z.object({ operation: z.literal('cancel'), loginId }).strict(),
  z.object({ operation: z.literal('code'), loginId, code: z.string().regex(NATIVE_CLAUDE_CODE) }).strict(),
  z.object({ operation: z.literal('logout') }).strict(),
])
export type NativeClaudeStatus = z.infer<typeof status>
export type NativeClaudeOperation = z.infer<typeof operation>
export type NativeClaudeProblem = (typeof nativeClaudeProblems)[number]
export function createNativeClaudeClient(auth: Pick<GatewayAuthClient, 'request'>) {
  function parse(value: unknown) {
    const result = status.safeParse(value)
    if (!result.success) throw new GatewayError('invalid-response')
    return result.data
  }
  return {
    async status(signal?: AbortSignal) {
      return parse(await auth.request('/api/host/claude', { signal }))
    },
    async apply(value: NativeClaudeOperation, signal?: AbortSignal, onDispatch?: () => void) {
      const result = operation.safeParse(value)
      if (!result.success) throw new GatewayError('validation')
      return parse(await auth.request('/api/host/claude', { method: 'POST', body: result.data, signal, onDispatch }))
    },
  }
}
