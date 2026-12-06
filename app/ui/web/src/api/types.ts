// Shapes the pipeline server returns. These mirror phagefishing_server/:
// runs.py for the run state, artifacts.py for the results.

export type StageState = 'pending' | 'running' | 'done' | 'failed' | 'skipped'
export type RunStatus = 'queued' | 'running' | 'done' | 'failed'

export interface RunStage {
  id: string
  step: number
  label: string
  blurb: string
  state: StageState
  startedAt: number | null
  finishedAt: number | null
  detail: string | null
}

export interface RunState {
  runId: string
  isolateId: string
  status: RunStatus
  stages: RunStage[]
  warnings: string[]
  error: string | null
  exitCode: number | null
  minScore: number
  top: number
  demo: boolean
  startedAt: number
  finishedAt: number | null
  log?: string[]
}

export interface HostProfile {
  strain_id: string
  k_locus: string
  k_type: string
  k_confidence?: string
  o_locus: string
  o_type?: string
  o_confidence?: string
  defense_systems: string[]
  defense_counts: Record<string, number>
  defense_system_count?: number
  hasCapsule: boolean
  genome_path?: string
  /** Host Profile v2: which database strain this isolate turned out to be.
   *  `database_match` is the ANI-gated verdict and is what decides whether
   *  measured interactions apply; `best_database_host` is the nearest strain
   *  either way. Optional, because a run finished before v2 has neither. */
  best_database_host?: string
  database_match?: boolean
  ani?: number | null
  mash_distance?: number | null
  host_match_method?: string
  known_interactions?: number
  known_susceptible_phages?: string[]
  known_resistant_phages?: string[]
}

/** One row of phage_scores.csv, typed. */
export interface PhageScore {
  phage_id: string
  tier: string // '2a' | '2b' | '3'
  evidence: string // 'measured' | 'predicted' | 'none'
  detail: string
  common_score: number
  safety_flags: string[]
  depolymerase_count: number
  depolymerase_confirmed: boolean
  anti_defence_genes: string[]
  lysed_k_types: string[]
  lysed_strains: string[]
  genus: string
  family: string
  rbp_group: string
}

export interface ScoreSummary {
  scored: number
  byTier: Record<string, number>
  flagCensus: Record<string, number>
  aboveThreshold: number
  minScore: number
  measured: number
  unflagged: number
}

export interface SafetyEntry {
  phage_id: string
  safety_score: number
  flags: string[]
  screened: boolean
}

export interface Cocktail {
  rank: number
  members: string[]
  objective: number
  efficacy: number
  defence: number
  diversity: number
  flags: string[]
  safety: SafetyEntry[]
  reasons: string[]
}

/** How much of the library survived the clinician's safety exclusions.
 *
 *  `remaining` and `candidates` are different numbers and the difference
 *  matters: 56 of the 167 phages carry no safety flag at all, so excluding
 *  every flag still leaves them in the pool — they simply score too low to
 *  reach a cocktail. Only `candidates` (survivors at or above the run's
 *  threshold) can tell you whether an empty list means "nothing you allowed
 *  qualifies" or "no legal combination exists".
 */
export interface CocktailPool {
  total: number
  excluded: number
  remaining: number
  candidates: number
}

/** The response from rebuilding a run's cocktails with exclusions applied. */
export interface CocktailSet {
  cocktails: Cocktail[]
  pool: CocktailPool
}

/** Whether tier 3 was ever trained on this isolate's K locus. */
export interface Coverage {
  level: 'in_distribution' | 'kl_seen_but_no_positive' | 'out_of_distribution'
  kLocus: string
  heldOutStrainAuc: number | null
  heldOutKlAuc: number | null
  klTrained: number
}

export interface RunResult {
  run: RunState
  hostProfile?: HostProfile
  coverage?: Coverage
  phageScores?: PhageScore[]
  scoreSummary?: ScoreSummary
  cocktails?: Cocktail[]
  report?: string
}

export interface Health {
  python: string
  tools: Record<string, boolean>
  modules: Record<string, boolean>
  pipelineFound: boolean
  demoAvailable: boolean
  canRun: boolean
  canRunNovelIsolate: boolean
  stages: { id: string; step: number; label: string; blurb: string }[]
}

export interface StrainIndex {
  /** strain id -> collection ('klebphacol' | 'valencia') */
  strains: Record<string, string>
  /** strain ids the tier 3 model already holds a host vector for */
  embedded: string[]
}

export type RunEvent =
  | { type: 'snapshot'; run: RunState }
  | { type: 'status'; status: RunStatus; error?: string }
  | { type: 'stage'; stage: string; state: StageState }
  | { type: 'log'; line: string }
  | { type: 'warning'; message: string }
