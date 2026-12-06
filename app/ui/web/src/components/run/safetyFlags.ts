import type { PhageScore } from '../../api/types'

// Counting lives here rather than beside the component because the project
// lints react/only-export-components: a file that exports both a component
// and a helper breaks fast refresh.

export interface FlagCount {
  flag: string
  /** Phages in the library carrying it. */
  phages: number
  /** Candidates that would remain if this were ticked too. */
  candidatesLeft: number
}

/** Phages scoring at or above the threshold once `excluded` is dropped. */
export function candidatesAfter(scores: PhageScore[], minScore: number,
                                excluded: Set<string>): PhageScore[] {
  return scores.filter(
    (s) => s.common_score >= minScore && !s.safety_flags.some((f) => excluded.has(f)),
  )
}

/** Per-flag counts for the flags that occur in this run.
 *
 *  `candidatesLeft` is measured against the CURRENT selection, not the
 *  unfiltered run. Measured against the original, a label could claim 24
 *  candidates two lines under a summary saying 19 — the numbers would be
 *  stale rather than merely non-additive.
 *
 *  A flag no phage carries is left out: offering it would be a control that
 *  cannot do anything.
 */
export function flagCounts(scores: PhageScore[], minScore: number,
                           excluded: Set<string>): FlagCount[] {
  const seen = new Set<string>()
  for (const s of scores) for (const f of s.safety_flags) seen.add(f)

  return [...seen]
    .map((flag) => ({
      flag,
      phages: scores.filter((s) => s.safety_flags.includes(flag)).length,
      candidatesLeft: candidatesAfter(scores, minScore, new Set([...excluded, flag])).length,
    }))
    .sort((a, b) => b.phages - a.phages || a.flag.localeCompare(b.flag))
}
