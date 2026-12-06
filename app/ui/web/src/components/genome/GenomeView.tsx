import { useState } from 'react'
import { formatBp, type FastaSummary } from '../../lib/fasta'
import { useGenomeTracks } from '../../lib/useGenomeTracks'
import { Icon } from '../Icon'
import { clampView, formatPos, MAX_VIEW, MIN_VIEW } from './canvas'
import { GenomeMap, type Region } from './GenomeMap'
import { LinearTrack } from './LinearTrack'

const DEFAULT_VIEW = 20_000

const NOTE =
  'ORFs are a quick in-browser scan (ATG → stop, ≥ 300 bp, longest kept where they overlap). Proper gene calls, defence systems and the K-locus come from the Host profile step. Origin (ori) and terminus (ter) are estimated from cumulative GC skew.'

const LEGEND = [
  { label: 'ORFs +', color: '#5eead4' },
  { label: 'ORFs −', color: '#7dd3fc' },
  { label: 'GC above / below mean', color: 'linear-gradient(90deg,#5eead4 50%,#475569 50%)' },
  { label: 'GC skew + / −', color: 'linear-gradient(90deg,#fbbf24 50%,#a78bfa 50%)' },
]

export function GenomeView({ genome }: { genome?: FastaSummary }) {
  const { tracks, loading, error } = useGenomeTracks(genome)

  if (!genome) {
    return (
      <div className="gview-empty">
        <div className="dropzone-icon">
          <Icon name="dna" />
        </div>
        <strong>No genome yet</strong>
        <span className="muted">Load an assembly to see its map, genes and GC profile.</span>
      </div>
    )
  }
  if (error) {
    return (
      <div className="gview-empty">
        <p className="alert is-error">
          <Icon name="alert" /> Could not analyse this genome.
        </p>
      </div>
    )
  }
  if (loading || !tracks) {
    return (
      <div className="gview-empty">
        <div className="dropzone-icon">
          <Icon name="spinner" />
        </div>
        <strong>Scanning {formatBp(genome.totalLength)}…</strong>
        <span className="muted">GC content, GC skew and open reading frames</span>
      </div>
    )
  }
  // Remount the browser per genome so its region starts fresh.
  return <GenomeBrowser key={genome.totalLength + genome.records[0].id} genome={genome} tracks={tracks} />
}

function GenomeBrowser({
  genome,
  tracks,
}: {
  genome: FastaSummary
  tracks: NonNullable<ReturnType<typeof useGenomeTracks>['tracks']>
}) {
  const main = genome.records.reduce((m, r, i) => (r.length > genome.records[m].length ? i : m), 0)
  const [region, setRegion] = useState<Region>(() => {
    const t = tracks.records[main]
    const [start, end] = clampView((t.ori ?? 0) - DEFAULT_VIEW / 2, DEFAULT_VIEW, genome.records[main].length)
    return { rec: main, start, end }
  })
  const [goto, setGoto] = useState('')

  const record = genome.records[region.rec]
  const len = region.end - region.start

  function centerOn(rec: number, pos: number, l = len) {
    const [start, end] = clampView(pos - l / 2, l, genome.records[rec].length)
    setRegion({ rec, start, end })
  }

  function zoom(factor: number) {
    centerOn(region.rec, (region.start + region.end) / 2, len * factor)
  }

  function submitGoto() {
    const v = goto.trim().toLowerCase().replace(/[,_\s]/g, '')
    const m = v.match(/^(\d+(?:\.\d+)?)(kb|k|mb|m)?$/)
    if (!m) return
    const mult = m[2]?.startsWith('m') ? 1e6 : m[2]?.startsWith('k') ? 1e3 : 1
    centerOn(region.rec, Math.min(record.length, Number(m[1]) * mult) - 1)
  }

  return (
    <div className="gview">
      <GenomeMap records={genome.records} tracks={tracks} region={region} onPick={(rec, pos) => centerOn(rec, pos)} />

      <ul className="gview-legend">
        {LEGEND.map((l) => (
          <li key={l.label}>
            <span className="swatch" style={{ background: l.color }} />
            {l.label}
          </li>
        ))}
        <li className="gview-info" tabIndex={0} aria-label={NOTE} data-tip={NOTE}>
          <Icon name="info" size={13} /> About this view
        </li>
      </ul>

      <div className="gview-linear">
        <div className="gview-toolbar">
          {genome.records.length > 1 ? (
            <select
              value={region.rec}
              onChange={(e) => centerOn(Number(e.target.value), 0)}
              aria-label="Contig"
              className="mono"
            >
              {genome.records.map((r, i) => (
                <option key={r.id} value={i}>
                  {r.id} ({formatBp(r.length)})
                </option>
              ))}
            </select>
          ) : (
            <span className="mono muted">{record.id}</span>
          )}
          <span className="mono gview-range">
            {formatPos(region.start + 1)}–{formatPos(region.end)}
          </span>
          <form
            className="gview-goto"
            onSubmit={(e) => {
              e.preventDefault()
              submitGoto()
            }}
          >
            <input
              value={goto}
              onChange={(e) => setGoto(e.target.value)}
              placeholder="Go to, e.g. 2.4 Mb"
              aria-label="Go to position"
              className="mono"
            />
          </form>
          <div className="gview-zoom">
            <button type="button" onClick={() => zoom(2)} disabled={len >= Math.min(MAX_VIEW, record.length)} aria-label="Zoom out">
              −
            </button>
            <span className="mono">{formatBp(len)}</span>
            <button type="button" onClick={() => zoom(0.5)} disabled={len <= MIN_VIEW} aria-label="Zoom in">
              +
            </button>
          </div>
        </div>
        <LinearTrack
          record={record}
          orfs={tracks.records[region.rec].orfs}
          meanGc={tracks.meanGc}
          start={region.start}
          end={region.end}
          onView={(start, end) => setRegion((r) => ({ ...r, start, end }))}
        />
      </div>
    </div>
  )
}
