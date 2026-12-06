import type { Health } from '../api/types'
import { Icon } from './Icon'

/** Says what is missing before a run is attempted, not after it fails. */
export function ServerBanner({
  health,
  down,
  onDemo,
}: {
  health: Health | null
  down: boolean
  onDemo: () => void
}) {
  if (down) {
    return (
      <p className="alert is-error">
        <Icon name="alert" />
        <span>
          The pipeline server is not running. Start it with <code>cd UI/server &amp;&amp; ./run.sh</code>, then
          reload.
        </span>
      </p>
    )
  }
  if (!health) return null

  if (!health.pipelineFound) {
    return (
      <p className="alert is-error">
        <Icon name="alert" /> The server cannot find <code>run_pipeline.py</code>. It expects the UI folder to sit
        beside <code>data_now/product</code>.
      </p>
    )
  }

  const missing = Object.entries(health.tools)
    .filter(([, ok]) => !ok)
    .map(([name]) => name)

  if (!health.canRun) {
    return (
      <p className="alert is-error">
        <Icon name="alert" />
        <span>
          A real run needs {missing.join(', ') || 'kaptive'}, which this Python ({health.python}) cannot reach.
          {health.demoAvailable && (
            <>
              {' '}
              You can still{' '}
              <button type="button" className="link-btn inline" onClick={onDemo}>
                open the stored KLEB11 run
              </button>{' '}
              to see the whole UI.
            </>
          )}
        </span>
      </p>
    )
  }

  if (!health.canRunNovelIsolate) {
    return (
      <p className="alert is-info">
        <Icon name="info" />
        <span>
          Ready. Strains the model has already embedded will run; a brand-new isolate also needs{' '}
          <code>torch</code> and <code>fair-esm</code> for the tier 3 host vector.
        </span>
      </p>
    )
  }
  return null
}
