// Small helpers shared by the genome canvases.

export const TRACK_COLORS = {
  chromosome: '#fbbf24',
  plasmid: '#c4b5fd',
  orfFwd: '#5eead4',
  orfRev: '#7dd3fc',
  gcHigh: '#5eead4',
  gcLow: '#475569',
  skewPos: '#fbbf24',
  skewNeg: '#a78bfa',
  guide: 'rgba(255,255,255,0.07)',
  text: '#8b9aa5',
  textStrong: '#e6edf0',
  accent: '#5eead4',
}

export const BASE_COLORS: Record<string, string> = {
  A: '#86efac',
  T: '#fda4af',
  G: '#fcd34d',
  C: '#7dd3fc',
}

/** Size a canvas for the device pixel ratio and return a context in CSS pixels. */
export function setupCanvas(canvas: HTMLCanvasElement, w: number, h: number) {
  const dpr = window.devicePixelRatio || 1
  canvas.width = Math.round(w * dpr)
  canvas.height = Math.round(h * dpr)
  canvas.style.width = `${w}px`
  canvas.style.height = `${h}px`
  const ctx = canvas.getContext('2d')!
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.clearRect(0, 0, w, h)
  return ctx
}

export function formatPos(bp: number) {
  return Math.round(bp).toLocaleString('en-US')
}

// Linear browser window limits (bp).
export const MIN_VIEW = 40
export const MAX_VIEW = 500_000

/** Clamp a window of the given length so it stays inside the record. */
export function clampView(start: number, len: number, n: number) {
  len = Math.max(Math.min(MIN_VIEW, n), Math.min(len, MAX_VIEW, n))
  start = Math.max(0, Math.min(n - len, start))
  return [Math.round(start), Math.round(start + len)] as const
}
