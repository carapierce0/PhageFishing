import { useEffect, useMemo, useRef, useState } from 'react'
import type { FastaRecord } from '../../lib/fasta'
import type { Orf } from '../../lib/genomeTracks'
import { BASE_COLORS, clampView, formatPos, setupCanvas, TRACK_COLORS as K } from './canvas'

interface Props {
  record: FastaRecord
  orfs: Orf[]
  meanGc: number
  start: number
  end: number
  onView: (start: number, end: number) => void
}

const H = 150
const ROW = {
  ruler: 0,
  fwd: 28,
  rev: 50,
  orfH: 16,
  seq: 72,
  seqH: 14,
  gcTop: 94,
  gcBottom: 146,
}

function niceStep(span: number, target: number) {
  const raw = span / target
  const pow = 10 ** Math.floor(Math.log10(raw))
  const m = raw / pow
  return (m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10) * pow
}

export function LinearTrack({ record, orfs, meanGc, start, end, onView }: Props) {
  const box = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const [width, setWidth] = useState(0)
  const [cursor, setCursor] = useState<number | null>(null)
  const drag = useRef<{ x: number; start: number } | null>(null)
  const len = end - start
  const n = record.length

  // Latest view for the native wheel listener.
  const view = useRef({ start, end, width, onView })
  useEffect(() => {
    view.current = { start, end, width, onView }
  })

  useEffect(() => {
    const el = box.current!
    const ro = new ResizeObserver(() => setWidth(el.clientWidth))
    ro.observe(el)
    // Non-passive so the page does not scroll while zooming the track.
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const v = view.current
      const l = v.end - v.start
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
        const [s, en] = clampView(v.start + (e.deltaX / v.width) * l, l, n)
        v.onView(s, en)
        return
      }
      const rect = el.getBoundingClientRect()
      const anchor = v.start + ((e.clientX - rect.left) / v.width) * l
      const nl = l * Math.exp(e.deltaY * 0.0025)
      const [s, en] = clampView(anchor - ((anchor - v.start) / l) * nl, nl, n)
      v.onView(s, en)
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => {
      ro.disconnect()
      el.removeEventListener('wheel', onWheel)
    }
  }, [n])

  // ORFs overlapping the view (orfs are sorted by start; none is longer than ~30 kb).
  const visible = useMemo(() => {
    let lo = 0,
      hi = orfs.length
    const from = start - 30_000
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (orfs[mid].start < from) lo = mid + 1
      else hi = mid
    }
    const out: Orf[] = []
    for (let i = lo; i < orfs.length && orfs[i].start < end; i++) if (orfs[i].end > start) out.push(orfs[i])
    return out
  }, [orfs, start, end])

  useEffect(() => {
    if (width < 50) return
    const ctx = setupCanvas(canvas.current!, width, H)
    const x = (p: number) => ((p - start) / len) * width

    // Ruler
    const step = niceStep(len, Math.max(3, width / 110))
    ctx.font = '10px "JetBrains Mono", ui-monospace, monospace'
    ctx.textBaseline = 'top'
    ctx.fillStyle = K.text
    ctx.strokeStyle = 'rgba(255,255,255,0.12)'
    ctx.beginPath()
    ctx.moveTo(0, 20.5)
    ctx.lineTo(width, 20.5)
    ctx.stroke()
    for (let p = Math.ceil(start / step) * step; p <= end; p += step) {
      const px = Math.round(x(p)) + 0.5
      ctx.beginPath()
      ctx.moveTo(px, 15)
      ctx.lineTo(px, 21)
      ctx.stroke()
      const label = formatPos(p)
      const w = ctx.measureText(label).width
      ctx.fillText(label, Math.min(width - w, Math.max(0, px - w / 2)), 2)
    }

    // ORF arrows
    for (const o of visible) {
      const y = o.strand === 1 ? ROW.fwd : ROW.rev
      const x0 = x(o.start)
      const x1 = x(o.end)
      const head = Math.min(8, Math.max(0, (x1 - x0) / 2))
      ctx.fillStyle = o.strand === 1 ? K.orfFwd : K.orfRev
      ctx.globalAlpha = 0.85
      ctx.beginPath()
      if (o.strand === 1) {
        ctx.moveTo(x0, y + 3)
        ctx.lineTo(x1 - head, y + 3)
        ctx.lineTo(x1 - head, y)
        ctx.lineTo(x1, y + ROW.orfH / 2)
        ctx.lineTo(x1 - head, y + ROW.orfH)
        ctx.lineTo(x1 - head, y + ROW.orfH - 3)
        ctx.lineTo(x0, y + ROW.orfH - 3)
      } else {
        ctx.moveTo(x1, y + 3)
        ctx.lineTo(x0 + head, y + 3)
        ctx.lineTo(x0 + head, y)
        ctx.lineTo(x0, y + ROW.orfH / 2)
        ctx.lineTo(x0 + head, y + ROW.orfH)
        ctx.lineTo(x0 + head, y + ROW.orfH - 3)
        ctx.lineTo(x1, y + ROW.orfH - 3)
      }
      ctx.closePath()
      ctx.fill()
    }
    ctx.globalAlpha = 1
    ctx.fillStyle = K.text
    ctx.font = '10px Inter, system-ui, sans-serif'
    ctx.textBaseline = 'middle'
    ctx.globalAlpha = 0.6
    ctx.fillText('+', 4, ROW.fwd + ROW.orfH / 2)
    ctx.fillText('−', 4, ROW.rev + ROW.orfH / 2)
    ctx.globalAlpha = 1

    // Sequence: letters when there is room, coloured ticks otherwise
    const pxPerBase = width / len
    if (pxPerBase >= 1) {
      const from = Math.max(0, Math.floor(start))
      const to = Math.min(n, Math.ceil(end))
      ctx.font = `500 ${Math.min(13, pxPerBase * 0.9)}px "JetBrains Mono", ui-monospace, monospace`
      ctx.textAlign = 'center'
      for (let i = from; i < to; i++) {
        const b = record.seq[i]
        ctx.fillStyle = BASE_COLORS[b] ?? K.text
        if (pxPerBase >= 8) ctx.fillText(b, x(i + 0.5), ROW.seq + ROW.seqH / 2)
        else ctx.fillRect(x(i), ROW.seq + 2, Math.max(1, pxPerBase - 0.3), ROW.seqH - 4)
      }
      ctx.textAlign = 'left'
    } else {
      ctx.fillStyle = K.text
      ctx.globalAlpha = 0.45
      ctx.fillText('zoom in to see bases', 4, ROW.seq + ROW.seqH / 2)
      ctx.globalAlpha = 1
    }

    // GC content in sliding windows across the view
    const windows = Math.max(8, Math.min(240, Math.floor(len / 10)))
    const wSize = len / windows
    const gcTop = ROW.gcTop
    const gcH = ROW.gcBottom - ROW.gcTop
    const yOf = (gc: number) => gcTop + gcH * (1 - Math.max(0, Math.min(1, (gc - 0.2) / 0.6)))
    const pts: [number, number][] = []
    for (let w = 0; w < windows; w++) {
      const s = Math.floor(start + w * wSize)
      const e = Math.min(n, Math.floor(start + (w + 1) * wSize))
      let gc = 0,
        all = 0
      for (let i = s; i < e; i++) {
        const c = record.seq.charCodeAt(i)
        if (c === 71 || c === 67) gc++
        if (c === 65 || c === 84 || c === 71 || c === 67) all++
      }
      pts.push([x(s + (e - s) / 2), all ? yOf(gc / all) : yOf(meanGc)])
    }
    const grad = ctx.createLinearGradient(0, gcTop, 0, ROW.gcBottom)
    grad.addColorStop(0, 'rgba(94,234,212,0.28)')
    grad.addColorStop(1, 'rgba(94,234,212,0)')
    ctx.beginPath()
    ctx.moveTo(pts[0][0], ROW.gcBottom)
    pts.forEach(([px, py]) => ctx.lineTo(px, py))
    ctx.lineTo(pts[pts.length - 1][0], ROW.gcBottom)
    ctx.fillStyle = grad
    ctx.fill()
    ctx.beginPath()
    pts.forEach(([px, py], i) => (i ? ctx.lineTo(px, py) : ctx.moveTo(px, py)))
    ctx.strokeStyle = K.accent
    ctx.lineWidth = 1.5
    ctx.stroke()
    // Genome mean
    ctx.setLineDash([3, 4])
    ctx.strokeStyle = 'rgba(255,255,255,0.25)'
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.moveTo(0, Math.round(yOf(meanGc)) + 0.5)
    ctx.lineTo(width, Math.round(yOf(meanGc)) + 0.5)
    ctx.stroke()
    ctx.setLineDash([])
    ctx.fillStyle = K.text
    ctx.font = '10px Inter, system-ui, sans-serif'
    ctx.textBaseline = 'top'
    ctx.fillText('GC %', 4, gcTop)

    // Cursor
    if (cursor !== null) {
      ctx.strokeStyle = 'rgba(255,255,255,0.4)'
      ctx.beginPath()
      ctx.moveTo(Math.round(x(cursor + 0.5)) + 0.5, 22)
      ctx.lineTo(Math.round(x(cursor + 0.5)) + 0.5, H)
      ctx.stroke()
    }
  }, [width, start, end, len, n, record, visible, meanGc, cursor])

  const hoverOrf = cursor === null ? null : visible.find((o) => cursor >= o.start && cursor < o.end)

  return (
    <div className="ltrack">
      <div
        ref={box}
        className="ltrack-canvas"
        onPointerDown={(e) => {
          drag.current = { x: e.clientX, start }
          e.currentTarget.setPointerCapture(e.pointerId)
        }}
        onPointerMove={(e) => {
          const rect = e.currentTarget.getBoundingClientRect()
          setCursor(Math.floor(start + ((e.clientX - rect.left) / width) * len))
          if (drag.current) {
            const shift = ((drag.current.x - e.clientX) / width) * len
            const [s, en] = clampView(drag.current.start + shift, len, n)
            onView(s, en)
          }
        }}
        onPointerUp={() => (drag.current = null)}
        onPointerLeave={() => setCursor(null)}
      >
        <canvas ref={canvas} />
      </div>
      <p className="ltrack-readout mono">
        {cursor === null ? (
          <span className="muted">Drag to pan · scroll to zoom</span>
        ) : (
          <>
            <span>
              {record.id}:{formatPos(cursor + 1)}
              {record.seq[cursor] && <b style={{ color: BASE_COLORS[record.seq[cursor]] }}> {record.seq[cursor]}</b>}
            </span>
            {hoverOrf && (
              <span className="muted">
                ORF {formatPos(hoverOrf.start + 1)}–{formatPos(hoverOrf.end)} ({hoverOrf.strand > 0 ? '+' : '−'}) ·{' '}
                {((hoverOrf.end - hoverOrf.start) / 3 - 1).toLocaleString()} aa
              </span>
            )}
          </>
        )}
      </p>
    </div>
  )
}
