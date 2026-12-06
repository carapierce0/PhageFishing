import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Icon } from '../Icon'

/** Holds the 3D viewer inside a scrolling results page.
 *
 * The viewer's orbit controls take the mouse wheel, which on the input page is
 * what you want — it fills the column. Stacked mid-page it would trap the
 * scroll instead, so it stays inert until clicked and lets go on Escape or a
 * click elsewhere.
 */
export function ViewerSlot({ children }: { children: ReactNode }) {
  const [live, setLive] = useState(false)
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!live) return
    const away = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setLive(false)
    }
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setLive(false)
    document.addEventListener('mousedown', away)
    document.addEventListener('keydown', esc)
    return () => {
      document.removeEventListener('mousedown', away)
      document.removeEventListener('keydown', esc)
    }
  }, [live])

  return (
    <div ref={box} className={`viewer-slot ${live ? 'is-live' : ''}`}>
      {children}
      {!live && (
        <button type="button" className="viewer-gate" onClick={() => setLive(true)}>
          <span>
            <Icon name="sparkle" /> Click to explore the cell
          </span>
        </button>
      )}
      {live && (
        <span className="viewer-hint muted">
          Drag to rotate, scroll to zoom · Esc to give the page back its scroll
        </span>
      )}
    </div>
  )
}
