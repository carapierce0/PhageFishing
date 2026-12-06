import { genomeChecks } from '../lib/checks'
import { formatBp, isLikelyPlasmid, type FastaSummary } from '../lib/fasta'
import { Icon } from './Icon'

export function GenomeSummary({ genome }: { genome: FastaSummary }) {
  const checks = genomeChecks(genome)
  const sorted = [...genome.records].sort((a, b) => b.length - a.length)
  const shown = sorted.slice(0, 6)
  const max = sorted[0].length

  return (
    <div className="summary">
      <dl className="stats">
        <Stat label="Length" value={formatBp(genome.totalLength)} />
        <Stat label="GC content" value={`${(genome.gc * 100).toFixed(1)}%`} />
        <Stat label="Contigs" value={genome.records.length.toLocaleString()} />
        <Stat label="N50" value={formatBp(genome.n50)} />
      </dl>

      <ul className="records">
        {shown.map((r, i) => (
          <li key={r.id}>
            <span className="rec-name mono" title={r.description}>
              {r.id}
            </span>
            <span className="rec-bar">
              <span
                className={i > 0 && isLikelyPlasmid(r) ? 'is-plasmid' : ''}
                style={{ width: `${Math.max(1.5, (r.length / max) * 100)}%` }}
              />
            </span>
            <span className="rec-len mono">{formatBp(r.length)}</span>
          </li>
        ))}
        {sorted.length > shown.length && (
          <li className="muted rec-more">+ {sorted.length - shown.length} more contigs</li>
        )}
      </ul>

      <ul className="checks">
        {checks.map((c) => (
          <li key={c.text} className={`is-${c.level}`}>
            <Icon name={c.level === 'ok' ? 'check' : 'alert'} />
            {c.text}
          </li>
        ))}
      </ul>
    </div>
  )
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  )
}
