import { useRef, useState, type DragEvent } from 'react'
import { FastaError, parseFasta, readFastaFile } from '../lib/fasta'
import type { HostGenome } from '../pipeline/types'
import { Icon } from './Icon'

interface Props {
  genome: HostGenome | null
  onChange: (g: HostGenome | null) => void
}

type Mode = 'upload' | 'paste'

const ACCEPT = '.fasta,.fa,.fna,.fas,.fsa,.gz,.txt'

export function GenomeInput({ genome, onChange }: Props) {
  const [mode, setMode] = useState<Mode>('upload')
  const [dragging, setDragging] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [paste, setPaste] = useState('')
  const fileInput = useRef<HTMLInputElement>(null)

  async function load(blob: Blob, fileName: string, source: HostGenome['source']) {
    setError(null)
    setBusy(source === 'demo' ? 'Fetching demo isolate…' : 'Reading sequence…')
    try {
      const text = await readFastaFile(blob, fileName)
      // Yield so the "reading" state paints before parsing a multi-Mb file.
      await new Promise((r) => setTimeout(r, 0))
      const summary = parseFasta(text)
      const file = fileName.endsWith('.gz') ? new Blob([text], { type: 'text/plain' }) : blob
      onChange({ fileName: fileName.replace(/\.gz$/, ''), source, summary, file })
    } catch (e) {
      setError(e instanceof FastaError ? e.message : 'Could not read that file as FASTA.')
      onChange(null)
    } finally {
      setBusy(null)
    }
  }

  async function loadDemo() {
    try {
      const res = await fetch('/demo/demo_host.fasta')
      if (!res.ok) throw new Error()
      await load(await res.blob(), '164125A.fasta', 'demo')
    } catch {
      setError('Demo genome not found. Expected demo_host.fasta next to the UI folder.')
    }
  }

  function onDrop(e: DragEvent) {
    e.preventDefault()
    setDragging(false)
    const f = e.dataTransfer.files[0]
    if (f) load(f, f.name, 'upload')
  }

  function usePasted() {
    const text = paste.trim()
    if (!text) return
    const withHeader = text.startsWith('>') ? text : `>pasted_sequence\n${text}`
    load(new Blob([withHeader], { type: 'text/plain' }), 'pasted_sequence.fasta', 'paste')
  }

  return (
    <section className="card">
      <header className="card-head">
        <div>
          <span className="eyebrow">Step 1</span>
          <h2>Host genome</h2>
          <p className="muted">The assembled genome of the bacterial isolate you want to treat.</p>
        </div>
        <button type="button" className="btn-ghost" onClick={loadDemo} disabled={!!busy}>
          <Icon name="sparkle" /> Try demo isolate
        </button>
      </header>

      {genome ? (
        <div className="file-chip">
          <Icon name="dna" />
          <div className="file-chip-text">
            <strong>{genome.fileName}</strong>
            <span className="muted">
              {genome.source === 'demo' ? 'Demo · K. pneumoniae 164125A (KlebPhaCol)' : genome.source === 'paste' ? 'Pasted' : 'Uploaded'}
              {' · '}
              {(genome.file.size / 1e6).toFixed(1)} MB
            </span>
          </div>
          <button type="button" className="icon-btn" onClick={() => onChange(null)} aria-label="Remove genome">
            <Icon name="x" />
          </button>
        </div>
      ) : (
        <>
          <div className="segmented" role="tablist">
            {(['upload', 'paste'] as Mode[]).map((m) => (
              <button
                key={m}
                role="tab"
                type="button"
                aria-selected={mode === m}
                className={mode === m ? 'is-on' : ''}
                onClick={() => setMode(m)}
              >
                {m === 'upload' ? 'Upload file' : 'Paste sequence'}
              </button>
            ))}
          </div>

          {mode === 'upload' ? (
            <div
              className={`dropzone ${dragging ? 'is-drag' : ''} ${busy ? 'is-busy' : ''}`}
              onDragOver={(e) => {
                e.preventDefault()
                setDragging(true)
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={onDrop}
              onClick={() => fileInput.current?.click()}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && fileInput.current?.click()}
            >
              <input
                ref={fileInput}
                type="file"
                accept={ACCEPT}
                hidden
                onChange={(e) => {
                  const f = e.target.files?.[0]
                  if (f) load(f, f.name, 'upload')
                  e.target.value = ''
                }}
              />
              <div className="dropzone-icon">
                <Icon name={busy ? 'spinner' : 'upload'} />
              </div>
              <strong>{busy ?? 'Drop a FASTA file here'}</strong>
              {!busy && (
                <span className="muted">
                  or <u>browse</u> · .fasta .fa .fna, gzipped is fine
                </span>
              )}
            </div>
          ) : (
            <div className="paste">
              <textarea
                value={paste}
                onChange={(e) => setPaste(e.target.value)}
                placeholder={'>contig_1\nATGAAACGCATTAGCACCACCATTACCACCACC…'}
                spellCheck={false}
              />
              <div className="paste-foot">
                <span className="muted">{paste ? `${paste.length.toLocaleString()} characters` : 'Nucleotide FASTA or raw sequence'}</span>
                <button type="button" className="btn-secondary" onClick={usePasted} disabled={!paste.trim() || !!busy}>
                  Use sequence
                </button>
              </div>
            </div>
          )}
        </>
      )}

      {error && (
        <p className="alert is-error">
          <Icon name="alert" /> {error}
        </p>
      )}
    </section>
  )
}
