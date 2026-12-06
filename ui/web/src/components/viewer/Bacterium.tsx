import { useFrame, type ThreeEvent } from '@react-three/fiber'
import { useMemo, useRef } from 'react'
import * as THREE from 'three'
import type { FastaRecord } from '../../lib/fasta'
import { appendages, nucleoidCurve, rng, sampleInside, wobblyCapsule, type CellShape } from './geometry'

export type LayerId = 'capsule' | 'membrane' | 'fimbriae' | 'chromosome' | 'plasmids' | 'ribosomes'

export interface HoverInfo {
  layer: LayerId
  record?: FastaRecord
}

interface Props {
  layers: Record<LayerId, boolean>
  chromosome?: FastaRecord
  plasmids: FastaRecord[]
  seed: number
  active: boolean // a genome is loaded
  onHover: (h: HoverInfo | null) => void
}

// K. pneumoniae: a short rod.
const CELL: CellShape = { r: 0.5, half: 0.95 }

const COLORS = {
  capsule: new THREE.Color('#7dd3fc'),
  membrane: new THREE.Color('#5eead4'),
  fimbriae: new THREE.Color('#99f6e4'),
  chromosomeIdle: new THREE.Color('#64748b'),
  chromosome: new THREE.Color('#fbbf24'),
  plasmid: new THREE.Color('#c4b5fd'),
}

// Soft glowing shell for the polysaccharide capsule (fresnel rim).
const capsuleShader = {
  uniforms: { uColor: { value: COLORS.capsule }, uTime: { value: 0 }, uStrength: { value: 1 } },
  vertexShader: /* glsl */ `
    varying vec3 vNormal;
    varying vec3 vView;
    void main() {
      vec4 mv = modelViewMatrix * vec4(position, 1.0);
      vNormal = normalize(normalMatrix * normal);
      vView = normalize(-mv.xyz);
      gl_Position = projectionMatrix * mv;
    }`,
  fragmentShader: /* glsl */ `
    uniform vec3 uColor;
    uniform float uTime;
    uniform float uStrength;
    varying vec3 vNormal;
    varying vec3 vView;
    void main() {
      float rim = pow(1.0 - abs(dot(vNormal, vView)), 2.2);
      float pulse = 0.85 + 0.15 * sin(uTime * 1.2);
      gl_FragColor = vec4(uColor, (rim * 0.75 + 0.04) * pulse * uStrength);
    }`,
}

export function Bacterium({ layers, chromosome, plasmids, seed, active, onHover }: Props) {
  const membraneGeo = useMemo(() => wobblyCapsule(CELL, 0.018, 3), [])
  const capsuleGeo = useMemo(() => wobblyCapsule({ r: CELL.r + 0.2, half: CELL.half }, 0.035, 7), [])

  // Many short type 1 / type 3 fimbriae
  const fimbriaeGeo = useMemo(
    () => appendages(CELL, { count: 150, minLen: 0.22, maxLen: 0.4, radius: 0.005, seed: 11 }),
    [],
  )

  const chromosomeGeo = useMemo(
    () => new THREE.TubeGeometry(nucleoidCurve(CELL, seed), 3000, 0.0075, 5, false),
    [seed],
  )

  const ribosomes = useMemo(() => {
    const rand = rng(seed + 99)
    const arr = new Float32Array(700 * 3)
    for (let i = 0; i < 700; i++) sampleInside(CELL, 0.9, rand).toArray(arr, i * 3)
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(arr, 3))
    return g
  }, [seed])

  const plasmidPlacements = useMemo(() => {
    const rand = rng(seed + 7)
    const maxLen = Math.max(...plasmids.map((p) => p.length), 1)
    return plasmids.slice(0, 10).map((rec) => ({
      rec,
      pos: sampleInside(CELL, 0.55, rand),
      rot: new THREE.Euler(rand() * Math.PI, rand() * Math.PI, 0),
      radius: 0.05 + 0.07 * Math.sqrt(rec.length / maxLen),
      spin: 0.2 + rand() * 0.4,
    }))
  }, [plasmids, seed])

  // Animated state
  const capsuleMat = useRef<THREE.ShaderMaterial>(null)
  const chromoMat = useRef<THREE.MeshStandardMaterial>(null)
  const chromoGroup = useRef<THREE.Group>(null)
  const plasmidGroup = useRef<THREE.Group>(null)
  const reveal = useRef(active ? 1 : 0)

  useFrame((state, dt) => {
    const t = state.clock.elapsedTime
    reveal.current = THREE.MathUtils.damp(reveal.current, active ? 1 : 0, 2.2, dt)
    if (capsuleMat.current) capsuleMat.current.uniforms.uTime.value = t
    if (chromoMat.current) {
      chromoMat.current.color.lerpColors(COLORS.chromosomeIdle, COLORS.chromosome, reveal.current)
      chromoMat.current.emissiveIntensity = 0.15 + reveal.current * 0.55
      chromoMat.current.opacity = 0.35 + reveal.current * 0.65
    }
    if (chromoGroup.current) chromoGroup.current.rotation.y = t * 0.05
    plasmidGroup.current?.children.forEach((c, i) => {
      c.rotation.x += dt * plasmidPlacements[i]?.spin
      c.rotation.z += dt * plasmidPlacements[i]?.spin * 0.6
      c.position.y = plasmidPlacements[i].pos.y + Math.sin(t * 0.8 + i) * 0.03
    })
  })

  const hover = (h: HoverInfo) => (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation()
    onHover(h)
    document.body.style.cursor = 'help'
  }
  const out = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation()
    onHover(null)
    document.body.style.cursor = ''
  }

  return (
    <group rotation={[0.25, 0, Math.PI / 2 - 0.2]}>
      {layers.chromosome && (
        <group ref={chromoGroup}>
          <mesh
            geometry={chromosomeGeo}
            onPointerOver={hover({ layer: 'chromosome', record: chromosome })}
            onPointerOut={out}
          >
            <meshStandardMaterial
              ref={chromoMat}
              color={COLORS.chromosomeIdle}
              emissive={COLORS.chromosome}
              emissiveIntensity={0.2}
              roughness={0.4}
              transparent
            />
          </mesh>
        </group>
      )}

      {layers.plasmids && (
        <group ref={plasmidGroup}>
          {plasmidPlacements.map((p) => (
            <mesh
              key={p.rec.id}
              position={p.pos}
              rotation={p.rot}
              onPointerOver={hover({ layer: 'plasmids', record: p.rec })}
              onPointerOut={out}
            >
              <torusGeometry args={[p.radius, 0.012, 8, 48]} />
              <meshStandardMaterial
                color={COLORS.plasmid}
                emissive={COLORS.plasmid}
                emissiveIntensity={0.6}
                roughness={0.3}
              />
            </mesh>
          ))}
        </group>
      )}

      {layers.ribosomes && (
        <points geometry={ribosomes}>
          <pointsMaterial size={0.018} color="#e2e8f0" transparent opacity={0.45} sizeAttenuation depthWrite={false} />
        </points>
      )}

      {layers.fimbriae && (
        <mesh geometry={fimbriaeGeo} onPointerOver={hover({ layer: 'fimbriae' })} onPointerOut={out}>
          <meshStandardMaterial color={COLORS.fimbriae} roughness={0.5} transparent opacity={0.8} />
        </mesh>
      )}

      {layers.membrane && (
        <mesh
          geometry={membraneGeo}
          renderOrder={1}
          onPointerOver={hover({ layer: 'membrane' })}
          onPointerOut={out}
        >
          <meshPhysicalMaterial
            color={COLORS.membrane}
            roughness={0.25}
            metalness={0}
            clearcoat={1}
            clearcoatRoughness={0.2}
            transparent
            opacity={0.26}
            depthWrite={false}
            side={THREE.FrontSide}
          />
        </mesh>
      )}

      {layers.capsule && (
        <mesh
          geometry={capsuleGeo}
          renderOrder={2}
          onPointerOver={hover({ layer: 'capsule' })}
          onPointerOut={out}
        >
          <shaderMaterial
            ref={capsuleMat}
            args={[capsuleShader]}
            transparent
            depthWrite={false}
            blending={THREE.AdditiveBlending}
          />
        </mesh>
      )}
    </group>
  )
}
