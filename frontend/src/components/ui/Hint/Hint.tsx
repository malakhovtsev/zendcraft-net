'use client'

import { ReactNode, useCallback, useId, useRef, useState } from 'react'
import styles from './Hint.module.css'

interface HintProps {
  // What shows in the little box.
  text: ReactNode
  children: ReactNode
  // Dotted underline on the children, hinting there's more on hover. Touch
  // screens, which can't hover, also get a small "?" after them.
  underline?: boolean
  className?: string
}

const EDGE = 8 // px kept clear of the screen's sides

// Extra detail that stays out of the way until hovered, or focused for
// keyboards and taps. Tapping it again (or anywhere else) closes it.
const Hint = ({ text, children, underline = true, className = '' }: HintProps) => {
  const id = useId()
  const host = useRef<HTMLSpanElement>(null)
  const box = useRef<HTMLSpanElement>(null)
  const [shift, setShift] = useState(0)
  const openedByTap = useRef(false)

  // The box is centred under its word; near a screen edge it slides back in.
  const place = useCallback(() => {
    const el = box.current
    if (!el) return
    el.style.setProperty('--shift', '0px')
    const rect = el.getBoundingClientRect()
    const width = document.documentElement.clientWidth
    let next = 0
    if (rect.left < EDGE) next = EDGE - rect.left
    else if (rect.right > width - EDGE) next = width - EDGE - rect.right
    el.style.setProperty('--shift', `${next}px`)
    setShift(next)
  }, [])

  return (
    <span
      ref={host}
      className={`${styles.host} ${className}`}
      tabIndex={0}
      aria-describedby={id}
      onMouseEnter={place}
      onFocus={() => {
        place()
        openedByTap.current = true
      }}
      onBlur={() => (openedByTap.current = false)}
      onPointerDown={(e) => {
        // A second tap on an open hint closes it.
        if (e.pointerType !== 'mouse' && document.activeElement === host.current && openedByTap.current) {
          e.preventDefault()
          host.current?.blur()
        }
      }}
    >
      <span className={underline ? styles.underline : undefined}>{children}</span>
      {underline && (
        <span className={styles.tapCue} aria-hidden="true">
          ?
        </span>
      )}
      <span
        id={id}
        role="tooltip"
        ref={box}
        className={styles.box}
        style={{ ['--shift' as string]: `${shift}px` }}
      >
        {text}
      </span>
    </span>
  )
}

export default Hint
