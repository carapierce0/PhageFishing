import type { HostProfile } from '../../api/types'
import { Icon } from '../Icon'

/** Step 1's output: what the isolate is, as far as the tools could tell. */
export function HostProfileCard({
  profile,
  warnings = [],
}: {
  profile: HostProfile
  /** The run's `[skip]` lines: a tool that failed must not read as a clean negative. */
  warnings?: string[]
}) {
  const defences = profile.defense_systems ?? []
  const defenceFailed = warnings.some((w) => /defense.?finder/i.test(w))
  return (
    <div className="stack">
      <section className="card">
        <header className="card-head">
          <div>
            <span className="eyebrow">Host profile</span>
            <h2>
              <span className="mono">{profile.strain_id}</span>
            </h2>
          </div>
          <span className={`tag ${profile.hasCapsule ? 'is-amber' : ''}`}>
            {profile.hasCapsule ? 'capsulated' : 'no capsule'}
          </span>
        </header>

        <dl className="stats">
          <div>
            <dt>K locus</dt>
            <dd className="mono">{profile.k_locus || '—'}</dd>
            <span className="muted sub">{profile.k_type || 'unknown type'}</span>
          </div>
          <div>
            <dt>O locus</dt>
            <dd className="mono">{profile.o_locus || '—'}</dd>
            <span className="muted sub">{profile.o_type || 'unknown type'}</span>
          </div>
          <div>
            <dt>Kaptive call</dt>
            <dd>{profile.k_confidence || '—'}</dd>
            <span className="muted sub">confidence</span>
          </div>
          <div>
            <dt>Defence systems</dt>
            <dd>{defenceFailed && !defences.length ? '—' : defences.length}</dd>
            <span className="muted sub">
              {defences.length ? 'detected' : defenceFailed ? 'step failed' : 'none detected'}
            </span>
          </div>
        </dl>

        <p className="muted note">
          The capsule call drives the formulator's one structural requirement: a capsulated strain needs a
          depolymerase-carrying phage in the cocktail.
          {profile.hasCapsule
            ? ' This isolate is capsulated, so that rule applies.'
            : ` ${profile.k_type || 'This K type'} means no capsule here, so depolymerases buy nothing and the rule is inert.`}
        </p>
      </section>

      <section className="card">
        <header className="card-head">
          <div>
            <span className="eyebrow">Defence</span>
            <h2>What the host can fight back with</h2>
          </div>
        </header>
        {defenceFailed && !defences.length ? (
          <p className="alert is-info">
            <Icon name="alert" />
            <span>
              DefenseFinder did not run on this isolate, so this is <b>not</b> a negative result — nothing was
              searched for. Anti-defence scoring had nothing to work against.
            </span>
          </p>
        ) : defences.length ? (
          <ul className="chips">
            {defences.map((d) => (
              <li key={d} className="chip">
                <span className="mono">{d}</span>
                {profile.defense_counts?.[d] > 1 && <em>×{profile.defense_counts[d]}</em>}
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted">
            DefenseFinder found no known system. That is a negative result, not a guarantee: only described
            families are searched for.
          </p>
        )}
        {!defenceFailed && (
          <p className="muted note">
            Cocktail scoring rewards members carrying anti-defence genes against these systems.
          </p>
        )}
      </section>

      {profile.host_match_method && profile.host_match_method !== 'none' && (
        <p className={profile.database_match ? 'alert is-info' : 'alert is-warn'}>
          <Icon name="info" />
          {profile.database_match ? (
            <span>
              This isolate is database strain <code>{profile.best_database_host}</code>
              {typeof profile.ani === 'number' && <> at {profile.ani.toFixed(2)}% ANI</>}, so the{' '}
              {profile.known_interactions ?? 0} interactions already measured against it apply here.
            </span>
          ) : (
            <span>
              No database strain matches this isolate
              {profile.best_database_host && (
                <>
                  {' '}
                  — the nearest is <code>{profile.best_database_host}</code>
                  {typeof profile.ani === 'number' && <> at {profile.ani.toFixed(2)}% ANI</>}
                </>
              )}
              . It is treated as novel, so every phage is ranked by the model rather than by measurement.
            </span>
          )}
        </p>
      )}
    </div>
  )
}
