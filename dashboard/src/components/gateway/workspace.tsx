import type { ReactNode } from 'react'
import type { GatewayOwnerClient } from '@/lib/gateway/owner'
import type { GatewayProposalClient } from '@/lib/gateway/proposals'
import type { GatewayOwnerState } from './owner-state'
import { Fragment, lazy, Suspense, useCallback, useLayoutEffect, useState } from 'react'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { useStore } from 'zustand'
import { Button } from '@/components/ui/button'
import { PageHeader } from '@/components/design-system/primitives'
import { ErrorBoundary } from '@/components/resilience/error-boundary'
import { WorkspaceError } from '@/components/resilience/error-fallbacks'
import { ChatSkeleton, PageSkeleton } from '@/components/resilience/skeletons'
import { ConnectionBanner } from '@/components/resilience/connection-banner'
import { GatewaySidebar } from './gateway-sidebar'
import { InboxAttentionProvider } from './inbox-attention'
import { GatewayHeader } from './header'
import { WorkspaceChromeProvider } from '@/components/design-system/workspace-chrome'
import { UniversalSearchProvider } from './universal-search'
import type { GatewayControlClient } from '@/lib/gateway/control'
import type { GatewayAuthStore } from '@/lib/gateway/auth-store'
import type { GatewayActivityClient } from '@/lib/gateway/activity'
import type { GatewayRuntimeClient } from '@/lib/gateway/runtime'
import { cn } from '@/lib/utils'
const GatewayRuntimeWorkspace = lazy(() => import('./runtime-workspace').then(module => ({ default: module.GatewayRuntimeWorkspace })))
import type { GatewayRuntimeWorkspaceState } from './runtime-state'
import type { GatewayActivityWorkspaceState } from './activity-state'
import type { GatewaySourcePrivacyState } from './source-privacy'
import { gatewayAgentSection, gatewaySystemSection, resolveGatewayRoute } from './navigation'
import { ConnectedWorkspaceShell } from './workspace-shell'
import { SessionDiscoveryProvider } from './session-discovery-provider'
import { useAppearanceSync } from '@/settings/appearance'
import { rememberOpenedChat } from '@/lib/recent-chats'
import { useRefreshState, useRefreshWiring } from './use-refresh'

// Chat-only header controls: they render inside the chat's Suspense, so the entry need not carry them.
const GatewayPrivacyControl = lazy(() => import('./privacy-control').then(module => ({ default: module.GatewayPrivacyControl })))
// The ? shortcut list arrives a moment after the first screen, so the entry need not carry it.
const ShortcutList = lazy(() => import('./shortcut-list').then(module => ({ default: module.ShortcutList })))
const GatewaySessionAccessControl = lazy(() => import('./session-access-control').then(module => ({ default: module.GatewaySessionAccessControl })))
const GatewayToolDrafts = lazy(() => import('./tool-drafts').then(module => ({ default: module.GatewayToolDrafts })))
const GatewayToolsInventory = lazy(() => import('./tools-inventory').then(module => ({ default: module.GatewayToolsInventory })))
const GatewayMcpWorkspace = lazy(() => import('./mcp-workspace').then(module => ({ default: module.GatewayMcpWorkspace })))
const GatewaySystemStatus = lazy(() => import('./system-status').then(module => ({ default: module.GatewaySystemStatus })))
const GatewayOwnerWorkspace = lazy(() => import('./owner-workspace').then(module => ({ default: module.GatewayOwnerWorkspace })))
const GatewayMemoryBeliefs = lazy(() => import('./memory-beliefs').then(module => ({ default: module.GatewayMemoryBeliefs })))
const GatewayOpenLoops = lazy(() => import('./open-loops-workspace').then(module => ({ default: module.GatewayOpenLoops })))
const GatewayMemoryCare = lazy(() => import('./memory-care').then(module => ({ default: module.GatewayMemoryCare })))
const GatewayMemoryWorkspace = lazy(() => import('./memory-workspace').then(module => ({ default: module.GatewayMemoryWorkspace })))
const SettingsScreen = lazy(() => import('@/settings/settings-screen').then(module => ({ default: module.SettingsScreen })))
const GatewaySetupProgress = lazy(() => import('./setup-progress').then(module => ({ default: module.GatewaySetupProgress })))
const GatewayActivityWorkspace = lazy(() => import('./activity-workspace').then(module => ({ default: module.GatewayActivityWorkspace })))
const GatewayAgentsWorkspace = lazy(() => import('./agents-workspace').then(module => ({ default: module.GatewayAgentsWorkspace })))
const GatewayTodayWorkspace = lazy(() => import('./today-workspace').then(module => ({ default: module.GatewayTodayWorkspace })))
const GatewayChatsWorkspace = lazy(() => import('./chats-workspace').then(module => ({ default: module.GatewayChatsWorkspace })))
const GatewayChatImport = lazy(() => import('./chat-import').then(module => ({ default: module.GatewayChatImport })))
const GatewayImportedChats = lazy(() => import('./imported-chats').then(module => ({ default: module.GatewayImportedChats })))
const GatewayProjectsWorkspace = lazy(() => import('./projects-workspace').then(module => ({ default: module.GatewayProjectsWorkspace })))
const GatewayArtifactsWorkspace = lazy(() => import('./artifacts-workspace').then(module => ({ default: module.GatewayArtifactsWorkspace })))
const GatewayJobsWorkspace = lazy(() => import('./jobs-workspace').then(module => ({ default: module.GatewayJobsWorkspace })))
const GatewayCharacterWorkspace = lazy(() => import('./character-workspace').then(module => ({ default: module.GatewayCharacterWorkspace })))
const GatewayHostInventoryWorkspace = lazy(() => import('./host-inventory-workspace').then(module => ({ default: module.GatewayHostInventoryWorkspace })))
const GatewayTeamsWorkspace = lazy(() => import('./teams-workspace').then(module => ({ default: module.GatewayTeamsWorkspace })))
const GatewayPromptTemplates = lazy(() => import('./prompt-templates-workspace').then(module => ({ default: module.GatewayPromptTemplates })))
const GatewaySkillsWorkspace = lazy(() => import('./skills-workspace').then(module => ({ default: module.GatewaySkillsWorkspace })))
const GatewayFilesystemWorkspace = lazy(() => import('./filesystem-workspace').then(module => ({ default: module.GatewayFilesystemWorkspace })))
const GatewayNativeSessionsPage = lazy(() => import('./native-sessions-page').then(module => ({ default: module.GatewayNativeSessionsPage })))
const GatewayServerServices = lazy(() => import('./server-services').then(module => ({ default: module.GatewayServerServices })))
const GatewayServerBackups = lazy(() => import('./server-backups').then(module => ({ default: module.GatewayServerBackups })))
const GatewayTerminalWorkspace = lazy(() => import('./terminal-workspace').then(module => ({ default: module.GatewayTerminalWorkspace })))
const GatewayShareCapture = lazy(() => import('./share-capture').then(module => ({ default: module.GatewayShareCapture })))

const workspaceFallback = <PageSkeleton label="Opening workspace…" />
const workspaceError = (props: Parameters<typeof WorkspaceError>[0]) => <WorkspaceError {...props} />

export function GatewayWorkspace({ runtime, activity, authStore, conversationState, activityState, sourcePrivacy, control, owner, ownerState, proposals, badge }: {
  /** A short marker shown beside the name, e.g. that this is a preview with sample data. */
  badge?: ReactNode
  owner: GatewayOwnerClient; ownerState: GatewayOwnerState; proposals: GatewayProposalClient
  control: GatewayControlClient
  runtime: GatewayRuntimeClient; activity: GatewayActivityClient; authStore: GatewayAuthStore
  conversationState: GatewayRuntimeWorkspaceState; activityState: GatewayActivityWorkspaceState
  sourcePrivacy: GatewaySourcePrivacyState
}) {
  const location = useLocation(), navigate = useNavigate(), [params] = useSearchParams()
  useAppearanceSync(control)
  useRefreshWiring(control, conversationState)
  // Refresh everything keys the routed screens, so each one reads again; the chat panel below is never keyed.
  const refreshEpoch = useRefreshState(state => state.epoch)
  const [harnessBySession, setHarnessBySession] = useState<Record<string, boolean>>({})
  const savedPrivacy = useCallback((id: string, disabled: boolean) => setHarnessBySession(current => ({ ...current, [id]: disabled })), [])
  const route = resolveGatewayRoute(location.pathname)
  const memoryActive = route === 'memory', modelsActive = route === 'settings'
  const homeActive = route === 'today', setupActive = route === 'setup', chatActive = route === 'chat', chatsActive = route === 'chats'
  const inboxActive = route === 'inbox', toolsActive = route === 'tools', agentsActive = route === 'agents'
  const companionSettingsActive = route === 'companion-settings', projectsActive = route === 'projects'
  const artifactsActive = route === 'artifacts', jobsActive = route === 'jobs', activityActive = route === 'activity'
  const systemActive = route === 'system', systemTab = gatewaySystemSection(location.search)
  const supported = route !== null
  const retainedTaskId = useStore(conversationState, value => value.taskIntent?.taskId)
  const dispatchBlocked = useStore(conversationState, value => !!value.operation)
  const requestedSession = params.get('session')
  const session = requestedSession && /^[A-Za-z0-9_-]{1,128}$/.test(requestedSession) ? requestedSession : null
  useLayoutEffect(() => {
    // The chat URL owns selection. Other routes retain the mounted conversation and its work.
    if (chatActive && conversationState.getState().selected !== session) conversationState.setState({ selected: session })
    // Home's "Jump back in" offers the chats opened last in this browser (ids only).
    if (chatActive && session) rememberOpenedChat(session)
  }, [chatActive, conversationState, session])
  const selectSession = useCallback((id: string | null) => navigate(id ? `/chat?session=${encodeURIComponent(id)}` : '/chat'), [navigate])
  const listChats = useCallback((signal?: AbortSignal) => runtime.listSessions({ signal }), [runtime])
  const signOut = async () => { if (await authStore.getState().logout()) window.location.reload() }
  // Chat and Memory own their header so their controls stay with workspace state.
  return <SessionDiscoveryProvider runtime={runtime} authStore={authStore} workspace={conversationState} privacy={sourcePrivacy}><UniversalSearchProvider client={control.search} authStore={authStore} workspace={conversationState} sourcePrivacy={sourcePrivacy}><WorkspaceChromeProvider><InboxAttentionProvider owner={owner} proposals={proposals} checks={control.jobs} changes={control.changeRequests} asks={control.asks} recall={control.recallNotices} conversationState={conversationState}><ConnectedWorkspaceShell runtime={runtime} conversationState={conversationState} sourcePrivacy={sourcePrivacy} badge={badge} header={chatActive || memoryActive ? <></> : <GatewayHeader />} sidebar={<GatewaySidebar conversationState={conversationState} badge={badge} />}>
    <ConnectionBanner probe={() => control.gatewayHealth()} />
    <ErrorBoundary resetKeys={[location.pathname, location.search]} fallback={workspaceError}><Suspense fallback={workspaceFallback}><Fragment key={refreshEpoch}>
      {homeActive && <GatewayTodayWorkspace runtime={runtime} activity={activity} owner={owner} proposals={proposals} control={control} />}
      {chatsActive && (params.get('view') === 'import' ? <GatewayChatImport client={control.imports} /> : params.get('view') === 'imported' ? <GatewayImportedChats client={control.imports} /> : <GatewayChatsWorkspace runtime={runtime} authStore={authStore} conversationState={conversationState} sourcePrivacy={sourcePrivacy} imports={control.imports} chatNames={control.chatNames} chatForget={control.chatForget} />)}
      {setupActive && <GatewaySetupProgress client={control} />}
      {inboxActive && <div className="min-h-0 flex-1"><GatewayOwnerWorkspace client={owner} proposals={proposals} checks={control.jobs} changes={control.changeRequests} asks={control.asks} recall={control.recallNotices} shared={control.shared} drafts={control.editorDrafts} access={control.access} updates={{ client: control.updates, hostOps: control.hostOps }} quiet={control.quietWeeks} settings={control.settings} state={ownerState} active /></div>}
      {toolsActive && (params.get("view") === "mcp" ? <GatewayMcpWorkspace client={control.mcp} /> : params.get("draft") || params.get("view") === "drafts" ? <GatewayToolDrafts key={params.get("draft") ?? "list"} client={control.editorDrafts} changes={control.changeRequests} /> : <GatewayToolsInventory client={control} />)}
      {systemActive && (systemTab === 'overview' ? <GatewaySystemStatus client={control} /> : systemTab === 'services' ? <GatewayServerServices client={control.hostOps} /> : systemTab === 'backups' ? <GatewayServerBackups client={control.hostOps} /> : systemTab === 'terminal' ? <GatewayTerminalWorkspace client={control.terminal} /> : systemTab === 'native-sessions' ? <GatewayNativeSessionsPage control={control} authStore={authStore} /> : systemTab === 'files' ? <GatewayFilesystemWorkspace client={control.filesystem} /> : <GatewayHostInventoryWorkspace client={control.hostInventory} section={systemTab as 'processes' | 'ports' | 'containers'} />)}
      {memoryActive && (new URLSearchParams(location.search).get('view') === 'care' ? <GatewayMemoryCare client={control.memoryCare} /> : new URLSearchParams(location.search).get('view') === 'beliefs' ? <GatewayMemoryBeliefs client={control.memoryBeliefs} uses={control.memoryUses} /> : <GatewayMemoryWorkspace client={control} authStore={authStore} sourcePrivacy={sourcePrivacy} />)}
      {modelsActive && <SettingsScreen client={control} authStore={authStore} onSignOut={() => void signOut()} />}
      {agentsActive && (location.pathname.replace(/\/+$/, '') === '/agents' && gatewayAgentSection(location.search) === 'templates' ? <GatewayPromptTemplates client={control.promptTemplates} /> : location.pathname.replace(/\/+$/, '') === '/agents' && gatewayAgentSection(location.search) === 'skills' ? <GatewaySkillsWorkspace client={control.skills} /> : location.pathname.replace(/\/+$/, '') === '/agents' && gatewayAgentSection(location.search) === 'teams' ? <GatewayTeamsWorkspace control={control} runtime={runtime} /> : <GatewayAgentsWorkspace client={control} />)}
      {companionSettingsActive && (params.get('tab') === 'harness' ? <GatewayAgentsWorkspace client={control} companion /> : <GatewayCharacterWorkspace client={control} />)}
      {projectsActive && <GatewayProjectsWorkspace control={control} runtime={runtime} activity={activity} />}
      {route === 'loops' && <GatewayOpenLoops client={control.openLoops} chats={listChats} />}
      {route === 'share' && <GatewayShareCapture client={control.shared} />}
      {artifactsActive && <GatewayArtifactsWorkspace control={control} activity={activity} />}
      {jobsActive && <GatewayJobsWorkspace control={control} />}
    </Fragment></Suspense></ErrorBoundary>
    {!supported && <div className="space-y-3 p-6"><PageHeader title="This page isn’t available yet" density="compact" /><p className="text-sm text-muted-foreground">Nothing is wrong. This part of Conker isn’t built yet.</p><Button variant="outline" render={<Link to="/overview" />}>Go to Home</Button></div>}
    <div className={cn('min-h-0 flex-1 flex-col', chatActive ? 'flex' : 'hidden')} aria-hidden={!chatActive}><ErrorBoundary resetKeys={[session]} fallback={workspaceError}><Suspense fallback={chatActive ? <ChatSkeleton /> : null}><GatewayRuntimeWorkspace headerExtra={session ? <><GatewaySessionAccessControl key={`access:${session}`} client={control} sessionId={session} disabled={dispatchBlocked} /><GatewayPrivacyControl key={`privacy:${session}`} client={control} sessionId={session} disabled={dispatchBlocked} onPrivacy={savedPrivacy} /></> : null} harnessBySession={harnessBySession} control={control} client={runtime} activityClient={activity} authStore={authStore} state={conversationState} sourcePrivacy={sourcePrivacy} visible={chatActive} onSelectSession={selectSession} /></Suspense></ErrorBoundary></div>
    {activityActive && <ErrorBoundary resetKeys={[location.search]} fallback={workspaceError}><Suspense fallback={workspaceFallback}><div className="min-h-0 flex-1"><GatewayActivityWorkspace client={activity} runtime={runtime} state={activityState} sourcePrivacy={sourcePrivacy} active dispatchBlocked={dispatchBlocked} retainedTaskId={retainedTaskId} onWork={task => {
      if (conversationState.getState().operation) return
      activityState.setState({ notice: null })
      const prior = conversationState.getState().taskIntent
      const intent = prior ? { ...prior, open: true } : { taskId: task.id, sessionId: task.sessionId, open: true }
      conversationState.setState({ selected: intent.sessionId, taskIntent: intent })
      selectSession(intent.sessionId)
    }} /></div></Suspense></ErrorBoundary>}
    <Suspense fallback={null}><ShortcutList /></Suspense>
  </ConnectedWorkspaceShell></InboxAttentionProvider></WorkspaceChromeProvider></UniversalSearchProvider></SessionDiscoveryProvider>
}
