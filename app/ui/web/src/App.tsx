import { useEffect, useState } from 'react'
import { getHealth, getStrains, ServerDown, submitDemoRun, submitRun } from './api/client'
import type { Health, StrainIndex } from './api/types'
import { GenomeInput } from './components/GenomeInput'
import { GenomeSummary } from './components/GenomeSummary'
import { HostPanel } from './components/HostPanel'
import { HostSettings } from './components/HostSettings'
import { Icon } from './components/Icon'
import { PipelineRail } from './components/PipelineRail'
import { RecentRuns } from './components/RecentRuns'
import { RunView } from './components/run/RunView'
import { ServerBanner } from './components/ServerBanner'
import { genomeChecks } from './lib/checks'
import { useRun } from './lib/useRun'
import { RUN_DEFAULTS, type HostGenome } from './pipeline/types'

export default function App() {
  const [genome, setGenome] = useState<HostGenome | null>(null)
  const [isolateId, setIsolateId] = useState('isolate')
  const [idTouched, setIdTouched] = useState(false)
  const [threads, setThreads] = useState<number>(RUN_DEFAULTS.threads)
  const [minScore, setMinScore] = useState<number>(RUN_DEFAULTS.minScore)
  const [top, setTop] = useState<number>(RUN_DEFAULTS.top)
  const [submitting, setSubmitting] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [health, setHealth] = useState<Health | null>(null)
  const [serverDown, setServerDown] = useState(false)
  const [strains, setStrains] = useState<StrainIndex | null>(null)
  // The run id lives in the URL, so a reload keeps the run and the link to it
  // can be handed to someone else on the same machine.
  const [runId, setRunIdState] = useState<string | null>(
    () => new URLSearchParams(window.location.search).get('run'),
  )
  const setRunId = (id: string | null) => {
    setRunIdState(id)
    const url = new URL(window.location.href)
    if (id) url.searchParams.set('run', id)
    else url.searchParams.delete('run')
    window.history.replaceState(null, '', url)
  }

  const { run, result, log, busy } = useRun(runId)

  useEffect(() => {
    getHealth()
      .then(setHealth)
      .catch((e) => setServerDown(e instanceof ServerDown))
    getStrains()
      .then(setStrains)
      .catch(() => setStrains(null))
  }, [])

  function onGenome(g: HostGenome | null) {
    setGenome(g)
    setNotice(null)
    // Suggest an isolate ID from the genome until the user types their own.
    if (g && !idTouched) {
      setIsolateId(g.source === 'demo' ? '164125A' : g.fileName.replace(/\.(fasta|fa|fna|fas|fsa|txt)$/i, ''))
    }
  }

  const blocking = genome ? genomeChecks(genome.summary).some((c) => c.level === 'error') : true
  const canRun = !!genome && !blocking && /^[\w.-]+$/.test(isolateId)

  async function start() {
    if (!genome) return
    setSubmitting(true)
    setNotice(null)
    try {
      const { runId: id } = await submitRun({ isolateId, threads, minScore, top, genome })
      setRunId(id)
    } catch (e) {
      setNotice((e as Error).message)
    } finally {
      setSubmitting(false)
    }
  }

  async function startDemo() {
    setNotice(null)
    try {
      const { runId: id } = await submitDemoRun()
      setRunId(id)
    } catch (e) {
      setNotice((e as Error).message)
    }
  }

  const stage = run ? (run.status === 'done' ? 'report' : 'host-profile') : 'input'

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <PhageMark />
          <span>
            Phage<b>Fishing</b>
          </span>
        </div>
        <PipelineRail current={stage} stages={run?.stages} />
      </header>

      {run ? (
        <RunView
          run={run}
          result={result}
          log={log}
          genome={genome?.summary}
          onReset={() => {
            if (busy) return
            setRunId(null)
          }}
        />
      ) : (
        <main className="layout">
          <div className="col-inputs">
            <div className="intro">
              <h1>Start with the host</h1>
              <p className="muted">
                Upload the pathogen's genome. We profile its capsule type and defence systems, score every phage in
                the library against it, and build the cocktails that cover it best.
              </p>
            </div>

            <ServerBanner health={health} down={serverDown} onDemo={startDemo} />

            <GenomeInput genome={genome} onChange={onGenome} />
            {genome && (
              <section className="card card-tight">
                <GenomeSummary genome={genome.summary} />
              </section>
            )}
            <HostSettings
              isolateId={isolateId}
              threads={threads}
              minScore={minScore}
              top={top}
              strains={strains}
              onIsolateId={(v) => {
                setIdTouched(true)
                setIsolateId(v)
              }}
              onThreads={setThreads}
              onMinScore={setMinScore}
              onTop={setTop}
            />

            <div className="actions">
              <button type="button" className="btn-primary" disabled={!canRun || submitting} onClick={start}>
                {submitting ? <Icon name="spinner" /> : null}
                Run the pipeline
                <Icon name="arrow" />
              </button>
              <span className="muted">
                {canRun ? 'About a minute: host profiling is the slow step' : 'Add a host genome to continue'}
              </span>
            </div>

            {health?.demoAvailable && (
              <button type="button" className="link-btn" onClick={startDemo}>
                <Icon name="sparkle" /> Or open the stored KLEB11 run, with no waiting
              </button>
            )}

            <RecentRuns onOpen={setRunId} />

            {notice && (
              <p className="alert is-error">
                <Icon name="alert" /> {notice}
              </p>
            )}
          </div>

          <div className="col-viewer">
            <HostPanel genome={genome?.summary} />
          </div>
        </main>
      )}
    </div>
  )
}

function PhageMark() {
  // A T4-style phage: icosahedral head, tail, legs.
  return (
    <svg width="26" height="26" viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden>
      <path d="M16 2 23 6v8l-7 4-7-4V6z" fill="var(--accent-soft)" />
      <path d="M16 18v7M12 25h8M12 25l-4 5M20 25l4 5M14 25l-1 5M18 25l1 5" strokeLinecap="round" />
    </svg>
  )
}
