// Sanity checks on an uploaded assembly before it enters the pipeline.
import { formatBp, type FastaSummary } from './fasta'
import { HOST } from '../pipeline/types'

export interface Check {
  level: 'ok' | 'warn' | 'error'
  text: string
}

export function genomeChecks(g: FastaSummary): Check[] {
  const gc = g.gc * 100
  const checks: Check[] = []

  if (g.kind === 'protein') {
    checks.push({ level: 'error', text: 'This looks like a protein FASTA. The pipeline needs the nucleotide assembly.' })
    return checks
  }

  if (Math.abs(gc - HOST.expectedGc) <= 3) {
    checks.push({ level: 'ok', text: `GC ${gc.toFixed(1)}% fits ${HOST.short} (~${HOST.expectedGc}%)` })
  } else {
    checks.push({
      level: 'warn',
      text: `GC ${gc.toFixed(1)}% is far from ${HOST.short} (~${HOST.expectedGc}%). Is this a Klebsiella isolate?`,
    })
  }

  if (g.totalLength < 1_000_000) {
    checks.push({ level: 'warn', text: `${formatBp(g.totalLength)} is small for a bacterial genome. Partial assembly?` })
  } else if (g.totalLength > 8_000_000) {
    checks.push({ level: 'warn', text: `${formatBp(g.totalLength)} is unusually large. Possible contamination?` })
  } else {
    checks.push({ level: 'ok', text: `Genome size ${formatBp(g.totalLength)} looks complete` })
  }

  if (g.records.length > 300) {
    checks.push({ level: 'warn', text: `${g.records.length} contigs: fragmented assembly, K-locus calls may be less confident` })
  }
  if (g.ambiguous / g.totalLength > 0.01) {
    checks.push({ level: 'warn', text: `${((g.ambiguous / g.totalLength) * 100).toFixed(1)}% ambiguous bases (N)` })
  }
  return checks
}
