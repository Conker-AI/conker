import { Link } from 'react-router-dom'
import type { RuntimeTurn } from '@/lib/gateway/runtime'
import { plainStatus } from './plain-status'

/** What the newest answer took from long-term memory. Pi records this per answer, never for the whole chat. */
function memoryLine(turns: readonly RuntimeTurn[]): string {
  const newest = [...turns].sort((a, b) => b.startedAt.localeCompare(a.startedAt)).find(turn => turn.memory.retrieval)
  const retrieval = newest?.memory.retrieval
  if (!retrieval) return 'No answer in this chat has looked in memory yet.'
  if (retrieval.status === 'disabled') return 'Memory was off for the last answer.'
  const used = retrieval.records === 0 ? 'The last answer used no memories.' : `The last answer used ${retrieval.records} ${retrieval.records === 1 ? 'memory' : 'memories'}.`
  return ['ok', 'ready'].includes(retrieval.status) ? used : `${used} Memory: ${plainStatus(retrieval.status).toLowerCase()}.`
}

export function ContextMemoryLine({ turns }: { turns: readonly RuntimeTurn[] }) {
  return (
    <section className="space-y-2" aria-label="Memory">
      <h3 className="text-sm font-medium">Memory</h3>
      <p className="text-sm text-muted-foreground">
        {memoryLine(turns)}{' '}
        <Link to="/memory" className="text-foreground underline underline-offset-4">
          Open memory
        </Link>
      </p>
    </section>
  )
}
