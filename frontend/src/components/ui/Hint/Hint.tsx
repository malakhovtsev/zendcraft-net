'use client'

import { ReactNode, useId } from 'react'
import styles from './Hint.module.css'

interface HintProps {
  // What shows in the little box.
  text: ReactNode
  children: ReactNode
  // Dotted underline on the children, hinting there's more on hover.
  underline?: boolean
  className?: string
}

// Extra detail that stays out of the way until hovered, or focused for
// keyboards and taps.
const Hint = ({ text, children, underline = true, className = '' }: HintProps) => {
  const id = useId()
  return (
    <span className={`${styles.host} ${className}`} tabIndex={0} aria-describedby={id}>
      <span className={underline ? styles.underline : undefined}>{children}</span>
      <span id={id} role="tooltip" className={styles.box}>
        {text}
      </span>
    </span>
  )
}

export default Hint
