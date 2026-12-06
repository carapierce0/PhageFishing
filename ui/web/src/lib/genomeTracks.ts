// Whole-genome tracks computed in the browser for the genome map: GC content,
// GC skew, an origin/terminus estimate and a quick ORF scan. These are previews;
// the Host profile step replaces the ORFs with proper Prodigal gene calls.

export interface Orf {
  start: number // 0-based, inclusive
  end: number // 0-based, exclusive
  strand: 1 | -1
}

export interface RecordTracks {
  id: string
  length: number
  binSize: number
  gc: Float32Array // GC fraction per bin
  skew: Float32Array // (G - C) / (G + C) per bin
  orfs: Orf[]
  ori?: number // estimated origin of replication (bp), chromosome only
  ter?: number // estimated terminus (bp)
}

export interface GenomeTracks {
  records: RecordTracks[]
  meanGc: number
  maxGcDev: number
  maxSkew: number
}

export const MIN_ORF_BP = 300
const TOTAL_BINS = 1000

const A = 65,
  C = 67,
  G = 71,
  T = 84

export function computeTracks(records: { id: string; seq: string }[]): GenomeTracks {
  const total = records.reduce((s, r) => s + r.seq.length, 0)
  let gcSum = 0
  let acgtSum = 0

  const out = records.map((r) => {
    const n = r.seq.length
    const bins = Math.max(8, Math.round((TOTAL_BINS * n) / total))
    const binSize = Math.ceil(n / bins)
    const gc = new Float32Array(bins)
    const skew = new Float32Array(bins)
    const cumSkew = new Float64Array(bins)
    let cum = 0
    for (let b = 0; b < bins; b++) {
      let g = 0,
        c = 0,
        at = 0
      const end = Math.min(n, (b + 1) * binSize)
      for (let i = b * binSize; i < end; i++) {
        const ch = r.seq.charCodeAt(i)
        if (ch === G) g++
        else if (ch === C) c++
        else if (ch === A || ch === T) at++
      }
      gc[b] = g + c + at ? (g + c) / (g + c + at) : 0
      skew[b] = g + c ? (g - c) / (g + c) : 0
      cum += g - c
      cumSkew[b] = cum
      gcSum += g + c
      acgtSum += g + c + at
    }

    const tracks: RecordTracks = { id: r.id, length: n, binSize, gc, skew, orfs: findOrfs(r.seq) }

    // Cumulative GC skew bottoms out at the origin and peaks at the terminus.
    // Only meaningful for a complete chromosome.
    if (n > 1_000_000) {
      let lo = 0,
        hi = 0
      for (let b = 1; b < bins; b++) {
        if (cumSkew[b] < cumSkew[lo]) lo = b
        if (cumSkew[b] > cumSkew[hi]) hi = b
      }
      tracks.ori = Math.round((lo + 0.5) * binSize)
      tracks.ter = Math.round((hi + 0.5) * binSize)
    }
    return tracks
  })

  const meanGc = acgtSum ? gcSum / acgtSum : 0
  // Scale rings to the 99th percentile so one odd window does not flatten them.
  const gcDevs = out.flatMap((t) => Array.from(t.gc, (v) => Math.abs(v - meanGc)))
  const skews = out.flatMap((t) => Array.from(t.skew, Math.abs))
  return {
    records: out,
    meanGc,
    maxGcDev: Math.max(0.01, percentile(gcDevs, 0.99)),
    maxSkew: Math.max(0.01, percentile(skews, 0.99)),
  }
}

function percentile(values: number[], q: number) {
  const sorted = values.sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] ?? 0
}

/**
 * ATG → stop open reading frames on both strands, at least MIN_ORF_BP long.
 * Where ORFs overlap heavily (other frames, other strand) only the longest is
 * kept, which brings the count close to the real gene count.
 */
export function findOrfs(seq: string): Orf[] {
  const all: Orf[] = []
  const n = seq.length
  scan(seq, (s, e) => all.push({ start: s, end: e, strand: 1 }))
  scan(reverseComplement(seq), (s, e) => all.push({ start: n - e, end: n - s, strand: -1 }))

  const covered = new Uint8Array(n)
  const kept: Orf[] = []
  for (const o of all.sort((a, b) => b.end - b.start - (a.end - a.start))) {
    let overlap = 0
    for (let i = o.start; i < o.end; i++) overlap += covered[i]
    if (overlap > (o.end - o.start) * 0.2) continue
    covered.fill(1, o.start, o.end)
    kept.push(o)
  }
  return kept.sort((a, b) => a.start - b.start)
}

function scan(seq: string, emit: (start: number, end: number) => void) {
  for (let frame = 0; frame < 3; frame++) {
    let open = -1
    for (let i = frame; i + 3 <= seq.length; i += 3) {
      const a = seq.charCodeAt(i),
        b = seq.charCodeAt(i + 1),
        c = seq.charCodeAt(i + 2)
      const isStop = a === T && ((b === A && (c === A || c === G)) || (b === G && c === A))
      if (isStop) {
        if (open >= 0 && i + 3 - open >= MIN_ORF_BP) emit(open, i + 3)
        open = -1
      } else if (open < 0 && a === A && b === T && c === G) {
        open = i
      }
    }
  }
}

const COMPLEMENT: Record<string, string> = { A: 'T', T: 'A', G: 'C', C: 'G' }

export function reverseComplement(seq: string): string {
  const out = new Array<string>(seq.length)
  for (let i = 0, j = seq.length - 1; j >= 0; i++, j--) out[i] = COMPLEMENT[seq[j]] ?? 'N'
  return out.join('')
}
