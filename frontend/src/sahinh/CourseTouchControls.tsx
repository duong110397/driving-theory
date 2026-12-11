import type { PointerEvent, RefObject } from 'react'
import type { DriveKeys } from './engine'

interface Props {
  input: RefObject<DriveKeys>
  onSignal: (side: 'left' | 'right') => void
}

/** Hold-to-drive pedals and steering for touch screens; hidden by CSS when a mouse is available. */
export function CourseTouchControls({ input, onSignal }: Props) {
  function pad(key: keyof DriveKeys, label: string, text: string, className = '') {
    const set = (down: boolean) => (e: PointerEvent<HTMLButtonElement>) => {
      if (down) e.currentTarget.setPointerCapture(e.pointerId)
      input.current[key] = down
    }
    return (
      <button
        type="button"
        className={`sim-pad ${className}`}
        aria-label={label}
        onPointerDown={set(true)}
        onPointerUp={set(false)}
        onPointerCancel={set(false)}
        onLostPointerCapture={set(false)}
        onContextMenu={(e) => e.preventDefault()}
      >
        {text}
      </button>
    )
  }

  return (
    <div className="sim-touch">
      <div className="sim-touch-group">
        {pad('left', 'Đánh lái trái', '◀')}
        {pad('right', 'Đánh lái phải', '▶')}
      </div>
      <div className="sim-touch-group course-touch-signals">
        <button type="button" className="sim-pad sim-pad-small" onClick={() => onSignal('left')}>
          Xi nhan trái
        </button>
        <button type="button" className="sim-pad sim-pad-small" onClick={() => onSignal('right')}>
          Xi nhan phải
        </button>
      </div>
      <div className="sim-touch-group">
        {pad('hold', 'Giữ phanh', 'Giữ', 'sim-pad-small course-pad-hold')}
        {pad('brake', 'Phanh, lùi', 'Phanh')}
        {pad('throttle', 'Ga', 'Ga')}
      </div>
    </div>
  )
}
