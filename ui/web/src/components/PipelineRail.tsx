import type { RunStage } from '../api/types'
import { STAGES, type StageId } from '../pipeline/stages'

/** The stepper in the top bar. With a live run, it shows that run's real state. */
export function PipelineRail({ current, stages }: { current: StageId; stages?: RunStage[] }) {
  const state = new Map((stages ?? []).map((s) => [s.id, s.state]))
  const idx = STAGES.findIndex((s) => s.id === current)

  return (
    <nav className="rail" aria-label="Pipeline stages">
      <ol>
        {STAGES.map((s, i) => {
          // `input` happens in the browser, so no run reports on it: once a
          // run exists, the genome is in and that step is behind us.
          const live = s.id === 'input' && stages ? 'done' : state.get(s.id)
          const cls =
            live === 'done'
              ? 'is-done'
              : live === 'running'
                ? 'is-current'
                : live === 'failed'
                  ? 'is-failed'
                  : stages
                    ? ''
                    : i === idx
                      ? 'is-current'
                      : i < idx
                        ? 'is-done'
                        : ''
          return (
            <li key={s.id} className={cls} aria-current={live === 'running' || i === idx ? 'step' : undefined} title={s.blurb}>
              <span className="rail-dot">{i + 1}</span>
              <span className="rail-label">{s.label}</span>
            </li>
          )
        })}
      </ol>
    </nav>
  )
}
