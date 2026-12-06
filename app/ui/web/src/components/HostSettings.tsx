import { useState } from 'react'
import type { StrainIndex } from '../api/types'
import { Icon } from './Icon'

interface Props {
  isolateId: string
  threads: number
  minScore: number
  top: number
  strains: StrainIndex | null
  onIsolateId: (v: string) => void
  onThreads: (v: number) => void
  onMinScore: (v: number) => void
  onTop: (v: number) => void
}

export function HostSettings(p: Props) {
  const [advanced, setAdvanced] = useState(false)
  const idInvalid = !/^[\w.-]+$/.test(p.isolateId)

  return (
    <section className="card">
      <header className="card-head">
        <div>
          <span className="eyebrow">Isolate</span>
          <h2>Details</h2>
        </div>
      </header>

      <div className="field">
        <label htmlFor="isolate-id">Isolate ID</label>
        <input
          id="isolate-id"
          value={p.isolateId}
          onChange={(e) => p.onIsolateId(e.target.value)}
          className={idInvalid ? 'is-invalid' : ''}
          placeholder="e.g. 164125A"
        />
        <span className={`hint ${idInvalid ? 'is-error' : ''}`}>
          {idInvalid ? 'Use letters, numbers, dots, dashes or underscores.' : <IdMeaning id={p.isolateId} strains={p.strains} />}
        </span>
      </div>

      <button type="button" className="disclosure" onClick={() => setAdvanced((v) => !v)} aria-expanded={advanced}>
        <Icon name="chevron" /> Advanced
      </button>
      {advanced && (
        <div className="field">
          <label htmlFor="threads">CPU threads</label>
          <div className="stepper">
            <button type="button" onClick={() => p.onThreads(Math.max(1, p.threads - 1))} aria-label="Fewer threads">
              −
            </button>
            <input
              id="threads"
              type="number"
              min={1}
              max={64}
              value={p.threads}
              onChange={(e) => p.onThreads(Math.min(64, Math.max(1, Number(e.target.value) || 1)))}
            />
            <button type="button" onClick={() => p.onThreads(Math.min(64, p.threads + 1))} aria-label="More threads">
              +
            </button>
          </div>
          <span className="hint">For DefenseFinder, Kaptive and HMM searches.</span>

          <label htmlFor="min-score">Minimum phage score</label>
          <div className="stepper">
            <button type="button" onClick={() => p.onMinScore(Math.max(0, p.minScore - 5))} aria-label="Lower threshold">
              −
            </button>
            <input
              id="min-score"
              type="number"
              min={0}
              max={100}
              step={5}
              value={p.minScore}
              onChange={(e) => p.onMinScore(Math.min(100, Math.max(0, Number(e.target.value) || 0)))}
            />
            <button type="button" onClick={() => p.onMinScore(Math.min(100, p.minScore + 5))} aria-label="Raise threshold">
              +
            </button>
          </div>
          <span className="hint">
            The formulator's cut-off. A phage below it never enters a cocktail. Tier 3 scores are only comparable
            within one isolate, so the same number is stricter on some isolates than others.
          </span>

          <label htmlFor="top-n">Cocktails to report</label>
          <div className="stepper">
            <button type="button" onClick={() => p.onTop(Math.max(1, p.top - 1))} aria-label="Fewer cocktails">
              −
            </button>
            <input
              id="top-n"
              type="number"
              min={1}
              max={20}
              value={p.top}
              onChange={(e) => p.onTop(Math.min(20, Math.max(1, Number(e.target.value) || 1)))}
            />
            <button type="button" onClick={() => p.onTop(Math.min(20, p.top + 1))} aria-label="More cocktails">
              +
            </button>
          </div>
          <span className="hint">How many ranked combinations the report lists.</span>
        </div>
      )}
    </section>
  )
}

/** The isolate ID is not only a label.
 *
 * score_phages.py matches measured evidence by strain id, and tier 3 reuses a
 * stored host vector when it recognises one. Name an isolate something new and
 * the whole library is scored by the model, which first has to embed the
 * K-locus proteins with ESM-2 (torch + fair-esm, and a slower run). Saying so
 * while the name is being typed beats failing a minute in.
 */
function IdMeaning({ id, strains }: { id: string; strains: StrainIndex | null }) {
  if (!strains) return <>Used to label every output file.</>
  const collection = strains.strains[id]
  if (!collection) {
    return (
      <>
        Not a strain in the databases, so every phage is scored by the model and the host has to be embedded with
        ESM-2 (needs <code>torch</code> and <code>fair-esm</code>). Use the exact strain id if this isolate is one
        of the 269 already there.
      </>
    )
  }
  return (
    <>
      Known strain, from <b>{collection}</b>: measured results for this strain are used where they exist (tier 2a /
      2b) and its stored host vector skips the ESM-2 step.
    </>
  )
}
