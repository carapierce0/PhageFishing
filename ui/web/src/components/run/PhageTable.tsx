import { useMemo, useState } from 'react'
import type { PhageScore, ScoreSummary } from '../../api/types'
import { Icon } from '../Icon'

// Step 2's output: every phage in the library, scored against this isolate.
// Two things the UI has to keep honest, both from scripts/README.md:
//   - the tier is chosen per phage-strain PAIR, so one list mixes measured
//     and predicted evidence and the badge has to say which;
//   - tier 3 scores order phages WITHIN this isolate and are not comparable
//     across isolates.

type Filter = 'all' | 'eligible' | 'measured' | 'predicted' | 'flagged' | 'clean'
type SortKey = 'score' | 'id' | 'tier'

const FILTERS: { id: Filter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'eligible', label: 'Above threshold' },
  { id: 'measured', label: 'Measured' },
  { id: 'predicted', label: 'Predicted' },
  { id: 'flagged', label: 'Flagged' },
  { id: 'clean', label: 'No flags' },
]

export function PhageTable({ rows, summary }: { rows: PhageScore[]; summary?: ScoreSummary }) {
  const [filter, setFilter] = useState<Filter>('all')
  const [sort, setSort] = useState<SortKey>('score')
  const [query, setQuery] = useState('')
  const [expanded, setExpanded] = useState<string | null>(null)
  const [showAll, setShowAll] = useState(false)

  const min = summary?.minScore ?? 40

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase()
    let out = rows.filter((r) => {
      if (q && !r.phage_id.toLowerCase().includes(q) && !r.genus.toLowerCase().includes(q)) return false
      switch (filter) {
        case 'eligible':
          return r.common_score >= min
        case 'measured':
          return r.evidence === 'measured'
        case 'predicted':
          return r.evidence === 'predicted'
        case 'flagged':
          return r.safety_flags.length > 0
        case 'clean':
          return r.safety_flags.length === 0
        default:
          return true
      }
    })
    out = [...out].sort((a, b) =>
      sort === 'id'
        ? a.phage_id.localeCompare(b.phage_id)
        : sort === 'tier'
          ? a.tier.localeCompare(b.tier) || b.common_score - a.common_score
          : b.common_score - a.common_score,
    )
    return out
  }, [rows, filter, sort, query, min])

  const limit = showAll ? shown.length : 50
  const visible = shown.slice(0, limit)

  return (
    <div className="stack">
      {summary && (
        <section className="card card-tight">
          <dl className="stats">
            <div>
              <dt>Phages scored</dt>
              <dd>{summary.scored}</dd>
              <span className="muted sub">whole library</span>
            </div>
            <div>
              <dt>Measured</dt>
              <dd>{summary.measured}</dd>
              <span className="muted sub">tier 2a / 2b</span>
            </div>
            <div>
              <dt>Above threshold</dt>
              <dd>{summary.aboveThreshold}</dd>
              <span className="muted sub">score ≥ {summary.minScore}</span>
            </div>
            <div>
              <dt>Unflagged</dt>
              <dd>{summary.unflagged}</dd>
              <span className="muted sub">of {summary.scored} screened</span>
            </div>
          </dl>
          <p className="muted note">
            Every tier starts at the phage's tier 1 screening score and deducts from there, so a phage tier 1
            excluded scores 0 whatever the evidence. On this isolate measured lysis lands at 80 and the best
            prediction at 58.7. Scores order phages <b>for this isolate only</b> — they do not compare across
            isolates.
          </p>
        </section>
      )}

      <section className="card card-tight">
        <div className="table-controls">
          <div className="segmented wrap">
            {FILTERS.map((f) => (
              <button
                key={f.id}
                type="button"
                className={filter === f.id ? 'is-on' : ''}
                onClick={() => setFilter(f.id)}
              >
                {f.label}
              </button>
            ))}
          </div>
          <input
            className="search"
            type="search"
            placeholder="Find a phage or genus…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>

        <table className="phage-table">
          <thead>
            <tr>
              <th className="col-rank">#</th>
              <th>
                <SortBtn k="id" sort={sort} set={setSort}>
                  Phage
                </SortBtn>
              </th>
              <th className="col-score">
                <SortBtn k="score" sort={sort} set={setSort}>
                  Score
                </SortBtn>
              </th>
              <th>
                <SortBtn k="tier" sort={sort} set={setSort}>
                  Evidence
                </SortBtn>
              </th>
              <th className="col-traits">Traits</th>
              <th className="col-flags">Flags</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((r, i) => (
              <Row
                key={r.phage_id}
                r={r}
                i={i}
                min={min}
                open={expanded === r.phage_id}
                onToggle={() => setExpanded((p) => (p === r.phage_id ? null : r.phage_id))}
              />
            ))}
          </tbody>
        </table>

        {shown.length === 0 && <p className="muted empty">No phage matches that filter.</p>}
        {shown.length > limit && (
          <button type="button" className="link-btn more" onClick={() => setShowAll(true)}>
            Show the remaining {shown.length - limit} <Icon name="chevron" />
          </button>
        )}
      </section>
    </div>
  )
}

function SortBtn({
  k,
  sort,
  set,
  children,
}: {
  k: SortKey
  sort: SortKey
  set: (k: SortKey) => void
  children: React.ReactNode
}) {
  return (
    <button type="button" className={`th-btn ${sort === k ? 'is-on' : ''}`} onClick={() => set(k)}>
      {children}
    </button>
  )
}

function Row({
  r,
  i,
  min,
  open,
  onToggle,
}: {
  r: PhageScore
  i: number
  min: number
  open: boolean
  onToggle: () => void
}) {
  const eligible = r.common_score >= min
  return (
    <>
      <tr className={`${eligible ? '' : 'is-dim'} ${open ? 'is-open' : ''}`} onClick={onToggle}>
        <td className="col-rank mono">{i + 1}</td>
        <td>
          <span className="mono phage-id">{r.phage_id}</span>
          <span className="muted sub">{r.genus || r.family || '—'}</span>
        </td>
        <td className="col-score">
          <span className="score-bar">
            <span className={`fill tier-${r.tier}`} style={{ width: `${r.common_score}%` }} />
          </span>
          <span className="mono score-num">{r.common_score.toFixed(1)}</span>
        </td>
        <td>
          <span className={`tag tier-${r.tier}`}>tier {r.tier}</span>
          <span className="muted sub">{r.detail || r.evidence}</span>
        </td>
        <td className="col-traits">
          {r.depolymerase_count > 0 && (
            <span className="tag" title={r.depolymerase_confirmed ? 'confirmed' : 'predicted'}>
              depo {r.depolymerase_count}
              {r.depolymerase_confirmed ? '✓' : ''}
            </span>
          )}
          {r.anti_defence_genes.length > 0 && (
            <span className="tag" title={r.anti_defence_genes.join(', ')}>
              anti-def {r.anti_defence_genes.length}
            </span>
          )}
        </td>
        <td className="col-flags">
          {r.safety_flags.length === 0 ? (
            <span className="muted">—</span>
          ) : (
            r.safety_flags.map((f) => (
              <span key={f} className={`tag ${FLAG_CLASS[f] ?? 'is-amber'}`}>
                {f.replace('SCREEN_', '').toLowerCase()}
              </span>
            ))
          )}
        </td>
      </tr>
      {open && (
        <tr className="row-detail">
          <td colSpan={6}>
            <div className="detail-grid">
              <Detail label="RBP group" value={r.rbp_group || '—'} hint="phages sharing a group are clones to the model" />
              <Detail label="Family" value={`${r.genus || '?'} · ${r.family || '?'}`} />
              <Detail
                label="Anti-defence"
                value={r.anti_defence_genes.join(', ') || 'none detected'}
              />
              <Detail
                label="Lysed K types"
                value={r.lysed_k_types.length ? r.lysed_k_types.join(', ') : 'none recorded'}
              />
              <Detail
                label="Lysed strains"
                value={r.lysed_strains.length ? r.lysed_strains.join(', ') : 'none recorded'}
              />
            </div>
          </td>
        </tr>
      )}
    </>
  )
}

const FLAG_CLASS: Record<string, string> = {
  SCREEN_EXCLUDE: 'is-error',
  TEMPERATE: 'is-violet',
  INTEGRASE: 'is-violet',
  AMR_GENE: 'is-error',
  TOXIN_GENE: 'is-error',
  UNSCREENED: 'is-error',
}

function Detail({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd className="mono">{value}</dd>
      {hint && <span className="muted sub">{hint}</span>}
    </div>
  )
}
