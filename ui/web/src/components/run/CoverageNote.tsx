import type { Coverage } from '../../api/types'
import { Icon } from '../Icon'

/** How far the tier 3 model can be trusted for THIS isolate.
 *
 * The model card splits held-out performance two ways: AUC 0.838 for a new
 * strain whose K locus was in training, 0.676 for a K locus that was not.
 * metrics_host_group.csv is blunter still — grouped by host group the model
 * does not beat ranking phages by how many strains they infect. A prediction
 * is only as good as the support behind it, so the UI says so when the
 * support is thin.
 *
 * Only when it is thin. The supported case gets no banner: a note saying
 * everything is fine is read once and then ignored, and it made the two that
 * matter look like the same furniture. Silence here means the K locus was in
 * training with lysis recorded against it.
 */
export function CoverageNote({ coverage }: { coverage?: Coverage }) {
  if (!coverage) return null
  const { level, kLocus, heldOutKlAuc } = coverage

  if (level === 'out_of_distribution') {
    return (
      <p className="alert is-error">
        <Icon name="alert" />
        <span>
          <b>{kLocus} was never in training.</b> Tier 3 predictions for this isolate are the weak case: held-out
          AUC on an unseen K locus is {heldOutKlAuc ?? '0.676'}, which the model's own evaluation puts level with
          ranking phages by how many strains they infect. Measured results (tier 2a / 2b), if any appear below,
          are unaffected.
        </span>
      </p>
    )
  }
  return null          // in_distribution: the supported case says nothing
}
