import type { FastaSummary } from '../lib/fasta'

// The pipeline targets the Klebsiella pneumoniae species complex only.
// `kaptiveDb` is what new.py's --species flag expects.
export const HOST = {
  name: 'Klebsiella pneumoniae complex',
  short: 'K. pneumoniae',
  kaptiveDb: 'kpsc',
  expectedGc: 57.3, // percent
} as const

export interface HostGenome {
  fileName: string
  source: 'upload' | 'paste' | 'demo'
  summary: FastaSummary
  file: Blob // raw FASTA, sent to the backend as-is
}

// What the server needs to start a run. Field names follow run_pipeline.py's CLI.
export interface RunConfig {
  isolateId: string
  threads: number
  /** The formulator's MIN_PHAGE_SCORE: candidates below it never enter a cocktail. */
  minScore: number
  /** How many ranked cocktails the report should carry. */
  top: number
  genome: HostGenome
}

export const RUN_DEFAULTS = { threads: 4, minScore: 40, top: 5 } as const
