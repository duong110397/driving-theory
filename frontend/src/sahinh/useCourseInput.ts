import { useCallback, useEffect, useRef, type RefObject } from 'react'
import { isTypingTarget } from '../exam/useQuestionHotkeys'
import type { DriveKeys } from './engine'

// By `KeyboardEvent.code`, so WASD sits in the same place on any keyboard layout.
const DRIVE_KEYS: Readonly<Record<string, keyof DriveKeys>> = {
  ArrowUp: 'throttle',
  KeyW: 'throttle',
  ArrowDown: 'brake',
  KeyS: 'brake',
  ArrowLeft: 'left',
  KeyA: 'left',
  ArrowRight: 'right',
  KeyD: 'right',
  Space: 'hold',
}

export interface CourseActions {
  onSignal: (side: 'left' | 'right') => void
  onPause: () => void
  onCamera: () => void
  onGuide: () => void
}

export const releasedKeys = (): DriveKeys => ({ throttle: false, brake: false, left: false, right: false, hold: false })

/**
 * Car-relative driving: ↑/W accelerates, ↓/S brakes then reverses, ←/→ or A/D steer, Space holds the
 * car still. Q / E toggle the indicators, V switches camera, H toggles guidance, P or Esc pauses.
 */
export function useCourseInput(actions: CourseActions): { input: RefObject<DriveKeys>; release: () => void } {
  const input = useRef<DriveKeys>(releasedKeys())
  const release = useCallback(() => {
    input.current = releasedKeys()
  }, [])
  const actionsRef = useRef(actions)
  useEffect(() => {
    actionsRef.current = actions
  })

  useEffect(() => {
    function hold(e: KeyboardEvent, down: boolean): boolean {
      const key = DRIVE_KEYS[e.code]
      if (key) input.current[key] = down
      return Boolean(key)
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.altKey || e.ctrlKey || e.metaKey || isTypingTarget(e.target)) return
      if (hold(e, true)) {
        e.preventDefault() // arrows and space would scroll the page
        return
      }
      if (e.repeat) return
      const { current: a } = actionsRef
      if (e.code === 'KeyQ') a.onSignal('left')
      else if (e.code === 'KeyE') a.onSignal('right')
      else if (e.code === 'KeyV') a.onCamera()
      else if (e.code === 'KeyH') a.onGuide()
      else if (e.code === 'KeyP' || e.code === 'Escape') a.onPause()
    }
    function onKeyUp(e: KeyboardEvent) {
      hold(e, false)
    }
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    // A key released while the window is unfocused never sends keyup; don't leave the throttle stuck.
    window.addEventListener('blur', release)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
      window.removeEventListener('blur', release)
    }
  }, [release])

  return { input, release }
}
