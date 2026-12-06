import { useEffect, useState } from 'react'
import type { FastaSummary } from './fasta'
import type { GenomeTracks } from './genomeTracks'

// One analysis per loaded genome, reused when the tab is reopened.
const cache = new WeakMap<FastaSummary, Promise<GenomeTracks>>()

function analyse(genome: FastaSummary): Promise<GenomeTracks> {
  let p = cache.get(genome)
  if (!p) {
    p = new Promise((resolve, reject) => {
      const worker = new Worker(new URL('./genomeTracks.worker.ts', import.meta.url), { type: 'module' })
      worker.onmessage = (e) => {
        resolve(e.data)
        worker.terminate()
      }
      worker.onerror = (e) => {
        reject(e)
        worker.terminate()
      }
      worker.postMessage(genome.records.map((r) => ({ id: r.id, seq: r.seq })))
    })
    cache.set(genome, p)
  }
  return p
}

export function useGenomeTracks(genome?: FastaSummary) {
  const [result, setResult] = useState<{ genome: FastaSummary; tracks: GenomeTracks } | null>(null)
  const [error, setError] = useState(false)

  useEffect(() => {
    if (!genome) return
    let live = true
    analyse(genome).then(
      (tracks) => live && setResult({ genome, tracks }),
      () => live && setError(true),
    )
    return () => {
      live = false
    }
  }, [genome])

  // Ignore results that belong to a previously loaded genome.
  const tracks = result && result.genome === genome ? result.tracks : null
  return { tracks, loading: !!genome && !tracks && !error, error }
}
