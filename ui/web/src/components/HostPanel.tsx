import { useState } from 'react'
import type { FastaSummary } from '../lib/fasta'
import { HOST } from '../pipeline/types'
import { GenomeView } from './genome/GenomeView'
import { BacteriumViewer } from './viewer/BacteriumViewer'

type Tab = 'cell' | 'genome'

export function HostPanel({ genome }: { genome?: FastaSummary }) {
  const [tab, setTab] = useState<Tab>('cell')

  return (
    <section className={`card viewer is-${tab}`}>
      {tab === 'cell' ? <BacteriumViewer genome={genome} /> : <GenomeView genome={genome} />}

      <header className="viewer-head">
        <div>
          <span className="eyebrow">Host model</span>
          <h2>
            <em>{HOST.short}</em>
          </h2>
        </div>
        <div className="segmented viewer-tabs" role="tablist">
          {(['cell', 'genome'] as Tab[]).map((t) => (
            <button
              key={t}
              role="tab"
              type="button"
              aria-selected={tab === t}
              className={tab === t ? 'is-on' : ''}
              onClick={() => setTab(t)}
            >
              {t === 'cell' ? 'Cell' : 'Genome'}
            </button>
          ))}
        </div>
        <span className={`status-pill ${genome ? 'is-on' : ''}`} title={genome ? 'Genome loaded' : 'Awaiting genome'}>
          <span className="dot" />
          <span className="status-text">{genome ? 'Genome loaded' : 'Awaiting genome'}</span>
        </span>
      </header>
    </section>
  )
}
