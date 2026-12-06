import { useState } from 'react'
import { reformulateCocktails } from '../../api/client'
import type { Cocktail, CocktailSet, PhageScore } from '../../api/types'
import { Icon } from '../Icon'
import { SafetyExclusion } from './SafetyExclusion'

// Step 3's output. The formulator ranks on efficacy, defence coverage and
// diversity; safety carries zero weight (W_SAFETY = 0) and is reported, never
// enforced. The UI says so out loud rather than letting a "safety" number
// look like a gate.
//
// Ticking a box drops those phages from the scored set and runs the
// formulator again over what is left, so the result is real cocktails built
// from the allowed phages rather than the original list with rows hidden.
// That is a round trip because the formulator is Python and there is one
// copy of it; a JS reimplementation would fork the science.

export function CocktailList({
  cocktails,
  scores,
  runId,
  minScore,
}: {
  cocktails: Cocktail[]
  scores?: PhageScore[]
  runId: string
  minScore: number
}) {
  const [excluded, setExcluded] = useState<Set<string>>(new Set())
  const [override, setOverride] = useState<CocktailSet | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const byId = new Map((scores ?? []).map((s) => [s.phage_id, s]))

  async function change(next: Set<string>) {
    setExcluded(next)
    setError(null)
    if (next.size === 0) {
      // The unfiltered answer is already on screen.
      setOverride(null)
      return
    }
    setBusy(true)
    try {
      setOverride(await reformulateCocktails(runId, [...next]))
    } catch (e) {
      // Keep the previous list up rather than blanking the tab.
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  const shown = override?.cocktails ?? cocktails
  const pool = override?.pool
  const filtering = excluded.size > 0

  return (
    <div className="stack">
      {scores && (
        <SafetyExclusion
          scores={scores}
          minScore={minScore}
          excluded={excluded}
          onChange={change}
          busy={busy}
        />
      )}

      {error && (
        <p className="alert is-error">
          <Icon name="alert" /> Could not rebuild the cocktails: {error}. The list below is the previous one.
        </p>
      )}

      {shown.length === 0 && filtering ? (
        // Any empty list while an exclusion is in force is explained by the
        // exclusion. Gating this on a candidate count missed the case where
        // candidates survive but none of them forms a legal cocktail -- on a
        // capsulated strain, survivors with no depolymerase are rejected
        // outright -- and the clinician got the formulator's red error, which
        // sends them hunting a bug that is not there.
        <p className="alert is-info">
          <Icon name="info" /> Nothing can be built from the phages you allowed.{' '}
          {pool
            ? `Excluding ${[...excluded].join(', ')} removes ${pool.excluded} of ${pool.total} phages, leaving ${pool.candidates} above the threshold of ${minScore}`
            : `Excluding ${[...excluded].join(', ')} leaves nothing`}
          {pool && pool.candidates > 0
            ? ' — and no legal combination of those (a capsulated strain needs a depolymerase carrier, and two members may not be too similar).'
            : '.'}{' '}
          Untick to see the full list.
        </p>
      ) : shown.length === 0 ? (
        <p className="alert is-error">
          <Icon name="alert" /> No cocktail cleared the formulator. Either nothing scored above the threshold, or no
          legal combination exists (a capsulated strain needs a depolymerase carrier, and two members may not be too
          similar).
        </p>
      ) : (
        <>
          {pool && (
            <p className="muted note">
              Rebuilt from {pool.remaining} of {pool.total} phages, {pool.candidates} of them above the threshold.
            </p>
          )}
          <div className={busy ? 'is-stale' : undefined}>
            {shown.map((c) => (
              <CocktailCard key={c.rank} c={c} byId={byId} />
            ))}
          </div>
        </>
      )}
    </div>
  )
}


function CocktailCard({ c, byId }: { c: Cocktail; byId: Map<string, PhageScore> }) {
  const [showSafety, setShowSafety] = useState(false)
  // The pipeline's reason line starts with the score, which is already shown
  // beside the name; drop that clause rather than printing it twice.
  const reasonFor = (id: string) =>
    c.reasons
      .find((r) => r.startsWith(`${id}:`))
      ?.slice(id.length + 1)
      .replace(/^\s*score\s+[\d.]+;\s*/i, '')
      .trim()

  return (
    <section className={`card cocktail ${c.rank === 1 ? 'is-top' : ''}`}>
      <header className="card-head">
        <div>
          <span className="eyebrow">
            Cocktail {c.rank}
            {c.rank === 1 && <b className="best"> best</b>}
          </span>
          <h2>
            {c.members.length} phage{c.members.length > 1 ? 's' : ''} ·{' '}
            <span className="mono">{c.members.join(' + ')}</span>
          </h2>
        </div>
        <div className="objective">
          <span className="mono big">{c.objective.toFixed(3)}</span>
          <span className="muted sub">objective</span>
        </div>
      </header>

      <div className="metrics">
        <Metric label="Efficacy" value={c.efficacy} hint="how well the members are expected to kill this isolate" />
        <Metric label="Defence" value={c.defence} hint="coverage against the host's defence systems" />
        <Metric label="Diversity" value={c.diversity} hint="how differently the members target the cell" />
      </div>

      <ul className="members">
        {c.members.map((id) => {
          const s = byId.get(id)
          return (
            <li key={id}>
              <div className="member-head">
                <span className="mono phage-id">{id}</span>
                {s && (
                  <>
                    <span className={`tag tier-${s.tier}`}>tier {s.tier}</span>
                    <span className="muted">{s.detail || s.evidence}</span>
                    <span className="mono score-num">{s.common_score.toFixed(1)}</span>
                  </>
                )}
              </div>
              <p className="muted member-why">{reasonFor(id) ?? ''}</p>
            </li>
          )
        })}
      </ul>

      <footer className="cocktail-foot">
        {c.flags.length > 0 ? (
          <ul className="chips">
            {c.flags.map((f) => (
              <li key={f} className="chip is-flag">
                {f}
              </li>
            ))}
          </ul>
        ) : (
          <span className="muted">No flags across the members.</span>
        )}
        {c.safety.length > 0 && (
          <button type="button" className="link-btn" onClick={() => setShowSafety((v) => !v)}>
            <Icon name="chevron" /> {showSafety ? 'Hide' : 'Show'} safety detail
          </button>
        )}
      </footer>

      {showSafety && (
        <table className="safety-table">
          <thead>
            <tr>
              <th>Phage</th>
              <th>Safety score</th>
              <th>Screened</th>
              <th>Flags</th>
            </tr>
          </thead>
          <tbody>
            {[...c.safety]
              .sort((a, b) => a.safety_score - b.safety_score)
              .map((s) => (
                <tr key={s.phage_id}>
                  <td className="mono">{s.phage_id}</td>
                  <td className="mono">{s.safety_score.toFixed(0)}</td>
                  <td>{s.screened ? 'yes' : <b className="warn">never screened</b>}</td>
                  <td>{s.flags.join(', ') || '—'}</td>
                </tr>
              ))}
          </tbody>
        </table>
      )}
    </section>
  )
}

function Metric({ label, value, hint }: { label: string; value: number; hint: string }) {
  return (
    <div className="metric" title={hint}>
      <span className="metric-label">{label}</span>
      <span className="metric-bar">
        <span className="fill" style={{ width: `${Math.max(0, Math.min(1, value)) * 100}%` }} />
      </span>
      <span className="mono metric-num">{value.toFixed(2)}</span>
    </div>
  )
}
