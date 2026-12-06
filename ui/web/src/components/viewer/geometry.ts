import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'

// Shared procedural geometry for the bacterium. The cell is a capsule
// (cylinder of half-length `half` capped by hemispheres of radius `r`),
// aligned with the Y axis.

export interface CellShape {
  r: number
  half: number
}

export function rng(seed: number) {
  // mulberry32: small, fast, deterministic
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Random point + outward normal on the cell surface, area-weighted. */
export function sampleSurface(s: CellShape, rand: () => number) {
  const cylArea = 2 * Math.PI * s.r * (2 * s.half)
  const capArea = 4 * Math.PI * s.r * s.r
  const theta = rand() * Math.PI * 2
  if (rand() < cylArea / (cylArea + capArea)) {
    const y = (rand() * 2 - 1) * s.half
    const n = new THREE.Vector3(Math.cos(theta), 0, Math.sin(theta))
    return { p: n.clone().multiplyScalar(s.r).setY(y), n }
  }
  const u = rand() // uniform on hemisphere: cos(phi) uniform
  const sign = rand() < 0.5 ? -1 : 1
  const sinPhi = Math.sqrt(1 - u * u)
  const n = new THREE.Vector3(sinPhi * Math.cos(theta), sign * u, sinPhi * Math.sin(theta))
  const p = n.clone().multiplyScalar(s.r).add(new THREE.Vector3(0, sign * s.half, 0))
  return { p, n }
}

/** Distance from the cell's central axis segment. */
function axisDistance(p: THREE.Vector3, half: number) {
  const y = THREE.MathUtils.clamp(p.y, -half, half)
  return Math.hypot(p.x, p.y - y, p.z)
}

/** Random point strictly inside the cell, within `frac` of the radius. */
export function sampleInside(s: CellShape, frac: number, rand: () => number) {
  const v = new THREE.Vector3()
  do {
    v.set((rand() * 2 - 1) * s.r, (rand() * 2 - 1) * (s.half + s.r), (rand() * 2 - 1) * s.r)
  } while (axisDistance(v, s.half) > s.r * frac)
  return v
}

/** Capsule geometry with a gentle organic wobble on the surface. */
export function wobblyCapsule(s: CellShape, amp: number, seed: number) {
  const g = new THREE.CapsuleGeometry(s.r, s.half * 2, 24, 64, 8)
  const pos = g.attributes.position as THREE.BufferAttribute
  const nrm = g.attributes.normal as THREE.BufferAttribute
  const k = seed * 0.37
  const p = new THREE.Vector3()
  const n = new THREE.Vector3()
  for (let i = 0; i < pos.count; i++) {
    p.fromBufferAttribute(pos, i)
    n.fromBufferAttribute(nrm, i)
    const d =
      Math.sin(p.x * 5.1 + k) * Math.sin(p.y * 3.7 + k * 2) * Math.cos(p.z * 4.3 - k) * amp +
      Math.sin(p.y * 11.0 + p.x * 7.0 + k) * amp * 0.35
    p.addScaledVector(n, d)
    pos.setXYZ(i, p.x, p.y, p.z)
  }
  g.computeVertexNormals()
  return g
}

/** Hair-like appendages (fimbriae / pili) radiating from the membrane. */
export function appendages(
  s: CellShape,
  opts: { count: number; minLen: number; maxLen: number; radius: number; seed: number },
) {
  const rand = rng(opts.seed)
  const parts: THREE.BufferGeometry[] = []
  for (let i = 0; i < opts.count; i++) {
    const { p, n } = sampleSurface(s, rand)
    const len = opts.minLen + rand() * (opts.maxLen - opts.minLen)
    // Bend the tip sideways a little so they do not look like pins.
    const side = new THREE.Vector3(rand() - 0.5, rand() - 0.5, rand() - 0.5)
      .projectOnPlane(n)
      .normalize()
      .multiplyScalar(len * (0.15 + rand() * 0.35))
    const mid = p.clone().addScaledVector(n, len * 0.55)
    const tip = p.clone().addScaledVector(n, len).add(side)
    const curve = new THREE.QuadraticBezierCurve3(p, mid, tip)
    parts.push(new THREE.TubeGeometry(curve, 8, opts.radius, 4, false))
  }
  return mergeGeometries(parts)!
}

/** Tangled chromosome: a confined random walk through the cytoplasm. */
export function nucleoidCurve(s: CellShape, seed: number, steps = 700) {
  const rand = rng(seed)
  const pts: THREE.Vector3[] = []
  const pos = new THREE.Vector3()
  const dir = new THREE.Vector3(rand() - 0.5, rand() - 0.5, rand() - 0.5).normalize()
  const limit = s.r * 0.66
  const halfLimit = s.half * 0.9
  for (let i = 0; i < steps; i++) {
    const jitter = new THREE.Vector3(rand() - 0.5, rand() - 0.5, rand() - 0.5).multiplyScalar(0.9)
    dir.add(jitter).normalize()
    const next = pos.clone().addScaledVector(dir, 0.055)
    if (axisDistance(next, halfLimit) > limit) {
      // Steer back toward the axis instead of leaving the cell.
      const y = THREE.MathUtils.clamp(next.y, -halfLimit, halfLimit)
      dir.add(new THREE.Vector3(-next.x, y - next.y, -next.z).normalize().multiplyScalar(1.6)).normalize()
      continue
    }
    pos.copy(next)
    pts.push(pos.clone())
  }
  return new THREE.CatmullRomCurve3(pts)
}
