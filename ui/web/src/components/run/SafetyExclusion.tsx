import { useState } from 'react'
import type { PhageScore } from '../../api/types'
import { Icon } from '../Icon'
import { flagCounts } from './safetyFlags'

// Safety is reported, never enforced — see the note in CocktailList. This is
// the one place it can remove a phage, and only because the clinician ticked
// the box themselves. Default is nothing excluded.
//
// Every box carries its price in its label. SCREEN_CAUTION is the verdict on
// 103 of the 167 phages, so it is the library's normal state rather than an
// exception, and on every isolate tried so far ticking it leaves nothing at
// all. A box that silently empties the page is worse than no box.
//
// Collapsed by default: the cocktails are what the page is for, and the
// filter is a detour most readers never take. It opens itself whenever
// something is ticked, so an active exclusion is never hidden.

export function SafetyExclusion({
  scores,
  minScore,
  excluded,
  onChange,
  busy,
}: {
  scores: PhageScore[]
  minScore: number
  excluded: Set<string>
  onChange: (next: Set<string>) => void
  busy?: boolean
}) {
  const [open, setOpen] = useState(false)
  const counts = flagCounts(scores, minScore, excluded)
  if (counts.length === 0) return null

  const toggle = (flag: string) => {
    const next = new Set(excluded)
    if (next.has(flag)) next.delete(flag)
    else next.add(flag)
    onChange(next)
  }

  const shown = open || excluded.size > 0

  return (
    <section className="card exclusion">
      <button
        type="button"
        className="disclosure exclusion-toggle"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={shown}
      >
        <Icon name="chevron" />
        <span className="eyebrow">Exclude on safety</span>
        <span className="muted">
          {excluded.size > 0 ? `${excluded.size} excluded` : `${counts.length} flags`}
        </span>
      </button>

      {shown && (
        <>
          <p className="muted note">
            Nothing is excluded unless you say so. Ticking a box drops those phages and builds the cocktails again
            from what is left. Each count is what that box would leave, given whatever is already ticked. The report
            and the downloads stay as the pipeline produced them — they do not follow this.
          </p>
          <ul className="chips">
            {counts.map(({ flag, phages, candidatesLeft }) => (
              <li key={flag}>
                <label className={`chip is-toggle ${excluded.has(flag) ? 'is-on' : ''}`}>
                  <input
                    type="checkbox"
                    checked={excluded.has(flag)}
                    disabled={busy}
                    onChange={() => toggle(flag)}
                  />
                  <span className="mono">{flag}</span>
                  <span className="muted">
                    ({phages} phages) —{' '}
                    {excluded.has(flag) ? 'excluded' : `${candidatesLeft} candidates left`}
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  )
}
