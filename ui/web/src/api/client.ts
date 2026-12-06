import { HOST, type RunConfig } from '../pipeline/types'
import type { CocktailSet, Health, RunEvent, RunResult, RunState, StrainIndex } from './types'

// Client for the pipeline server (UI/server). In dev, vite.config.ts proxies
// /api to http://127.0.0.1:8000, so no origin is baked into the build.

const API_BASE = import.meta.env.VITE_API_BASE ?? '/api'

export class ServerDown extends Error {
  constructor() {
    super('Pipeline server not reachable. Start it with: cd UI/server && ./run.sh')
  }
}

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response
  try {
    res = await fetch(`${API_BASE}${path}`, init)
  } catch {
    throw new ServerDown()
  }
  if (!res.ok) {
    let detail = `${res.status} ${res.statusText}`
    try {
      const body = (await res.json()) as { detail?: string }
      if (body.detail) detail = body.detail
    } catch {
      /* not JSON; keep the status line */
    }
    throw new Error(detail)
  }
  return res.json() as Promise<T>
}

export const getHealth = () => req<Health>('/health')
export const getStrains = () => req<StrainIndex>('/strains')
export const getRun = (id: string) => req<RunState>(`/runs/${id}`)
export const getResult = (id: string) => req<RunResult>(`/runs/${id}/result`)
export const listRuns = () => req<RunState[]>('/runs')

export async function submitRun(cfg: RunConfig): Promise<{ runId: string }> {
  const body = new FormData()
  body.append('genome', cfg.genome.file, cfg.genome.fileName)
  body.append('isolate_id', cfg.isolateId)
  body.append('species', HOST.kaptiveDb)
  body.append('threads', String(cfg.threads))
  body.append('min_score', String(cfg.minScore))
  body.append('top', String(cfg.top))
  return req<{ runId: string }>('/runs', { method: 'POST', body })
}

/** Replay the stored KLEB11 run: no kaptive, no torch, no waiting. */
export async function submitDemoRun(isolateId = 'KLEB11'): Promise<{ runId: string }> {
  const body = new FormData()
  body.append('isolate_id', isolateId)
  return req<{ runId: string }>('/runs/demo', { method: 'POST', body })
}

/** Rebuild a finished run's cocktails from the phages carrying none of `exclude`.
 *
 *  The run's stored artifacts are untouched; this only re-ranks. Call it when
 *  the selection changes, never for an empty selection — the result for that
 *  is already in the run payload.
 */
export const reformulateCocktails = (runId: string, exclude: string[]) =>
  req<CocktailSet>(`/runs/${runId}/cocktails`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ exclude }),
  })

export const artifactUrl = (runId: string, name: string) => `${API_BASE}/runs/${runId}/files/${name}`

/** Live progress. Returns an unsubscribe function. */
export function subscribe(runId: string, onEvent: (e: RunEvent) => void): () => void {
  const src = new EventSource(`${API_BASE}/runs/${runId}/events`)
  src.onmessage = (m) => {
    try {
      onEvent(JSON.parse(m.data) as RunEvent)
    } catch {
      /* ignore a malformed frame rather than killing the stream */
    }
  }
  // The server closes the stream when the run ends; EventSource would then
  // reconnect forever, so close on error instead.
  src.onerror = () => src.close()
  return () => src.close()
}
