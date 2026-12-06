import { useCallback, useEffect, useRef, useState } from 'react'
import { getResult, getRun, subscribe } from '../api/client'
import type { RunEvent, RunResult, RunState } from '../api/types'

/** Follows one run: live stages and log over SSE, results once it finishes. */
export function useRun(runId: string | null) {
  const [run, setRun] = useState<RunState | null>(null)
  const [result, setResult] = useState<RunResult | null>(null)
  const [log, setLog] = useState<string[]>([])
  const [error, setError] = useState<string | null>(null)
  const fetched = useRef<string | null>(null)

  const loadResult = useCallback(async (id: string) => {
    try {
      setResult(await getResult(id))
    } catch (e) {
      setError((e as Error).message)
    }
  }, [])

  useEffect(() => {
    if (!runId) {
      setRun(null)
      setResult(null)
      setLog([])
      setError(null)
      fetched.current = null
      return
    }
    let live = true

    // The first state comes over HTTP, so a finished run renders even if the
    // event stream is already closed.
    getRun(runId)
      .then((r) => {
        if (!live) return
        setRun(r)
        setLog(r.log ?? [])
      })
      .catch((e) => live && setError((e as Error).message))

    const stop = subscribe(runId, (e: RunEvent) => {
      if (!live) return
      switch (e.type) {
        case 'snapshot':
          setRun(e.run)
          if (e.run.log) setLog(e.run.log)
          break
        case 'status':
          setRun((prev) => (prev ? { ...prev, status: e.status, error: e.error ?? prev.error } : prev))
          break
        case 'stage':
          setRun((prev) =>
            prev
              ? { ...prev, stages: prev.stages.map((s) => (s.id === e.stage ? { ...s, state: e.state } : s)) }
              : prev,
          )
          break
        case 'log':
          setLog((prev) => [...prev, e.line])
          break
        case 'warning':
          setRun((prev) => (prev ? { ...prev, warnings: [...prev.warnings, e.message] } : prev))
          break
      }
    })
    return () => {
      live = false
      stop()
    }
  }, [runId])

  // The event stream can end before the run does — it has a timeout, and a
  // browser may drop it. Poll slowly alongside it so a finished run is never
  // left looking like it is still going.
  useEffect(() => {
    if (!runId || !run) return
    if (run.status !== 'queued' && run.status !== 'running') return
    const t = setInterval(() => {
      getRun(runId)
        .then((r) => setRun((prev) => (prev && prev.status === r.status ? { ...prev, stages: r.stages } : r)))
        .catch(() => undefined)
    }, 5000)
    return () => clearInterval(t)
  }, [runId, run])

  // Results arrive once, when the run reaches a terminal state. A failed run
  // can still have partial artifacts worth showing, so both are fetched.
  useEffect(() => {
    if (!runId || !run) return
    if (run.status !== 'done' && run.status !== 'failed') return
    if (fetched.current === runId) return
    fetched.current = runId
    void loadResult(runId)
  }, [runId, run, loadResult])

  const busy = !!run && (run.status === 'queued' || run.status === 'running')
  return { run, result, log, error, busy, reload: () => runId && loadResult(runId) }
}

/** Elapsed seconds, ticking while the run is live. */
export function useElapsed(from: number | null | undefined, until: number | null | undefined) {
  const [now, setNow] = useState(() => Date.now() / 1000)
  useEffect(() => {
    if (!from || until) return
    const t = setInterval(() => setNow(Date.now() / 1000), 500)
    return () => clearInterval(t)
  }, [from, until])
  if (!from) return 0
  return Math.max(0, (until ?? now) - from)
}

export const formatDuration = (s: number) =>
  s < 60 ? `${s.toFixed(0)}s` : `${Math.floor(s / 60)}m ${String(Math.floor(s % 60)).padStart(2, '0')}s`
