// Lightweight in-browser FASTA reader, enough to validate and summarise an
// assembly before it is sent to the pipeline.

export interface FastaRecord {
  id: string
  description: string
  length: number
  gc: number // fraction 0..1 over unambiguous bases
  seq: string // upper-case, whitespace removed
}

export interface FastaSummary {
  records: FastaRecord[]
  totalLength: number
  gc: number // fraction 0..1
  n50: number
  ambiguous: number // non-ACGT bases
  kind: 'nucleotide' | 'protein'
}

export class FastaError extends Error {}

const PROTEIN_ONLY = /[EFILPQ]/i

export function parseFasta(text: string): FastaSummary {
  const records: FastaRecord[] = []
  let cur: { id: string; description: string; len: number; gc: number; at: number; lines: string[] } | null = null
  let proteinHits = 0
  let ambiguous = 0
  let gcTotal = 0
  let acgtTotal = 0
  let sawHeader = false

  const flush = () => {
    if (!cur) return
    const acgt = cur.gc + cur.at
    gcTotal += cur.gc
    acgtTotal += acgt
    records.push({
      id: cur.id,
      description: cur.description,
      length: cur.len,
      gc: acgt ? cur.gc / acgt : 0,
      seq: cur.lines.join('').toUpperCase(),
    })
  }

  let start = 0
  while (start < text.length) {
    let end = text.indexOf('\n', start)
    if (end === -1) end = text.length
    let line = text.slice(start, end)
    start = end + 1
    if (line.endsWith('\r')) line = line.slice(0, -1)
    if (!line) continue

    if (line[0] === '>') {
      flush()
      sawHeader = true
      const header = line.slice(1).trim()
      const sp = header.search(/\s/)
      cur = {
        id: sp === -1 ? header : header.slice(0, sp),
        description: sp === -1 ? '' : header.slice(sp + 1),
        len: 0,
        gc: 0,
        at: 0,
        lines: [],
      }
      continue
    }
    if (!cur) {
      // Raw sequence pasted without a header.
      cur = { id: 'sequence', description: '', len: 0, gc: 0, at: 0, lines: [] }
    }
    if (/\s/.test(line)) line = line.replace(/\s+/g, '')
    cur.lines.push(line)
    for (let i = 0; i < line.length; i++) {
      const c = line.charCodeAt(i) | 0x20 // lower-case
      if (c === 0x67 || c === 0x63) cur.gc++ // g c
      else if (c === 0x61 || c === 0x74) cur.at++ // a t
      else ambiguous++
      cur.len++
    }
    if (proteinHits < 50 && PROTEIN_ONLY.test(line)) proteinHits++
  }
  flush()

  if (!records.length || records.every((r) => r.length === 0)) {
    throw new FastaError(sawHeader ? 'The file has headers but no sequence.' : 'No sequence found.')
  }

  const totalLength = records.reduce((s, r) => s + r.length, 0)

  return {
    records,
    totalLength,
    gc: acgtTotal ? gcTotal / acgtTotal : 0,
    n50: n50(records.map((r) => r.length)),
    ambiguous,
    kind: proteinHits > 0 && ambiguous / totalLength > 0.2 ? 'protein' : 'nucleotide',
  }
}

function n50(lengths: number[]): number {
  const sorted = [...lengths].sort((a, b) => b - a)
  const half = sorted.reduce((s, l) => s + l, 0) / 2
  let acc = 0
  for (const l of sorted) {
    acc += l
    if (acc >= half) return l
  }
  return 0
}

export async function readFastaFile(file: Blob, fileName: string): Promise<string> {
  if (fileName.endsWith('.gz')) {
    const stream = file.stream().pipeThrough(new DecompressionStream('gzip'))
    return new Response(stream).text()
  }
  return file.text()
}

export function formatBp(bp: number): string {
  if (bp >= 1e6) return `${(bp / 1e6).toFixed(2)} Mb`
  if (bp >= 1e3) return `${(bp / 1e3).toFixed(1)} kb`
  return `${bp} bp`
}

// Records under this size in a bacterial assembly are most likely plasmids.
export const PLASMID_MAX_BP = 500_000

export function isLikelyPlasmid(r: FastaRecord): boolean {
  return /plasmid/i.test(r.description) || r.length < PLASMID_MAX_BP
}
