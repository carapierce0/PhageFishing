// The pipeline's stages, in run order. These are the blocks run_pipeline.py
// actually has: `input` happens in the browser, the other four are the steps
// the pipeline prints as [1]..[4] and the server reports by these ids.
//
// There is deliberately no "safety filter" stage. The formulator never drops
// or demotes a phage for its flags (W_SAFETY = 0); flags are reported beside
// every pick instead, so showing a filter stage would misstate the model.

export type StageId = 'input' | 'host-profile' | 'scoring' | 'cocktails' | 'report'

export interface Stage {
  id: StageId
  label: string
  blurb: string
  /** 1-4 for the pipeline's own steps; undefined for the browser-side input. */
  step?: number
}

export const STAGES: Stage[] = [
  { id: 'input', label: 'Host genome', blurb: 'Upload the bacterial assembly' },
  { id: 'host-profile', label: 'Host profile', blurb: 'K and O locus, CDS calling, defence systems', step: 1 },
  { id: 'scoring', label: 'Phage scoring', blurb: 'Tier 2a / 2b measured, tier 3 predicted, per pair', step: 2 },
  { id: 'cocktails', label: 'Cocktails', blurb: 'Ranked 1-3 phage combinations', step: 3 },
  { id: 'report', label: 'Report', blurb: 'Evidence and flags behind every pick', step: 4 },
]

export const stageById = (id: string) => STAGES.find((s) => s.id === id)
