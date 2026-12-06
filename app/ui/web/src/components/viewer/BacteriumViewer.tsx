import { OrbitControls, Sparkles } from '@react-three/drei'
import { Canvas, useThree } from '@react-three/fiber'
import { Suspense, useCallback, useEffect, useMemo, useState } from 'react'
import { formatBp, isLikelyPlasmid } from '../../lib/fasta'
import type { FastaSummary } from '../../lib/fasta'
import { Bacterium, type HoverInfo, type LayerId } from './Bacterium'

const LAYERS: { id: LayerId; label: string; swatch: string }[] = [
  { id: 'capsule', label: 'Capsule', swatch: '#7dd3fc' },
  { id: 'membrane', label: 'Envelope', swatch: '#5eead4' },
  { id: 'fimbriae', label: 'Fimbriae', swatch: '#99f6e4' },
  { id: 'chromosome', label: 'Chromosome', swatch: '#fbbf24' },
  { id: 'plasmids', label: 'Plasmids', swatch: '#c4b5fd' },
  { id: 'ribosomes', label: 'Ribosomes', swatch: '#e2e8f0' },
]

const DESCRIPTIONS: Record<LayerId, string> = {
  capsule:
    'Polysaccharide capsule (K-antigen). The primary phage receptor in Klebsiella; its K-locus is typed in the Host profile step.',
  membrane: 'Cell envelope. Outer-membrane proteins and LPS (O-antigen) are secondary phage receptors.',
  fimbriae: 'Fimbriae / pili. Adhesion appendages; some phages use them as attachment sites.',
  chromosome: 'Bacterial chromosome. Scanned for defence systems (RM, CRISPR, BREX, CBASS…) and CRISPR spacers.',
  plasmids: 'Plasmid. Often carries AMR genes and extra defence systems.',
  ribosomes: 'Ribosomes, the machinery a phage hijacks to make new virions.',
}

interface Props {
  genome?: FastaSummary
}

export function BacteriumViewer({ genome }: Props) {
  const [layers, setLayers] = useState<Record<LayerId, boolean>>({
    capsule: true,
    membrane: true,
    fimbriae: true,
    chromosome: true,
    plasmids: true,
    ribosomes: true,
  })
  const [hover, setHoverState] = useState<HoverInfo | null>(null)
  // Keep showing the last hovered part while the card fades out.
  const [lastHover, setLastHover] = useState<HoverInfo | null>(null)
  const setHover = useCallback((h: HoverInfo | null) => {
    setHoverState(h)
    if (h) setLastHover(h)
  }, [])

  const { chromosome, plasmids } = useMemo(() => {
    if (!genome) return { chromosome: undefined, plasmids: [] }
    const sorted = [...genome.records].sort((a, b) => b.length - a.length)
    const [main, ...rest] = sorted
    return { chromosome: main, plasmids: rest.filter(isLikelyPlasmid) }
  }, [genome])

  // A new genome grows a new, but reproducible, chromosome tangle.
  const seed = genome ? (genome.totalLength % 9973) + 1 : 1

  return (
    <>
      <div className="viewer-canvas">
        <Canvas camera={{ position: [0, 0.4, 4.4], fov: 40 }} dpr={[1, 2]} gl={{ antialias: true, alpha: true }}>
          <ambientLight intensity={0.45} />
          <directionalLight position={[3, 4, 5]} intensity={1.4} />
          <directionalLight position={[-4, -2, -3]} intensity={0.6} color="#7dd3fc" />
          <pointLight position={[0, 0, 0]} intensity={0.6} color="#fbbf24" distance={2} />
          <Suspense fallback={null}>
            <Bacterium
              layers={layers}
              chromosome={chromosome}
              plasmids={plasmids}
              seed={seed}
              active={!!genome}
              onHover={setHover}
            />
            <Sparkles count={60} scale={[7, 5, 4]} size={1.6} speed={0.25} opacity={0.35} color="#99f6e4" />
          </Suspense>
          <FitCamera />
          <OrbitControls
            enablePan={false}
            minDistance={2.4}
            maxDistance={8}
            autoRotate={!hover}
            autoRotateSpeed={0.7}
            enableDamping
          />
        </Canvas>
      </div>

      <div className={`viewer-hover ${hover ? 'is-visible' : ''}`} aria-live="polite">
        {lastHover && <HoverCard hover={lastHover} genome={genome} />}
      </div>

      <footer className="viewer-layers">
        {LAYERS.map((l) => (
          <button
            key={l.id}
            type="button"
            className={`chip ${layers[l.id] ? 'is-on' : ''}`}
            onClick={() => setLayers((v) => ({ ...v, [l.id]: !v[l.id] }))}
            aria-pressed={layers[l.id]}
          >
            <span className="swatch" style={{ background: l.swatch }} />
            {l.label}
          </button>
        ))}
      </footer>
      <p className="viewer-hint">Drag to rotate · scroll to zoom · hover a structure · toggle layers to peel the cell</p>
    </>
  )
}

// Pull the camera back on narrow/tall viewports so the whole cell stays in frame.
function FitCamera() {
  const { size, camera } = useThree()
  const aspect = size.width / size.height
  useEffect(() => {
    camera.position.setLength(4.4 * Math.max(1, 1.15 / aspect))
  }, [aspect, camera])
  return null
}

function HoverCard({ hover, genome }: { hover: HoverInfo; genome?: FastaSummary }) {
  const label = LAYERS.find((l) => l.id === hover.layer)!.label
  const rec = hover.record
  return (
    <>
      <strong>{rec && hover.layer === 'plasmids' ? `Plasmid ${rec.id}` : label}</strong>
      <p>{DESCRIPTIONS[hover.layer]}</p>
      {rec && (
        <p className="mono">
          {rec.id} · {formatBp(rec.length)} · GC {(rec.gc * 100).toFixed(1)}%
        </p>
      )}
      {hover.layer === 'chromosome' && !genome && <p className="muted">Load a genome to map it here.</p>}
    </>
  )
}
