import { useMemo, useState } from 'react'
import type { RunResult, RunState } from '../../api/types'
import type { FastaSummary } from '../../lib/fasta'
import { STAGES, type StageId } from '../../pipeline/stages'
import { HostPanel } from '../HostPanel'
import { Icon } from '../Icon'
import { CocktailList } from './CocktailList'
import { CoverageNote } from './CoverageNote'
import { HostProfileCard } from './HostProfileCard'
import { PhageTable } from './PhageTable'
import { ReportPanel } from './ReportPanel'
import { RunProgress } from './RunProgress'
import { ViewerSlot } from './ViewerSlot'

const TABS = STAGES.filter((s) => s.step) // the four pipeline blocks

/** A run in progress or finished: the rail on the left, its results on the right. */
export function RunView({
  run,
  result,
  log,
  genome,
  onReset,
}: {
  run: RunState
  result: RunResult | null
  log: string[]
  genome?: FastaSummary
  onReset: () => void
}) {
  const [picked, setPicked] = useState<StageId | null>(null)

  const running = run.status === 'queued' || run.status === 'running'

  // Until the user picks a tab, follow the run: while it works, the stage it
  // is on; once it is done, the cocktails, which are what it is all for.
  const followed = useMemo<StageId>(() => {
    if (run.status === 'done') return 'cocktails'
    const done = run.stages.filter((s) => s.state === 'done').map((s) => s.id as StageId)
    const live = run.stages.find((s) => s.state === 'running')?.id as StageId | undefined
    return (live ?? done[done.length - 1] ?? 'host-profile') as StageId
  }, [run.stages, run.status])

  const tab = picked ?? followed

  const available = (id: StageId) => {
    if (!result) return false
    if (id === 'host-profile') return !!result.hostProfile
    if (id === 'scoring') return !!result.phageScores
    if (id === 'cocktails') return !!result.cocktails
    return !!result.report
  }

  return (
    <main className="layout is-run">
      <div className="col-run">
        <RunProgress run={run} log={log} />
        <button type="button" className="btn-ghost" onClick={onReset}>
          <Icon name="arrow" /> Run another isolate
        </button>
      </div>

      <div className="col-results">
        <div className="segmented result-tabs" role="tablist">
          {TABS.map((s) => {
            const state = run.stages.find((x) => x.id === s.id)?.state
            return (
              <button
                key={s.id}
                type="button"
                role="tab"
                aria-selected={tab === s.id}
                className={`${tab === s.id ? 'is-on' : ''} ${available(s.id as StageId) ? '' : 'is-waiting'}`}
                onClick={() => setPicked(s.id as StageId)}
                title={s.blurb}
              >
                {state === 'running' && <Icon name="spinner" size={12} />}
                {s.label}
              </button>
            )
          })}
        </div>

        {running && (
          <p className="muted waiting">
            <Icon name="spinner" /> Running the pipeline. Host profiling is the slow part — Kaptive, CDS calling and
            DefenseFinder take about a minute on a laptop.
          </p>
        )}

        {tab === 'host-profile' &&
          (result?.hostProfile ? (
            <div className="stack">
              <CoverageNote coverage={result.coverage} />
              <HostProfileCard profile={result.hostProfile} warnings={run.warnings} />
              {/* The viewer sizes itself to its container, which the input
                  page gives it; in this stack it needs one of its own. */}
              <ViewerSlot>
                <HostPanel genome={genome} />
              </ViewerSlot>
            </div>
          ) : (
            <Pending what="the host profile" running={running} />
          ))}

        {tab === 'scoring' &&
          (result?.phageScores ? (
            <div className="stack">
              <CoverageNote coverage={result.coverage} />
              <PhageTable rows={result.phageScores} summary={result.scoreSummary} />
            </div>
          ) : (
            <Pending what="phage scores" running={running} />
          ))}

        {tab === 'cocktails' &&
          (result?.cocktails ? (
            <div className="stack">
              <CoverageNote coverage={result.coverage} />
              <CocktailList
                cocktails={result.cocktails}
                scores={result.phageScores}
                runId={run.runId}
                minScore={run.minScore}
              />
            </div>
          ) : (
            <Pending what="cocktails" running={running} />
          ))}

        {tab === 'report' && <ReportPanel runId={run.runId} report={result?.report} />}
      </div>
    </main>
  )
}

function Pending({ what, running }: { what: string; running: boolean }) {
  if (running) return null // the banner above already says the run is going
  return (
    <p className="muted waiting">
      <Icon name="info" /> Nothing to show yet: {what} comes from a step this run did not finish.
    </p>
  )
}
