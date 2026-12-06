import { useEffect, useMemo, useRef, useState } from 'react'
import { formatBp, isLikelyPlasmid, type FastaRecord } from '../../lib/fasta'
import type { GenomeTracks } from '../../lib/genomeTracks'
import { formatPos, setupCanvas, TRACK_COLORS as K } from './canvas'

export interface Region {
  rec: number
  start: number
  end: number
}

interface Props {
  records: FastaRecord[]
  tracks: GenomeTracks
  region: Region
  onPick: (rec: number, pos: number) => void
}

interface Arc {
  a0: number
  a1: number
}

const TOP = -Math.PI / 2

/** Lay contigs round the circle clockwise from 12 o'clock, with small gaps. */
function layoutArcs(records: FastaRecord[]): Arc[] {
  const n = records.length
  const gap = n > 1 ? 0.012 * Math.PI * 2 : 0
  const avail = Math.PI * 2 - gap * n
  const total = records.reduce((s, r) => s + r.length, 0)
  const minSpan = n > 1 ? Math.min(0.012 * Math.PI * 2, avail / n) : 0
  const raw = records.map((r) => Math.max(minSpan, (avail * r.length) / total))
  const scale = avail / raw.reduce((s, v) => s + v, 0)
  let cursor = TOP + gap / 2
  return raw.map((span) => {
    const arc = { a0: cursor, a1: cursor + span * scale }
    cursor = arc.a1 + gap
    return arc
  })
}

function geometry(size: number) {
  const R = size / 2 - 40 // backbone radius, room outside for labels
  const ring = Math.max(8, R * 0.075)
  return {
    c: size / 2,
    R,
    fwd: R - ring * 0.75,
    rev: R - ring * 1.75,
    orfW: ring * 0.8,
    gc: R - ring * 3.4,
    skew: R - ring * 5.2,
    amp: ring * 0.9,
  }
}

export function GenomeMap({ records, tracks, region, onPick }: Props) {
  const box = useRef<HTMLDivElement>(null)
  const base = useRef<HTMLCanvasElement>(null)
  const overlay = useRef<HTMLCanvasElement>(null)
  const [size, setSize] = useState(0)
  const [hover, setHover] = useState<{ rec: number; pos: number } | null>(null)
  const arcs = useMemo(() => layoutArcs(records), [records])
  const main = useMemo(() => records.reduce((m, r, i) => (r.length > records[m].length ? i : m), 0), [records])

  useEffect(() => {
    const el = box.current!
    const ro = new ResizeObserver(() => setSize(Math.floor(Math.min(el.clientWidth, el.clientHeight))))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // Static rings: redrawn only when the genome or the size changes.
  useEffect(() => {
    if (size < 120) return
    const ctx = setupCanvas(base.current!, size, size)
    const g = geometry(size)
    const ang = (i: number, pos: number) => arcs[i].a0 + (pos / records[i].length) * (arcs[i].a1 - arcs[i].a0)

    // Guide circles
    ctx.strokeStyle = K.guide
    ctx.lineWidth = 1
    for (const r of [g.gc, g.skew]) {
      ctx.beginPath()
      ctx.arc(g.c, g.c, r, 0, Math.PI * 2)
      ctx.stroke()
    }

    records.forEach((rec, i) => {
      const t = tracks.records[i]
      const { a0, a1 } = arcs[i]
      const plasmid = i !== main && isLikelyPlasmid(rec)

      // Backbone
      ctx.strokeStyle = plasmid ? K.plasmid : K.chromosome
      ctx.lineWidth = 3
      ctx.lineCap = 'round'
      ctx.beginPath()
      ctx.arc(g.c, g.c, g.R, a0, a1)
      ctx.stroke()
      ctx.lineCap = 'butt'

      // ORFs, one path per strand
      for (const strand of [1, -1] as const) {
        const r = strand === 1 ? g.fwd : g.rev
        ctx.strokeStyle = strand === 1 ? K.orfFwd : K.orfRev
        ctx.globalAlpha = strand === 1 ? 0.85 : 0.65
        ctx.lineWidth = g.orfW
        ctx.beginPath()
        for (const o of t.orfs) {
          if (o.strand !== strand) continue
          const s = ang(i, o.start)
          const e = Math.max(ang(i, o.end), s + 0.002)
          ctx.moveTo(g.c + r * Math.cos(s), g.c + r * Math.sin(s))
          ctx.arc(g.c, g.c, r, s, e)
        }
        ctx.stroke()
      }
      ctx.globalAlpha = 1

      // GC content (deviation from genome mean) and GC skew, as radial bars
      const bars = (values: Float32Array, baseR: number, norm: (v: number) => number, pos: string, neg: string) => {
        for (const [color, sign] of [
          [pos, 1],
          [neg, -1],
        ] as const) {
          ctx.fillStyle = color
          ctx.beginPath()
          for (let b = 0; b < values.length; b++) {
            const v = Math.max(-1, Math.min(1, norm(values[b])))
            if (Math.sign(v) !== sign || v === 0) continue
            const s = ang(i, b * t.binSize)
            const e = ang(i, Math.min(rec.length, (b + 1) * t.binSize))
            const r2 = baseR + v * g.amp
            ctx.moveTo(g.c + baseR * Math.cos(s), g.c + baseR * Math.sin(s))
            ctx.arc(g.c, g.c, r2, s, e)
            ctx.arc(g.c, g.c, baseR, e, s, true)
          }
          ctx.fill()
        }
      }
      bars(t.gc, g.gc, (v) => (v - tracks.meanGc) / tracks.maxGcDev, K.gcHigh, K.gcLow)
      bars(t.skew, g.skew, (v) => v / tracks.maxSkew, K.skewPos, K.skewNeg)

      // Position ticks on the chromosome
      if (i === main) {
        const major = rec.length > 2_000_000 ? 1_000_000 : rec.length > 200_000 ? 100_000 : 10_000
        ctx.strokeStyle = K.text
        ctx.fillStyle = K.text
        ctx.font = '11px Inter, system-ui, sans-serif'
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        for (let p = 0; p < rec.length; p += major / 4) {
          const a = ang(i, p)
          const isMajor = p % major === 0
          const len = isMajor ? 7 : 3.5
          ctx.globalAlpha = isMajor ? 0.9 : 0.5
          ctx.lineWidth = 1
          ctx.beginPath()
          ctx.moveTo(g.c + (g.R + 4) * Math.cos(a), g.c + (g.R + 4) * Math.sin(a))
          ctx.lineTo(g.c + (g.R + 4 + len) * Math.cos(a), g.c + (g.R + 4 + len) * Math.sin(a))
          ctx.stroke()
          if (isMajor) {
            const label = p === 0 ? '0' : formatBp(p).replace('.00', '')
            // Push side labels out by half their width so the tick never crosses them.
            const half = ctx.measureText(label).width / 2
            const r = g.R + 18 + Math.abs(Math.cos(a)) * half
            const lx = Math.max(half + 1, Math.min(size - half - 1, g.c + r * Math.cos(a)))
            ctx.fillText(label, lx, g.c + r * Math.sin(a))
          }
        }
        ctx.globalAlpha = 1

        // Estimated origin / terminus
        for (const [label, pos] of [
          ['ori', t.ori],
          ['ter', t.ter],
        ] as const) {
          if (pos === undefined) continue
          const a = ang(i, pos)
          const inner = g.skew - g.amp - 4
          ctx.strokeStyle = 'rgba(230,237,240,0.35)'
          ctx.setLineDash([2, 3])
          ctx.beginPath()
          ctx.moveTo(g.c + (g.R - 2) * Math.cos(a), g.c + (g.R - 2) * Math.sin(a))
          ctx.lineTo(g.c + inner * Math.cos(a), g.c + inner * Math.sin(a))
          ctx.stroke()
          ctx.setLineDash([])
          ctx.fillStyle = K.textStrong
          ctx.font = '600 10px Inter, system-ui, sans-serif'
          ctx.fillText(label, g.c + (inner - 10) * Math.cos(a), g.c + (inner - 10) * Math.sin(a))
        }
      }
    })
  }, [size, arcs, records, tracks, main])

  // Selection wedge and hover cursor
  useEffect(() => {
    if (size < 120) return
    const ctx = setupCanvas(overlay.current!, size, size)
    const g = geometry(size)
    const ang = (i: number, pos: number) => arcs[i].a0 + (pos / records[i].length) * (arcs[i].a1 - arcs[i].a0)
    const inner = g.skew - g.amp - 2
    const outer = g.R + 5

    let s = ang(region.rec, region.start)
    let e = ang(region.rec, region.end)
    if (e - s < 0.01) {
      const m = (s + e) / 2
      s = m - 0.005
      e = m + 0.005
    }
    ctx.fillStyle = 'rgba(94,234,212,0.13)'
    ctx.strokeStyle = 'rgba(94,234,212,0.8)'
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.arc(g.c, g.c, outer, s, e)
    ctx.arc(g.c, g.c, inner, e, s, true)
    ctx.closePath()
    ctx.fill()
    ctx.stroke()

    if (hover) {
      const a = ang(hover.rec, hover.pos)
      ctx.strokeStyle = 'rgba(255,255,255,0.55)'
      ctx.beginPath()
      ctx.moveTo(g.c + inner * Math.cos(a), g.c + inner * Math.sin(a))
      ctx.lineTo(g.c + (outer + 3) * Math.cos(a), g.c + (outer + 3) * Math.sin(a))
      ctx.stroke()
    }
  }, [size, arcs, records, region, hover])

  function locate(e: { clientX: number; clientY: number }) {
    const rect = overlay.current!.getBoundingClientRect()
    const g = geometry(size)
    const dx = e.clientX - rect.left - g.c
    const dy = e.clientY - rect.top - g.c
    const r = Math.hypot(dx, dy)
    if (r < g.skew - g.amp - 16 || r > g.R + 28) return null
    let a = Math.atan2(dy, dx)
    if (a < TOP) a += Math.PI * 2
    const i = arcs.findIndex((arc) => a >= arc.a0 && a <= arc.a1)
    if (i < 0) return null
    return { rec: i, pos: Math.floor(((a - arcs[i].a0) / (arcs[i].a1 - arcs[i].a0)) * records[i].length) }
  }

  const center = hover ?? null
  const ht = center ? tracks.records[center.rec] : null
  const bin = ht && center ? Math.min(ht.gc.length - 1, Math.floor(center.pos / ht.binSize)) : 0

  return (
    <div className="gmap" ref={box}>
      <div className="gmap-stage" style={{ width: size, height: size }}>
        <canvas ref={base} />
        <canvas
          ref={overlay}
          className="gmap-overlay"
          onPointerMove={(e) => setHover(locate(e))}
          onPointerLeave={() => setHover(null)}
          onClick={(e) => {
            const hit = locate(e)
            if (hit) onPick(hit.rec, hit.pos)
          }}
          style={{ cursor: hover ? 'pointer' : 'default' }}
        />
        <div className="gmap-center">
          {center && ht ? (
            <>
              <span className="eyebrow">{records[center.rec].id}</span>
              <strong className="mono">{formatPos(center.pos + 1)}</strong>
              <span className="muted">
                GC {(ht.gc[bin] * 100).toFixed(1)}% · skew {ht.skew[bin] >= 0 ? '+' : ''}
                {ht.skew[bin].toFixed(2)}
              </span>
            </>
          ) : (
            <>
              <span className="eyebrow">{records[main].id}</span>
              <strong>{formatBp(records.reduce((s, r) => s + r.length, 0))}</strong>
              <span className="muted">
                GC {(tracks.meanGc * 100).toFixed(1)}% ·{' '}
                {tracks.records.reduce((s, t) => s + t.orfs.length, 0).toLocaleString()} ORFs
              </span>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
