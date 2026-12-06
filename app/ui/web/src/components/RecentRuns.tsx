import { useEffect, useState } from 'react'
import { listRuns } from '../api/client'
import type { RunState } from '../api/types'
import { Icon } from './Icon'

/** Runs this server has kept, newest first. Every run directory survives a
 *  restart, so earlier isolates can be reopened instead of re-run. */
export function RecentRuns({ onOpen }: { onOpen: (runId: string) => void }) {
  const [runs, setRuns] = useState<RunState[] | null>(null)

  useEffect(() => {
    listRuns()
      .then(setRuns)
      .catch(() => setRuns([]))
  }, [])

  if (!runs?.length) return null

  return (
    <section className="card card-tight">
      <header className="card-head">
        <div>
          <span className="eyebrow">Earlier</span>
          <h2>Runs on this machine</h2>
        </div>
      </header>
      <ul className="run-list">
        {runs.slice(0, 8).map((r) => (
          <li key={r.runId}>
            <button type="button" onClick={() => onOpen(r.runId)}>
              <span className={`dot is-${r.status}`} />
              <span className="mono run-name">{r.isolateId}</span>
              {r.demo && <span className="tag is-demo">stored</span>}
              <span className="muted run-when">{when(r.startedAt)}</span>
              <Icon name="chevron" size={14} />
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}

function when(epochSeconds: number) {
  if (!epochSeconds) return ''
  const mins = (Date.now() / 1000 - epochSeconds) / 60
  if (mins < 1) return 'just now'
  if (mins < 60) return `${Math.round(mins)} min ago`
  if (mins < 60 * 24) return `${Math.round(mins / 60)} h ago`
  return new Date(epochSeconds * 1000).toLocaleDateString()
}
