const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const ts = require('typescript')
const cache = new Map()
function load(file) {
  file = path.resolve(__dirname, '../src/lib/gateway', file)
  if (cache.has(file)) return cache.get(file).exports
  const mod = { exports: {} }; cache.set(file, mod)
  const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  new Function('require', 'module', 'exports', code)(name => name.startsWith('.') ? load(path.resolve(path.dirname(file), `${name}.ts`)) : require(name), mod, mod.exports)
  return mod.exports
}
const { createProviderControlClient } = load('provider-control.ts')
const { snapshotGatewayOperation } = load('transport.ts')
const { describeGatewayOperation } = load('operation-review.ts')
const { createBrowserSessionsClient } = load('browser-sessions.ts')
const { createChatGPTClient } = load('chatgpt.ts')
const { createNativeClaudeClient } = load('native-claude.ts')
const route = '/api/host/providers'
const revision = 'credential_' + 'a'.repeat(32)
function status() {
  return { schemaVersion: 1, available: true, secretsIncluded: false, paidAllowed: false, policyRecoveryRequired: false, providers: ['openrouter', 'openai', 'anthropic'].map(id => ({
    id, configured: false, activeRevision: null, activeAt: null, stagedRevision: null, stagedAt: null,
    verificationStatus: null, verificationBasis: null, verifiedAt: null, verificationStale: false,
    activationPending: false, revokedRevisions: [], secretIncluded: false,
  })) }
}

// Subscription component lifecycles are exercised by check-subscription-recovery.cjs.
async function main() {
  const calls = []; let result = status()
  const client = createProviderControlClient({ request: async (...args) => { calls.push(args); return result } })
  assert.equal((await client.status()).available, true)
  assert.equal(calls[0][0], route)
  const body = { operation: 'stage', provider: 'openai', secret: 'SYNTHETIC_PRIVATE_KEY', activeRevision: null, stagedRevision: null }
  const snapshot = snapshotGatewayOperation(route, body)
  const review = describeGatewayOperation(snapshot)
  assert.equal(review.title, 'Save provider key')
  assert.equal(JSON.stringify(review).includes(body.secret), false, 'review never reveals key')
  await client.apply(body)
  assert.deepEqual(calls.at(-1)[1].body, body)
  assert.equal(calls.at(-1)[1].method, 'POST')
  for (const invalid of [{ ...body, url: 'https://evil.test' }, { ...body, secret: 'key\nwith\nlines' }, { operation: 'activate', provider: 'openai', revision: '--help' }, { operation: 'record-revoked', provider: 'openai', revision, issuerConfirmed: false }]) {
    const count = calls.length
    await assert.rejects(client.apply(invalid), error => error.kind === 'validation')
    assert.equal(calls.length, count)
  }
  for (const malformed of [{ ...status(), secret: 'PRIVATE' }, { ...status(), providers: [] }, { ...status(), providers: [status().providers[0], status().providers[0], status().providers[0]] }]) {
    result = malformed
    await assert.rejects(client.status(), error => error.kind === 'invalid-response')
  }
  result = { schemaVersion: 1, available: false, secretsIncluded: false, paidAllowed: null, policyRecoveryRequired: false, providers: [] }
  assert.equal((await client.status()).available, false)
  const paid = describeGatewayOperation(snapshotGatewayOperation(route, { operation: 'paid-policy', enabled: true, expectedAllowed: false }))
  assert.equal(paid.title, 'Allow paid model requests')
  assert.ok(paid.details.some(text => text.includes('not a budget')))
  const adminCalls = []; let locked = false
  const id = 'browser_session_' + 'a'.repeat(20)
  const sessions = createBrowserSessionsClient({ request: async (...args) => { adminCalls.push(args); return args[1]?.method === 'POST' ? { revoked: true } : { results: [{ id, created: 10, touched: 12, expires: 100 }] } }, getSession: () => ({ sessionId: id }) }, () => { locked = true })
  assert.equal((await sessions.list())[0].current, true)
  assert.equal(describeGatewayOperation(snapshotGatewayOperation('/auth/revoke-all', {})).title, 'Sign out all browser sessions')
  await assert.rejects(sessions.revoke('bad/id'), error => error.kind === 'validation')
  await sessions.revoke(id)
  assert.equal(locked, true)
  assert.deepEqual(adminCalls.at(-1), [`/auth/sessions/${id}/revoke`, { method: 'POST', body: {}, signal: undefined }])
  const subscription = { available: true, connected: false, connectionId: null, plan: null, loginId: null, loginState: 'idle', problem: null, models: [], catalogueComplete: false, credentialsIncluded: false, deviceCode: null }
  let chatgptResponse = subscription
  const chatgptCalls = []
  const chatgpt = createChatGPTClient({ request: async (...args) => { chatgptCalls.push(args); return chatgptResponse } })
  assert.equal((await chatgpt.status()).connected, false)
  const authPath = '/api/host/chatgpt'
  assert.equal(chatgptCalls[0][0], authPath)
  assert.equal(describeGatewayOperation(snapshotGatewayOperation(authPath, { operation: 'login' })).title, 'Sign in with ChatGPT')
  chatgptResponse = { ...subscription, loginId: 'test-login', loginState: 'pending', deviceCode: { verificationUrl: 'https://auth.openai.com/codex/device', userCode: 'TEST-1234' } }
  assert.equal((await chatgpt.apply({ operation: 'login' })).deviceCode.userCode, 'TEST-1234')
  await assert.rejects(chatgpt.status(), error => error.kind === 'invalid-response')
  for (const invalid of [{ operation: 'login', apiKey: 'PRIVATE' }, { operation: 'logout', connectionId: 'stale' }, { operation: 'command/exec' }]) await assert.rejects(chatgpt.apply(invalid), error => error.kind === 'validation')
  chatgptResponse = { ...subscription, accessToken: 'PRIVATE' }
  await assert.rejects(chatgpt.status(), error => error.kind === 'invalid-response')
  const nativeIdle = { available: true, connected: false, loginId: null, loginState: 'idle', authorizationUrl: null, credentialsIncluded: false, runtime: 'Claude Code', models: [] }
  let nativeResponse = nativeIdle
  const nativeCalls = [], nativePath = '/api/host/claude', loginId = 'login_' + 'a'.repeat(32)
  const native = createNativeClaudeClient({ request: async (...args) => { nativeCalls.push(args); return nativeResponse } })
  assert.equal((await native.status()).loginId, null)
  assert.equal(nativeCalls[0][0], nativePath)
  nativeResponse = { ...nativeIdle, loginState: 'pending', loginId }
  assert.equal((await native.apply({ operation: 'login', billing: 'subscription' })).loginId, loginId)
  const cancellation = { operation: 'cancel', loginId }
  await native.apply(cancellation)
  assert.deepEqual(nativeCalls.at(-1)[1].body, cancellation)
  assert.deepEqual(snapshotGatewayOperation(nativePath, cancellation).body, cancellation)
  for (const invalid of [{ operation: 'cancel' }, { operation: 'cancel', loginId: null }, { operation: 'cancel', loginId: 'invalid' }, { ...cancellation, billing: 'api' }, { operation: 'login', loginId }, { operation: 'logout', loginId }]) {
    const before = nativeCalls.length
    await assert.rejects(native.apply(invalid), error => error.kind === 'validation')
    assert.equal(nativeCalls.length, before)
  }
  // A server signs in by the code its sign-in page shows: sent once, for the exact sign-in.
  const state = 's'.repeat(43), link = 'https://claude.com/cai/oauth/authorize?response_type=code&state=' + state
  nativeResponse = { ...nativeIdle, loginState: 'pending', loginId, authorizationUrl: link, codeEntry: true, problem: null }
  const pasted = { operation: 'code', loginId, code: 'synthetic-code#' + state }
  assert.equal((await native.apply(pasted)).codeEntry, true)
  assert.deepEqual(nativeCalls.at(-1)[1].body, pasted)
  for (const invalid of [{ operation: 'code', loginId }, { ...pasted, loginId: 'invalid' }, { ...pasted, code: 'no-state' }, { ...pasted, code: ' ' + pasted.code }, { ...pasted, code: pasted.code + '#x' }, { ...pasted, code: 'c'.repeat(513) + '#' + state }, { ...pasted, billing: 'subscription' }]) {
    const before = nativeCalls.length
    await assert.rejects(native.apply(invalid), error => error.kind === 'validation')
    assert.equal(nativeCalls.length, before, 'a malformed code never leaves the browser')
  }
  nativeResponse = { ...nativeIdle, codeEntry: false, problem: 'code_rejected', loginState: 'failed' }
  assert.equal((await native.status()).problem, 'code_rejected')
  for (const malformed of [{ ...nativeResponse, codeEntry: true }, { ...nativeResponse, problem: 'private detail' }, { ...nativeIdle, loginState: 'pending', loginId, authorizationUrl: null, codeEntry: true }]) {
    nativeResponse = malformed
    await assert.rejects(native.status(), error => error.kind === 'invalid-response')
  }
  nativeResponse = { ...nativeIdle, loginState: 'pending', loginId }
  for (const malformed of [{ ...nativeResponse, loginId: null }, { ...nativeResponse, loginId: 'invalid' }, { ...nativeIdle, loginId }, { ...nativeIdle, privateToken: 'PRIVATE' }]) {
    nativeResponse = malformed
    await assert.rejects(native.status(), error => error.kind === 'invalid-response')
  }
  // Settings is one screen of topics; providers are one row of the Models topic, and old links still land there.
  const screen = fs.readFileSync(path.resolve(__dirname, '../src/settings/settings-screen.tsx'), 'utf8')
  assert.ok(screen.includes("providers: { group: 'models', focus: 'models.providers' }"), 'old Providers links open the Models topic at Providers')
  const models = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../src/settings/registry/models.json'), 'utf8'))
  const providers = models.sections.flatMap(section => section.settings).find(setting => setting.id === 'models.providers')
  assert.equal(providers.component, 'providers', 'provider management is the Providers row of Models')
  const blocks = fs.readFileSync(path.resolve(__dirname, '../src/settings/blocks.tsx'), 'utf8')
  assert.ok(blocks.includes('<GatewayProvidersSettings client={client} authStore={authStore} embedded />'))
  const header = fs.readFileSync(path.resolve(__dirname, '../src/components/gateway/header.tsx'), 'utf8')
  assert.ok(header.includes('gatewayPageNavigation'))
  const { gatewayPageNavigation } = load(path.resolve(__dirname, '../src/components/gateway/navigation.ts'))
  assert.deepEqual(gatewayPageNavigation('/settings', '?tab=providers').sections, [], 'Settings has no header tabs; its topics are in the screen')
  console.log('Provider control passed: separate subscription and API-key flows, exact verification, strict secret-free projections, dedicated Providers settings and late-read recovery.')
}
main().catch(error => { console.error(error); process.exitCode = 1 })
