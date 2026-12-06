import { useState } from 'react'
import type { RunStage, RunState } from '../../api/types'
import { formatDuration, useElapsed } from '../../lib/useRun'
import { Icon } from '../Icon'

/** The live rail down the side of a run: where it is, how long, what it said. */
export function RunProgress({ run, log }: { run: RunState; log: string[] }) {
  const [showLog, setShowLog] = useState(false)
  const elapsed = useElapsed(run.startedAt, run.finishedAt)

  return (
    <section className="card card-tight run-progress">
      <header className="card-head">
        <div>
          <span className="eyebrow">Run</span>
          <h2 className="mono">{run.isolateId}</h2>
        </div>
        <span className={`status-pill is-${run.status}`}>
          <span className="dot" />
          <span className="status-text">{STATUS_TEXT[run.status]}</span>
        </span>
      </header>

      <p className="muted run-meta">
        {run.demo ? <span className="tag is-demo">stored run</span> : formatDuration(elapsed)}
        <span className="mono">{run.runId}</span>
      </p>

      <ol className="stage-list">
        {run.stages.map((s) => (
          <StageRow key={s.id} stage={s} timed={!run.demo} />
        ))}
      </ol>

      {run.error && (
        <p className="alert is-error">
          <Icon name="alert" /> {run.error}
        </p>
      )}

      {run.warnings.length > 0 && (
        <ul className="warn-list">
          {run.warnings.map((w) => (
            <li key={w}>
              <Icon name="info" /> {w}
            </li>
          ))}
        </ul>
      )}

      {log.length > 0 && (
        <div className="log-block">
          <button type="button" className="link-btn" onClick={() => setShowLog((v) => !v)}>
            <Icon name="chevron" /> {showLog ? 'Hide' : 'Show'} pipeline output ({log.length} lines)
          </button>
          {showLog && (
            <pre className="log mono" ref={(el) => el?.scrollTo(0, el.scrollHeight)}>
              {log.join('\n')}
            </pre>
          )}
        </div>
      )}
    </section>
  )
}

const STATUS_TEXT: Record<string, string> = {
  queued: 'Queued',
  running: 'Running',
  done: 'Finished',
  failed: 'Failed',
}

function StageRow({ stage, timed }: { stage: RunStage; timed: boolean }) {
  const took = useElapsed(stage.startedAt, stage.finishedAt)
  return (
    <li className={`is-${stage.state}`}>
      <span className="stage-mark">
        {stage.state === 'done' ? (
          <Icon name="check" size={13} />
        ) : stage.state === 'running' ? (
          <Icon name="spinner" size={13} />
        ) : stage.state === 'failed' ? (
          <Icon name="x" size={13} />
        ) : (
          <span className="stage-dot" />
        )}
      </span>
      <span className="stage-body">
        <span className="stage-label">
          {stage.label}
          {timed && stage.startedAt && <em className="mono">{formatDuration(took)}</em>}
        </span>
        <span className="muted stage-blurb">{stage.detail ?? stage.blurb}</span>
      </span>
    </li>
  )
}
