import { useEffect, useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { Archive, History, Play, Plus, RotateCcw, Save, SquareArrowOutUpRight, Trash2, Users } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { ConfirmationDialog, FilterChip, FormActions, ListCard, ListLine, ListLineMenu, OverlayBody, PageHeader, TaskDialogContent } from '@/components/design-system'
import { useListSelection } from '@/components/design-system/list-selection'
import { byName, byNewest, useListView } from '@/components/design-system/list-view'
import { runBulk } from '@/components/design-system/list-bulk'
import { GatewayPageFrame } from './page-frame'
import { TeamRunDialog, TeamRunsSection } from './team-runs'
import { StartTeamRunDialog } from './team-run-start'
import type { AgentProfile, GatewayControlClient } from '@/lib/gateway/control'
import type { GatewayRuntimeClient, RuntimeSession } from '@/lib/gateway/runtime'
import { gatewayError } from '@/lib/gateway/transport'
import { GatewayTeamMutationError, type GatewayTeam, type GatewayTeamDefinition, type GatewayTeamRevision, type GatewayTeamSummary } from '@/lib/gateway/teams'

type Role = GatewayTeamDefinition['roles'][number]
const agentStateLabels = { available: 'Agents available', unavailable: 'An agent is unavailable', 'selection-conflict': 'Agent choices conflict' } as const
const blank: GatewayTeamDefinition = { name: '', objective: '', roles: [], handoffs: [], budget: { maxTurns: 8, maxTokens: 16_000, maxCostCents: 0, maxHandoffs: 4 } }
const role = (): Role => ({ id: `role_${crypto.randomUUID().slice(0, 8)}`, name: '', agentId: '', instructions: '', toolIds: [], memory: { scope: 'none', memoryIds: [] }, context: { mode: 'task_only', sourceIds: [] }, budget: { maxTurns: 2, maxTokens: 2000, maxCostCents: 0 } })
const handoff = (roles: Role[]): GatewayTeamDefinition['handoffs'][number] => ({ id: `handoff_${crypto.randomUUID().slice(0, 8)}`, fromRoleId: roles[0].id, toRoleId: roles[1].id, condition: '', payload: 'result_and_citations', maxTransfers: 1 })
const mutationMessage = (error: unknown) => error instanceof GatewayTeamMutationError ? error.message : gatewayError(error).message
const summaryOf = (saved: GatewayTeam): GatewayTeamSummary => ({ schemaVersion: 1, id: saved.id, revision: saved.revision, name: saved.name, archived_at: saved.archived_at, created_at: saved.created_at, updated_at: saved.updated_at, authority: 'none', execution: 'configuration-only', contentIncluded: false, reference_validation: 'external-references-unverified' })

const TEAM_TEXT = (item: GatewayTeamSummary) => [item.name]
const TEAM_SORTS = {
  name: { label: 'Name', compare: byName((item: GatewayTeamSummary) => item.name) },
  updated: { label: 'Recently changed', compare: byNewest((item: GatewayTeamSummary) => item.updated_at) },
  created: { label: 'Newest', compare: byNewest((item: GatewayTeamSummary) => item.created_at) },
}
const teamCount = (count: number) => count === 1 ? 'Team' : `${count} teams`

type AnyBudget = GatewayTeamDefinition['budget'] | Role['budget']
function BudgetFields({ value, onChange, handoffs = false }: { value: AnyBudget; onChange: (value: AnyBudget) => void; handoffs?: boolean }) {
  const fields = [{ key: 'maxTurns', label: 'Turns', min: 1, max: 200 }, { key: 'maxTokens', label: 'Tokens', min: 1, max: 1_000_000 }, { key: 'maxCostCents', label: 'Money limit (cents)', min: 0, max: 1_000_000 }] as const
  return <div className={`grid gap-4 ${handoffs ? 'sm:grid-cols-4' : 'sm:grid-cols-3'}`}>{fields.map(field => <div key={field.key} className="space-y-2"><Label>{field.label}</Label><Input type="number" required min={field.min} max={field.max} value={value[field.key]} onChange={event => onChange({ ...value, [field.key]: Number(event.target.value) })} /></div>)}{handoffs && 'maxHandoffs' in value && <div className="space-y-2"><Label>Handoffs</Label><Input type="number" required min={0} max={100} value={value.maxHandoffs} onChange={event => onChange({ ...value, maxHandoffs: Number(event.target.value) })} /></div>}</div>
}

function ChoiceList({ label, value, options, onChange }: { label: string; value: string[]; options: { id: string; label: string }[]; onChange: (value: string[]) => void }) {
  const unavailable = value.filter(id => !options.some(option => option.id === id))
  return <fieldset className="space-y-2"><legend className="text-sm font-medium">{label}</legend><div className="max-h-40 space-y-2 overflow-y-auto border p-3">{options.map(option => <label key={option.id} className="flex items-start gap-3 text-sm"><Checkbox checked={value.includes(option.id)} onCheckedChange={checked => onChange(checked === true ? [...value, option.id] : value.filter(id => id !== option.id))} /><span className="min-w-0 break-words">{option.label}</span></label>)}{unavailable.map(id => <label key={id} className="flex items-start gap-3 text-sm text-muted-foreground"><Checkbox checked onCheckedChange={() => onChange(value.filter(item => item !== id))} /><span className="break-all">Unavailable reference · {id}</span></label>)}{!options.length && !unavailable.length && <p className="text-xs text-muted-foreground">No available selections.</p>}</div></fieldset>
}

function TeamEditor({ initial, agents, sessions, onSave, onCancel, onDirtyChange }: { initial?: GatewayTeam; agents: AgentProfile[]; sessions: RuntimeSession[]; onSave: (definition: GatewayTeamDefinition) => Promise<void>; onCancel: () => void; onDirtyChange?: (dirty: boolean) => void }) {
  const [value, setValue] = useState<GatewayTeamDefinition>(initial?.definition ?? blank)
  const [pending, setPending] = useState(false), [error, setError] = useState<string | null>(null)
  const dirty = JSON.stringify(value) !== JSON.stringify(initial?.definition ?? blank)
  useEffect(() => { onDirtyChange?.(dirty) }, [dirty, onDirtyChange])
  const updateRole = (id: string, patch: Partial<Role>) => setValue(current => ({ ...current, roles: current.roles.map(item => item.id === id ? { ...item, ...patch } : item) }))
  const allocation = value.roles.reduce((total, item) => ({ turns: total.turns + item.budget.maxTurns, tokens: total.tokens + item.budget.maxTokens, cost: total.cost + item.budget.maxCostCents }), { turns: 0, tokens: 0, cost: 0 })
  const submit = async (event: FormEvent) => { event.preventDefault(); setPending(true); setError(null); try { await onSave(value) } catch (cause) { setError(mutationMessage(cause)) } finally { setPending(false) } }
  return <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col"><OverlayBody><div className="space-y-7">
    <div className="grid gap-5 sm:grid-cols-2"><div className="space-y-2"><Label htmlFor="team-name">Team name</Label><Input id="team-name" required maxLength={80} value={value.name} onChange={event => setValue({ ...value, name: event.target.value })} /></div><div className="space-y-2"><Label htmlFor="team-objective">Shared objective</Label><Textarea id="team-objective" required maxLength={2000} value={value.objective} onChange={event => setValue({ ...value, objective: event.target.value })} /></div></div>
    <fieldset className="space-y-4 border-t pt-5"><legend className="pr-3 text-sm font-semibold">Total limits</legend><BudgetFields handoffs value={value.budget} onChange={budget => setValue({ ...value, budget: budget as GatewayTeamDefinition['budget'] })} /><p className="text-xs text-muted-foreground">Allocated: {allocation.turns} turns · {allocation.tokens.toLocaleString()} tokens · {allocation.cost} cents. At 0 cents the team can’t use anything that costs money.</p></fieldset>
    <section className="space-y-4" aria-labelledby="team-roles"><div className="flex flex-wrap items-center justify-between gap-3"><div><h3 id="team-roles" className="text-sm font-semibold">Roles</h3><p className="mt-1 text-xs text-muted-foreground">Each role is one of your agents with its own job. Roles don’t share tools or memory.</p></div><Button type="button" variant="outline" size="sm" disabled={value.roles.length >= 12} onClick={() => setValue({ ...value, roles: [...value.roles, role()] })}><Plus />Add role</Button></div>
      <div className="space-y-4">{value.roles.map((item, index) => { const selected = agents.find(agent => agent.id === item.agentId), allowedMemory = selected?.configuration.memory; return <details key={item.id} open={value.roles.length === 1 || undefined} className="border p-4"><summary className="cursor-pointer text-sm font-medium">{item.name || `Role ${index + 1}`} · {selected?.configuration.name ?? 'Choose an agent'}</summary><div className="mt-5 space-y-5">
        <div className="grid gap-4 sm:grid-cols-2"><div className="space-y-2"><Label>Role name</Label><Input required maxLength={80} value={item.name} onChange={event => updateRole(item.id, { name: event.target.value })} /></div><div className="space-y-2"><Label>Assigned agent</Label><Select value={item.agentId} onValueChange={agentId => { if (agentId !== null) updateRole(item.id, { agentId, toolIds: [], memory: { scope: 'none', memoryIds: [] } }) }} items={[...agents.filter(agent => agent.archived_at === null).map((agent) => ({ value: agent.id, label: agent.configuration.name }))]}><SelectTrigger className="w-full"><SelectValue placeholder="Choose an agent" /></SelectTrigger><SelectContent>{agents.filter(agent => agent.archived_at === null).map(agent => <SelectItem key={agent.id} value={agent.id}>{agent.configuration.name}</SelectItem>)}</SelectContent></Select></div></div>
        <div className="space-y-2"><Label>Extra instructions for this team</Label><Textarea required maxLength={8000} className="min-h-28" value={item.instructions} onChange={event => updateRole(item.id, { instructions: event.target.value })} /></div>
        <div className="grid items-start gap-5 sm:grid-cols-2"><ChoiceList label="Agent tools" value={item.toolIds} options={(selected?.configuration.toolIds ?? []).map(id => ({ id, label: id }))} onChange={toolIds => updateRole(item.id, { toolIds })} /><div className="space-y-3"><Label>Memory scope</Label><Select value={item.memory.scope} onValueChange={scope => { if (scope !== null) updateRole(item.id, { memory: { scope, memoryIds: scope === 'selected' ? item.memory.memoryIds : [] } }) }} items={[{ value: "none", label: "No memory" }, ...(allowedMemory?.scope === 'owner' ? [{ value: "owner", label: "Across my chats" }] : []), ...(allowedMemory?.scope === 'conversation' || allowedMemory?.scope === 'owner' ? [{ value: "conversation", label: "Conversation context" }] : []), ...(allowedMemory?.scope === 'selected' ? [{ value: "selected", label: "Selected records" }] : [])]}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="none">No memory</SelectItem>{allowedMemory?.scope === 'owner' && <SelectItem value="owner">Across my chats</SelectItem>}{(allowedMemory?.scope === 'conversation' || allowedMemory?.scope === 'owner') && <SelectItem value="conversation">Conversation context</SelectItem>}{allowedMemory?.scope === 'selected' && <SelectItem value="selected">Selected records</SelectItem>}</SelectContent></Select>{item.memory.scope === 'selected' && <ChoiceList label="Memory records" value={item.memory.memoryIds} options={(allowedMemory?.memoryIds ?? []).map(id => ({ id, label: id }))} onChange={memoryIds => updateRole(item.id, { memory: { ...item.memory, memoryIds } })} />}</div></div>
        <div className="space-y-3"><Label>Additional context</Label><Select value={item.context.mode} onValueChange={mode => { if (mode !== null) updateRole(item.id, { context: { mode, sourceIds: mode === 'selected' ? item.context.sourceIds : [] } }) }} items={[{ value: "task_only", label: "Task context only" }, { value: "selected", label: "Selected conversations" }]}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="task_only">Task context only</SelectItem><SelectItem value="selected">Selected conversations</SelectItem></SelectContent></Select>{item.context.mode === 'selected' && <ChoiceList label="Conversation references" value={item.context.sourceIds} options={sessions.filter(session => session.status !== 'forgotten').map(session => ({ id: `session:${session.id}`, label: session.title || 'Untitled conversation' }))} onChange={sourceIds => updateRole(item.id, { context: { ...item.context, sourceIds } })} />}</div>
        <BudgetFields value={item.budget} onChange={budget => updateRole(item.id, { budget: budget as Role['budget'] })} />
        <Button type="button" variant="outline" onClick={() => setValue(current => ({ ...current, roles: current.roles.filter(role => role.id !== item.id), handoffs: current.handoffs.filter(edge => edge.fromRoleId !== item.id && edge.toRoleId !== item.id) }))}><Trash2 />Remove role</Button>
      </div></details> })}</div>
    </section>
    <section className="space-y-4" aria-labelledby="team-handoffs"><div className="flex flex-wrap items-center justify-between gap-3"><div><h3 id="team-handoffs" className="text-sm font-semibold">Handoffs</h3><p className="mt-1 text-xs text-muted-foreground">Only the agreed result is passed on. Sign-ins, memory and permissions are never handed over.</p></div><Button type="button" variant="outline" size="sm" disabled={value.roles.length < 2 || value.handoffs.length >= 30} onClick={() => setValue({ ...value, handoffs: [...value.handoffs, handoff(value.roles)] })}><Plus />Add handoff</Button></div>
      <div className="space-y-4">{value.handoffs.map((edge, index) => { const update = (patch: Partial<typeof edge>) => setValue(current => ({ ...current, handoffs: current.handoffs.map(item => item.id === edge.id ? { ...item, ...patch } : item) })); return <fieldset key={edge.id} className="space-y-4 border p-4"><legend className="px-1 text-sm font-medium">Handoff {index + 1}</legend><div className="grid gap-4 sm:grid-cols-2"><div className="space-y-2"><Label>From</Label><Select value={edge.fromRoleId} onValueChange={fromRoleId => { if (fromRoleId !== null) update({ fromRoleId }) }} items={[...value.roles.map((role) => ({ value: role.id, label: role.name || role.id }))]}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{value.roles.map(role => <SelectItem key={role.id} value={role.id}>{role.name || role.id}</SelectItem>)}</SelectContent></Select></div><div className="space-y-2"><Label>To</Label><Select value={edge.toRoleId} onValueChange={toRoleId => { if (toRoleId !== null) update({ toRoleId }) }} items={[...value.roles.filter(role => role.id !== edge.fromRoleId).map((role) => ({ value: role.id, label: role.name || role.id }))]}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{value.roles.filter(role => role.id !== edge.fromRoleId).map(role => <SelectItem key={role.id} value={role.id}>{role.name || role.id}</SelectItem>)}</SelectContent></Select></div></div><div className="space-y-2"><Label>Handoff condition</Label><Textarea required maxLength={1000} value={edge.condition} onChange={event => update({ condition: event.target.value })} /></div><div className="grid gap-4 sm:grid-cols-2"><div className="space-y-2"><Label>Content</Label><Select value={edge.payload} onValueChange={payload => { if (payload !== null) update({ payload }) }} items={[{ value: "result_only", label: "Result only" }, { value: "result_and_citations", label: "Result and citations" }]}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="result_only">Result only</SelectItem><SelectItem value="result_and_citations">Result and citations</SelectItem></SelectContent></Select></div><div className="space-y-2"><Label>Maximum transfers</Label><Input type="number" required min={1} max={100} value={edge.maxTransfers} onChange={event => update({ maxTransfers: Number(event.target.value) })} /></div></div><Button type="button" variant="outline" onClick={() => setValue(current => ({ ...current, handoffs: current.handoffs.filter(item => item.id !== edge.id) }))}><Trash2 />Remove handoff</Button></fieldset> })}</div>
    </section>
  </div></OverlayBody><FormActions inset description={error ? <span role="alert" className="text-destructive-foreground">{error}</span> : 'Saving only stores the setup. It never starts a team.'}><Button type="button" variant="outline" disabled={pending} onClick={onCancel}>Cancel</Button><Button type="submit" disabled={pending || !value.name.trim() || !value.objective.trim() || !value.roles.length}><Save />{pending ? 'Saving…' : 'Save team'}</Button></FormActions></form>
}

function TeamDefinition({ value, agents }: { value: GatewayTeamDefinition; agents: AgentProfile[] }) {
  return <div className="space-y-5"><div><h3 className="text-base font-semibold">{value.name}</h3><p className="mt-1 whitespace-pre-wrap text-sm text-muted-foreground">{value.objective}</p></div><p className="text-xs text-muted-foreground">Maximum {value.budget.maxTurns} turns · {value.budget.maxTokens.toLocaleString()} tokens · {value.budget.maxCostCents} cents · {value.budget.maxHandoffs} handoffs</p><div className="divide-y border-y">{value.roles.map(role => <div key={role.id} className="py-4"><p className="text-sm font-medium">{role.name} · {agents.find(agent => agent.id === role.agentId)?.configuration.name ?? role.agentId}</p><p className="mt-1 whitespace-pre-wrap text-sm">{role.instructions}</p><p className="mt-2 text-xs text-muted-foreground">{role.toolIds.length} tools · {role.memory.scope} memory · {role.context.mode.replace('_', ' ')} · {role.budget.maxTurns} turns</p></div>)}</div>{value.handoffs.length > 0 && <div className="space-y-3"><h4 className="text-sm font-semibold">Handoffs</h4>{value.handoffs.map(edge => <div key={edge.id} className="text-sm"><p className="font-medium">{value.roles.find(role => role.id === edge.fromRoleId)?.name} → {value.roles.find(role => role.id === edge.toRoleId)?.name}</p><p className="mt-1 text-muted-foreground">{edge.condition} · {edge.payload.replaceAll('_', ' ')} · up to {edge.maxTransfers}</p></div>)}</div>}</div>
}

export function GatewayTeamsWorkspace({ control, runtime }: { control: GatewayControlClient; runtime: GatewayRuntimeClient }) {
  const [params, setParams] = useSearchParams(), selectedId = params.get('team'), runParam = params.get('run'), runId = runParam && /^teamrun_[0-9a-f]{32}$/.test(runParam) ? runParam : null
  const openRun = (id: string | null) => { const next = new URLSearchParams(params); if (id) next.set('run', id); else next.delete('run'); setParams(next) }
  const [teams, setTeams] = useState<Awaited<ReturnType<typeof control.teams.list>>['results'] | null>(null), [agents, setAgents] = useState<AgentProfile[]>([]), [sessions, setSessions] = useState<RuntimeSession[]>([])
  const [error, setError] = useState<string | null>(null), [selected, setSelected] = useState<GatewayTeam | null>(null), [history, setHistory] = useState<GatewayTeamRevision | null>(null), [reload, setReload] = useState(0)
  const [editing, setEditing] = useState<GatewayTeam | 'new' | null>(null), [archive, setArchive] = useState<GatewayTeam | null>(null), [pending, setPending] = useState(false), [discard, setDiscard] = useState(false), [editorDirty, setEditorDirty] = useState(false)
  const [starting, setStarting] = useState<GatewayTeam | null>(null)
  const [filter, setFilter] = useState<'active' | 'archived'>('active'), [writing, setWriting] = useState(false)
  useEffect(() => {
    let active = true
    Promise.all([control.teams.list(), control.agents(), runtime.listSessions()]).then(([page, profiles, chats]) => {
      if (active) { setTeams(page.results); setAgents(profiles); setSessions(chats) }
    }).catch(cause => { if (active) setError(gatewayError(cause).message) })
    return () => { active = false }
  }, [control, runtime, reload])
  useEffect(() => {
    if (!selectedId || !/^team_[0-9a-f]{32}$/.test(selectedId)) return
    const controller = new AbortController()
    control.teams.get(selectedId, controller.signal).then(value => { if (!controller.signal.aborted) setSelected(value) }).catch(cause => { if (!controller.signal.aborted) setError(gatewayError(cause).message) })
    return () => controller.abort()
  }, [control, selectedId])
  const save = async (definition: GatewayTeamDefinition) => { const saved = editing === 'new' ? await control.teams.create(definition) : await control.teams.update(editing!.id, definition, editing!.revision); setTeams(current => current ? [...current.filter(item => item.id !== saved.id), summaryOf(saved)].sort((a, b) => a.name.localeCompare(b.name)) : current); setSelected(saved); setEditing(null); setEditorDirty(false); const next = new URLSearchParams(params); next.set('team', saved.id); setParams(next) }
  const archivedCount = (teams ?? []).filter(item => item.archived_at !== null).length
  // Archived teams get their own chip only once there are some.
  const showing = archivedCount ? filter : 'active'
  const view = useListView((teams ?? []).filter(item => (item.archived_at !== null) === (showing === 'archived')), { text: TEAM_TEXT, sorts: TEAM_SORTS })
  const visible = view.rows
  const selection = useListSelection(visible.map(item => item.id))
  const setArchived = async (items: GatewayTeamSummary[], archived: boolean, undo = true): Promise<void> => {
    if (!items.length) return
    setWriting(true); setError(null)
    try {
      const done = await runBulk(items, item => control.teams.setArchived(item.id, archived, item.revision).then(summaryOf), { done: count => `${teamCount(count)} ${archived ? 'archived' : 'restored'}`, failed: archived ? 'Some teams were not archived' : 'Some teams were not restored' },
        undo ? results => void setArchived(results, !archived, false) : undefined)
      setTeams(current => current?.map(item => done.find(saved => saved.id === item.id) ?? item) ?? current)
      selection.stop()
    } finally { setWriting(false) }
  }
  const confirmArchive = async () => {
    if (!archive) return
    setPending(true); setError(null)
    try {
      const saved = await control.teams.setArchived(archive.id, archive.archived_at === null, archive.revision)
      setSelected(saved); setTeams(current => current?.map(item => item.id === saved.id ? summaryOf(saved) : item) ?? current); setArchive(null)
    } catch (cause) { setError(mutationMessage(cause)) } finally { setPending(false) }
  }
  const inspectRevision = async (number: number) => { if (!selected) return; setPending(true); setError(null); try { setHistory(await control.teams.revision(selected.id, number)) } catch (cause) { setError(gatewayError(cause).message) } finally { setPending(false) } }
  const chip = (value: typeof filter, text: string, count: number) => <FilterChip key={value} active={showing === value} count={count} onClick={() => { selection.stop(); setFilter(value) }}>{text}</FilterChip>
  const picked = visible.filter(item => selection.has(item.id))
  const rowMenu = (item: GatewayTeamSummary) => <ListLineMenu label={`More actions for ${item.name}`}>
    <DropdownMenuItem render={<Link to={`/agents?tab=teams&team=${item.id}`} />}><SquareArrowOutUpRight aria-hidden="true" />Open</DropdownMenuItem>
    {item.archived_at === null
      ? <DropdownMenuItem disabled={writing} onClick={() => void setArchived([item], true)}><Archive aria-hidden="true" />Archive</DropdownMenuItem>
      : <DropdownMenuItem disabled={writing} onClick={() => void setArchived([item], false)}><RotateCcw aria-hidden="true" />Restore</DropdownMenuItem>}
  </ListLineMenu>
  return <GatewayPageFrame><div className="space-y-6"><PageHeader actionsOnly title="Teams" description="Put saved agents together, each with its own role and handoff. Saving a team grants no permissions and starts no work." density="compact" actions={<Button onClick={() => setEditing('new')}><Plus />New team</Button>} />
    {error && <p role="alert" className="text-sm text-destructive-foreground">{error}</p>}
    {!teams && error ? <div className="space-y-3"><Button variant="outline" onClick={() => { setError(null); setReload(value => value + 1) }}><RotateCcw />Retry loading teams</Button></div> : !teams ? <p role="status" className="text-sm text-muted-foreground">Loading teams…</p> : <ListCard count={visible.length} unit={visible.length === 1 ? 'team' : 'teams'}
      query={view.query} onQueryChange={view.setQuery} label="Search teams" placeholder="Search teams" sort={view.sort} selection={selection}
      bulkActions={showing === 'archived'
        ? <Button type="button" size="sm" variant="outline" disabled={!picked.length || writing} onClick={() => void setArchived(picked, false)}><RotateCcw />Restore</Button>
        : <Button type="button" size="sm" variant="outline" disabled={!picked.length || writing} onClick={() => void setArchived(picked, true)}><Archive />Archive</Button>}
      filters={archivedCount ? <>{chip('active', 'Active', (teams?.length ?? 0) - archivedCount)}{chip('archived', 'Archived', archivedCount)}</> : undefined}
      emptyTitle={view.query.trim() ? 'No matching teams' : showing === 'archived' ? 'No archived teams' : 'No teams yet'} emptyDescription={showing === 'archived' ? 'Archived teams keep their versions.' : 'Create a team from saved agents. Then open it and give it a task.'}
      emptyAction={showing === 'archived' || view.query.trim() ? undefined : <Button onClick={() => setEditing('new')}><Plus />New team</Button>} icon={<Users />}>
      {visible.map(item => <ListLine key={item.id} id={item.id} selection={selection} actions={rowMenu(item)} to={`/agents?tab=teams&team=${item.id}`} icon={<Users />} title={item.name}
        sub={item.archived_at === null ? 'Saved setup' : 'Archived setup'} meta={`Version ${item.revision}`} />)}
    </ListCard>}
    <TeamRunsSection control={control} shownRun={runId} onOpen={openRun} />
  </div>
  {starting && <StartTeamRunDialog control={control} runtime={runtime} team={starting} onClose={() => setStarting(null)} onStarted={id => { setStarting(null); setSelected(null); const next = new URLSearchParams(params); next.delete('team'); next.set('run', id); setParams(next) }} />}
  <TeamRunDialog key={runId ?? 'none'} control={control} runId={runId} onClose={() => openRun(null)} />
  <Dialog open={Boolean(selectedId) && editing === null && starting === null} onOpenChange={open => { if (!open) { const next = new URLSearchParams(params); next.delete('team'); setParams(next); setSelected(null) } }}><TaskDialogContent title={selected?.definition.name ?? 'Team'} description="Its setup and every earlier version" size="wide">{selected ? <div className="flex min-h-0 flex-1 flex-col"><OverlayBody><div className="space-y-6"><div className="flex flex-wrap items-center gap-2"><Badge variant={selected.archived_at ? 'secondary' : 'outline'}>{selected.archived_at ? 'Archived' : 'Saved setup'}</Badge><Badge variant="outline">{agentStateLabels[selected.agentReferenceState]}</Badge><span className="text-xs text-muted-foreground">Version {selected.revision}</span></div><TeamDefinition value={selected.definition} agents={agents} /><section className="space-y-3 border-t pt-5"><h3 className="text-sm font-semibold">Earlier versions</h3><HistoryList control={control} team={selected} pending={pending} onInspect={inspectRevision} /></section>{error && <p role="alert" className="text-sm text-destructive-foreground">{error}</p>}</div></OverlayBody><FormActions inset description={selected.archived_at ? undefined : 'Nothing runs until you start the first role.'}><Button variant="outline" disabled={pending} onClick={() => setArchive(selected)}>{selected.archived_at ? <RotateCcw /> : <Archive />}{selected.archived_at ? 'Restore' : 'Archive'}</Button>{!selected.archived_at && <Button disabled={pending} variant="outline" onClick={() => setEditing(selected)}>Edit team</Button>}{!selected.archived_at && <Button disabled={pending} onClick={() => setStarting(selected)}><Play />Give a task</Button>}</FormActions></div> : <p role="status" className="p-6 text-sm text-muted-foreground">Loading team…</p>}</TaskDialogContent></Dialog>
  <Dialog open={editing !== null} onOpenChange={open => !open && (editorDirty ? setDiscard(true) : setEditing(null))}><TaskDialogContent title={editing === 'new' ? 'New team' : 'Edit team'} description="Define roles, limits, context, and explicit handoffs." size="wide"><TeamEditor initial={editing === 'new' ? undefined : editing ?? undefined} agents={agents} sessions={sessions} onDirtyChange={setEditorDirty} onSave={save} onCancel={() => (editorDirty ? setDiscard(true) : setEditing(null))} /></TaskDialogContent></Dialog>
  <ConfirmationDialog open={discard} onOpenChange={open => !open && setDiscard(false)} title="Discard team changes?" description="Your unsaved roles, handoffs, and budgets will be lost." actionLabel="Discard changes" pending={false} onConfirm={() => { setDiscard(false); setEditorDirty(false); setEditing(null) }} />
  <Dialog open={history !== null} onOpenChange={open => !open && setHistory(null)}><TaskDialogContent title={history ? `${history.name} · revision ${history.revision}` : 'Historical team'} description="An earlier version, as it was saved; it doesn’t show whether those agents still exist." size="wide">{history && <OverlayBody><TeamDefinition value={history.definition} agents={agents} /></OverlayBody>}</TaskDialogContent></Dialog>
  <ConfirmationDialog open={archive !== null} onOpenChange={open => !open && setArchive(null)} title={archive?.archived_at ? `Restore ${archive?.definition.name}?` : `Archive ${archive?.definition.name}?`} description={archive?.archived_at ? 'Current agent references and narrowed selections will be revalidated before the team returns to active configuration.' : 'The team and its versions are kept, but it leaves your active teams.'} actionLabel={archive?.archived_at ? 'Restore team' : 'Archive team'} actionVariant={archive?.archived_at ? 'default' : 'destructive'} pending={pending} error={error} onConfirm={() => void confirmArchive()} />
  </GatewayPageFrame>
}

function HistoryList({ control, team, pending, onInspect }: { control: GatewayControlClient; team: GatewayTeam; pending: boolean; onInspect: (revision: number) => void }) {
  const [rows, setRows] = useState<number[] | null>(null)
  useEffect(() => { let active = true; control.teams.history(team.id).then(value => active && setRows(value.results.map(item => item.revision).reverse())).catch(() => active && setRows([])); return () => { active = false } }, [control, team.id, team.revision])
  if (rows === null) return <p className="text-sm text-muted-foreground">Loading revisions…</p>
  return rows.length ? <div className="flex flex-wrap gap-2">{rows.map(number => <Button key={number} variant="outline" size="sm" disabled={pending} onClick={() => onInspect(number)}><History />Version {number}</Button>)}</div> : <p className="text-sm text-muted-foreground">Earlier versions are unavailable.</p>
}
