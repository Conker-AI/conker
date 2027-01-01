import { useCallback, useEffect, useMemo, useState } from 'react'
import { Box, CircleAlert, Clock3, Cpu, Network, RefreshCw, ShieldCheck } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { PageHeader, WorkspaceAction } from '@/components/design-system/primitives'
import { GatewayPageFrame } from './page-frame'
import { gatewayError } from '@/lib/gateway/transport'
import { createHostInventoryRequestId, type GatewayConfiguredTargets, type GatewayHostInventory, type GatewayHostInventoryClient } from '@/lib/gateway/host-inventory'
import { formatDateTime } from '@/lib/date-format'

const storageKey = 'conker:last-host-inventory-request'
const labels = { processes: 'Processes', ports: 'Ports', containers: 'Containers' } as const
const icons = { processes: Cpu, ports: Network, containers: Box } as const

function age(seconds: number | null) {
  if (seconds === null) return 'Time unknown'
  if (seconds < 5) return 'Just now'
  if (seconds < 60) return `${Math.round(seconds)}s ago`
  if (seconds < 3600) return `${Math.round(seconds / 60)} min ago`
  return `${Math.round(seconds / 3600)} hr ago`
}
function memory(bytes: number | null) {
  if (bytes === null) return 'Memory unknown'
  return `${new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(bytes / 1024 / 1024)} MB`
}
const stateLabels = { dispatching: 'Checking…', awaiting_approval: 'Waiting for your approval', unknown: 'Result unknown', failed: 'Failed', complete: 'Checked' } as const
const reachLabels = { loopback: 'Only this server can reach it', 'all-interfaces': 'Open on every network this server is on', specific: 'Open on one network address' } as const
const portStates = { listening: 'Open', bound: 'Open', 'declared-binding': 'Set up' } as const
const configuredLabels = { configured: 'Ready', disabled: 'Off', locked_down: 'Locked', not_configured: 'Not set up', invalid_configuration: 'Setup has a mistake' } as const

function emptyReason(seen: NonNullable<GatewayHostInventory['observation']>, section: 'processes' | 'ports' | 'containers') {
  if (seen[section].status === 'unavailable') return 'Your server doesn’t share this with Conker yet.'
  const scope = seen.sourceScopes[section === 'processes' ? 'process' : section === 'ports' ? 'network' : 'containers']
  return scope === 'collector-namespace' ? 'This check only sees the small part of the server it runs in, so other ones may still be there.' : 'The check finished and there were none.'
}
/** The program or container behind a port, by name; the two lists come from the same check. */
function portOwner(seen: NonNullable<GatewayHostInventory['observation']>, port: NonNullable<GatewayHostInventory['observation']>['ports']['results'][number]) {
  const owner = port.containerId ? seen.containers.results.find(item => item.id === port.containerId) : seen.processes.results.find(item => item.id === port.processId)
  return owner?.name ? `Used by ${owner.name}` : 'Program unknown'
}

export function GatewayHostInventoryWorkspace({ client, section }: { client: GatewayHostInventoryClient; section: 'processes' | 'ports' | 'containers' }) {
  const initialRequest = useMemo(() => {
    const id = sessionStorage.getItem(storageKey)
    return id && /^[A-Za-z0-9_-]{16,100}$/.test(id) ? id : null
  }, [])
  const [sample, setSample] = useState<GatewayHostInventory | null>(null)
  const [configured, setConfigured] = useState<GatewayConfiguredTargets | null>(null)
  const [pending, setPending] = useState(Boolean(initialRequest)), [error, setError] = useState<string | null>(null)
  const Icon = icons[section]
  const inspect = useCallback(async (id: string) => {
    setPending(true); setError(null)
    try { setSample(await client.inspect(id)) } catch (cause) { setError(gatewayError(cause).message) }
    finally { setPending(false) }
  }, [client])
  useEffect(() => {
    if (!initialRequest) return
    const controller = new AbortController()
    client.inspect(initialRequest, controller.signal).then(value => {
      if (!controller.signal.aborted) { setSample(value); setPending(false) }
    }).catch(cause => {
      if (!controller.signal.aborted) { setError(gatewayError(cause).message); setPending(false) }
    })
    return () => controller.abort()
  }, [client, initialRequest])
  useEffect(() => {
    if (section !== 'containers') return
    const controller = new AbortController()
    client.configured('containers', controller.signal).then(setConfigured).catch(() => setConfigured(null))
    return () => controller.abort()
  }, [client, section])
  const start = async () => {
    const id = createHostInventoryRequestId()
    sessionStorage.setItem(storageKey, id); setPending(true); setError(null)
    try { setSample(await client.request(id)) } catch (cause) { setError(gatewayError(cause).message) }
    finally { setPending(false) }
  }
  const resume = async () => {
    if (!sample) return
    setPending(true); setError(null)
    try { setSample(await client.resume(sample.requestId)) } catch (cause) { setError(gatewayError(cause).message) }
    finally { setPending(false) }
  }
  const rows = useMemo(() => sample?.observation?.[section].results ?? [], [sample, section])
  const observed = sample?.observation?.[section]
  return <GatewayPageFrame><div className="space-y-6">
    <PageHeader actionsOnly title={labels[section]} description="A read-only look at your server, with private details hidden. Looking never starts, stops or changes anything." density="compact" actions={<WorkspaceAction disabled={pending} onClick={() => void start()}><RefreshCw />{pending ? 'Checking…' : 'Check now'}</WorkspaceAction>} />
    <div className="flex items-start gap-2 border-y py-3 text-xs text-muted-foreground"><ShieldCheck className="size-4 shrink-0" aria-hidden="true" /><span>This only looks. Private details, such as full commands, users and addresses, stay hidden.</span></div>
    {error && <div className="flex items-start gap-3 text-sm text-destructive-foreground" role="alert"><CircleAlert className="mt-0.5 size-4 shrink-0" /><div><p>{error}</p>{sample && <Button className="mt-3" variant="outline" size="sm" onClick={() => void inspect(sample.requestId)}>Check saved request</Button>}</div></div>}
    {!sample && !error && <div className="flex min-h-48 flex-col items-center justify-center gap-3 border-y text-center"><span className="flex size-10 items-center justify-center rounded-full border"><Icon className="size-5 text-muted-foreground" /></span><div><p className="text-sm font-medium">Nothing checked yet</p><p className="mt-1 max-w-md text-sm text-muted-foreground">Press Check now to see what is running on your server. It only looks; nothing is changed.</p></div></div>}
    {sample && <>
      <section className="flex flex-wrap items-center justify-between gap-3 border-b pb-4"><div className="flex flex-wrap items-center gap-2"><Badge variant={sample.state === 'complete' ? 'secondary' : sample.state === 'failed' ? 'destructive' : 'outline'}>{stateLabels[sample.state]}</Badge>{observed && observed.status !== 'ok' && <Badge variant="outline">{observed.status === 'partial' ? 'Some details missing' : 'Not available'}</Badge>}{observed?.truncated && <Badge variant="outline">First {sample.limit} only</Badge>}</div><div className="flex items-center gap-2 text-xs text-muted-foreground"><Clock3 className="size-3.5" />{age(sample.currentAgeSeconds)}</div></section>
      {sample.approvalRequired && <div className="flex flex-wrap items-center justify-between gap-3 border p-4"><div><p className="text-sm font-medium">This needs your approval</p><p className="mt-1 text-sm text-muted-foreground">Approve it in your Inbox, then continue. Your server is checked once.</p></div><Button variant="outline" disabled={pending} onClick={() => void resume()}>Continue request</Button></div>}
      {sample.state === 'unknown' && <div className="flex flex-wrap items-center justify-between gap-3 border p-4"><div><p className="text-sm font-medium">We don’t know if the check finished</p><p className="mt-1 text-sm text-muted-foreground">Look up the same check, without starting another one.</p></div><Button variant="outline" disabled={pending} onClick={() => void inspect(sample.requestId)}>Check request</Button></div>}
      {sample.state === 'failed' && <p className="text-sm text-destructive-foreground">The result couldn’t be read safely, so nothing is shown. Press Check now to try again.</p>}
      {sample.observation && <>
        <div className="flex flex-wrap gap-x-6 gap-y-2 text-xs text-muted-foreground"><span>Checked {formatDateTime(sample.observation.sampledAt)}</span>{sample.observation.unavailableFieldCount > 0 && <span>{sample.observation.unavailableFieldCount} {sample.observation.unavailableFieldCount === 1 ? 'detail' : 'details'} couldn’t be read</span>}</div>
        {observed?.errors.length ? <details className="text-xs text-muted-foreground"><summary className="cursor-pointer">Why some details are missing</summary><p className="mt-1">{observed.errors.map(value => value.replaceAll('_', ' ')).join(', ')}</p></details> : null}
        {rows.length === 0 ? <div className="border-y py-12 text-center"><p className="text-sm font-medium">No {labels[section].toLocaleLowerCase()} found</p><p className="mt-1 text-sm text-muted-foreground">{emptyReason(sample.observation, section)}</p></div> : <div className="divide-y border-y">
          {section === 'processes' && sample.observation.processes.results.map(item => <div key={item.id} className="grid gap-2 py-4 sm:grid-cols-[minmax(0,1fr)_auto_auto] sm:items-center"><div className="min-w-0"><p className="truncate text-sm font-medium">{item.name || 'Unnamed process'}</p></div><Badge variant="outline" className="justify-self-start capitalize">{item.status}</Badge><p className="text-xs text-muted-foreground">{memory(item.memoryBytes)}</p></div>)}
          {section === 'ports' && sample.observation.ports.results.map(item => <div key={item.id} className="grid gap-2 py-4 sm:grid-cols-[minmax(0,1fr)_auto_auto] sm:items-center"><div><p className="text-sm font-medium">{item.protocol.toUpperCase()} {item.hostPort}{item.targetPort ? ` → ${item.targetPort}` : ''}</p><p className="mt-1 text-xs text-muted-foreground">{reachLabels[item.addressScope]}</p></div><Badge variant="outline" className="justify-self-start">{portStates[item.state]}</Badge><p className="text-xs text-muted-foreground">{portOwner(sample.observation!, item)}</p></div>)}
          {section === 'containers' && sample.observation.containers.results.map(item => <div key={item.id} className="grid gap-2 py-4 sm:grid-cols-[minmax(0,1fr)_auto_auto] sm:items-center"><div className="min-w-0"><p className="truncate text-sm font-medium">{item.name || 'Unnamed container'}</p></div><Badge variant="outline" className="justify-self-start capitalize">{item.status}</Badge></div>)}
        </div>}
      </>}
    </>}
    {section === 'containers' && configured && <section className="space-y-3 border-t pt-5"><div><h2 className="text-sm font-semibold">Containers Conker may act on</h2></div><div className="flex flex-wrap items-center gap-2"><Badge variant="outline">{configuredLabels[configured.status]}</Badge><span className="text-xs text-muted-foreground">{configured.results.length} {configured.results.length === 1 ? 'container' : 'containers'}. Any change asks you first.</span></div></section>}
  </div></GatewayPageFrame>
}
