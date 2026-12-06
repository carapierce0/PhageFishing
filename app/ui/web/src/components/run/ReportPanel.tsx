import { artifactUrl } from '../../api/client'
import { Icon } from '../Icon'

const FILES = [
  { name: 'report.txt', label: 'Report', hint: 'the run in prose, evidence per phage' },
  { name: 'host_profile.json', label: 'Host profile', hint: 'K/O locus, defence systems' },
  { name: 'phage_scores.csv', label: 'Phage scores', hint: 'one row per phage in the library' },
  { name: 'cocktails.json', label: 'Cocktails', hint: 'ranked combinations with safety detail' },
]

/** Step 4's output, plus every artifact the run wrote, for taking away. */
export function ReportPanel({ runId, report }: { runId: string; report?: string }) {
  return (
    <div className="stack">
      <section className="card card-tight">
        <header className="card-head">
          <div>
            <span className="eyebrow">Artifacts</span>
            <h2>Everything this run wrote</h2>
          </div>
        </header>
        <ul className="files">
          {FILES.map((f) => (
            <li key={f.name}>
              <a href={artifactUrl(runId, f.name)} download>
                <Icon name="upload" />
                <span>
                  <b>{f.label}</b>
                  <span className="muted sub">{f.hint}</span>
                </span>
                <code>{f.name}</code>
              </a>
            </li>
          ))}
        </ul>
      </section>

      <section className="card card-tight">
        <header className="card-head">
          <div>
            <span className="eyebrow">report.txt</span>
            <h2>As the pipeline wrote it</h2>
          </div>
        </header>
        {report ? (
          <pre className="report mono">{report}</pre>
        ) : (
          <p className="muted">The report was not written: the run did not reach step 4.</p>
        )}
      </section>
    </div>
  )
}
