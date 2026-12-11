import { useCallback, useEffect, useRef, useState } from 'react'
import { COURSE, lightAt, type Light } from '../sahinh/course'
import { CourseTouchControls } from '../sahinh/CourseTouchControls'
import {
  createCourseSim,
  currentStation,
  FAULTS,
  PASS_SCORE,
  score,
  STEP,
  stepCourseSim,
  toggleSignal,
  type CourseSim,
  type Fault,
  type FaultEvent,
  type Signal,
  type SimStatus,
} from '../sahinh/engine'
import { drawMinimap } from '../sahinh/minimap'
import { createCourseView, type CameraMode, type CourseView } from '../sahinh/scene'
import { useCourseInput } from '../sahinh/useCourseInput'

/** What the DOM shows; refreshed from the simulation a few times a second, not every frame. */
interface Hud {
  status: SimStatus
  kmh: number
  score: number
  /** Index of the current station; equals the station count once finished. */
  station: number
  /** The current station's exercise has been reached, so memory mode may name it. */
  revealed: boolean
  parked: boolean
  signal: Signal
  holding: boolean
  lost: boolean
  light: Light | null
  seconds: number
  faults: FaultEvent[]
  /** Faults still shown as toasts. */
  recent: FaultEvent[]
}

const HUD_INTERVAL = 100 // ms
const TOAST_SECONDS = 3
const CAMERAS: readonly { mode: CameraMode; label: string }[] = [
  { mode: 'driver', label: 'Ghế lái' },
  { mode: 'chase', label: 'Sau xe' },
  { mode: 'top', label: 'Trên cao' },
]

function snapshot(sim: CourseSim): Hud {
  const station = currentStation(sim)
  return {
    status: sim.status,
    kmh: Math.round(Math.abs(sim.car.speed) * 3.6),
    score: score(sim.faults),
    station: sim.station,
    revealed: station ? sim.s >= station.sReveal : true,
    parked: sim.state.parked,
    signal: sim.signal,
    holding: sim.holding,
    lost: sim.lost,
    light: station?.task.kind === 'light' ? lightAt(sim.t) : null,
    seconds: Math.floor(sim.t),
    faults: [...sim.faults],
    recent: sim.faults.filter((f) => sim.t - f.at < TOAST_SECONDS),
  }
}

const formatTime = (seconds: number) =>
  `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`

function tally(faults: readonly FaultEvent[]): [Fault, number][] {
  const counts = new Map<Fault, number>()
  for (const f of faults) counts.set(f.kind, (counts.get(f.kind) ?? 0) + 1)
  return [...counts]
}

const LIGHT_LABEL: Record<Light, string> = { green: 'Đèn xanh', yellow: 'Đèn vàng', red: 'Đèn đỏ' }

/** `/sa-hinh`: drive a 3D practice course (sa hình hạng B) to learn the order of the 11 exercises. */
export function CoursePage() {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const mapRef = useRef<HTMLCanvasElement>(null)
  const dialogRef = useRef<HTMLDialogElement>(null)
  const [initialSim] = useState(createCourseSim)
  const simRef = useRef<CourseSim>(initialSim)
  const [hud, setHud] = useState<Hud>(() => snapshot(initialSim))
  const [camera, setCamera] = useState<CameraMode>('chase')
  const [guided, setGuided] = useState(true)
  // Checked once up front; the scene setup below also bails out if WebGL fails later.
  const [webglError] = useState(() => !document.createElement('canvas').getContext('webgl2'))
  // The render loop reads these without restarting.
  const viewOpts = useRef({ camera, guided })
  useEffect(() => {
    viewOpts.current = { camera, guided }
  }, [camera, guided])

  const refreshHud = useCallback(() => setHud(snapshot(simRef.current)), [])

  const setStatus = useCallback(
    (status: SimStatus) => {
      simRef.current.status = status
      refreshHud()
    },
    [refreshHud],
  )

  const togglePause = useCallback(() => {
    const { status } = simRef.current
    if (status === 'running') setStatus('paused')
    else if (status === 'paused') setStatus('running')
  }, [setStatus])

  const signal = useCallback(
    (side: 'left' | 'right') => {
      if (simRef.current.status !== 'running') return
      toggleSignal(simRef.current, side)
      refreshHud()
    },
    [refreshHud],
  )

  const cycleCamera = useCallback(() => {
    setCamera((mode) => CAMERAS[(CAMERAS.findIndex((c) => c.mode === mode) + 1) % CAMERAS.length].mode)
  }, [])
  const toggleGuide = useCallback(() => setGuided((g) => !g), [])

  const { input, release } = useCourseInput({ onSignal: signal, onPause: togglePause, onCamera: cycleCamera, onGuide: toggleGuide })

  function restart() {
    dialogRef.current?.close()
    release()
    simRef.current = createCourseSim()
    setStatus('running')
  }

  // Animation loop: fixed-step physics, one 3D frame and minimap per display frame, throttled HUD.
  useEffect(() => {
    const canvas = canvasRef.current
    const map = mapRef.current
    const mapCtx = map?.getContext('2d')
    if (!canvas || !map || !mapCtx || webglError) return

    let view: CourseView
    try {
      view = createCourseView(canvas)
    } catch (error) {
      console.error('Sa hình 3D: WebGL setup failed', error)
      return
    }

    const mapSize = { width: 0, height: 0, dpr: 1 }
    const resize = () => {
      const dpr = window.devicePixelRatio || 1
      view.resize(canvas.clientWidth, canvas.clientHeight, dpr)
      mapSize.dpr = dpr
      mapSize.width = map.clientWidth
      mapSize.height = map.clientHeight
      map.width = Math.round(mapSize.width * dpr)
      map.height = Math.round(mapSize.height * dpr)
    }
    resize()
    const observer = new ResizeObserver(resize)
    observer.observe(canvas)

    let frame = 0
    let last = performance.now()
    let lastHud = 0
    let pending = 0
    let lastHudKey = ''
    const tick = (now: number) => {
      // Cap the catch-up after a stalled tab so the car doesn't teleport.
      const elapsed = Math.min((now - last) / 1000, 0.1)
      pending += elapsed
      last = now
      const sim = simRef.current
      while (pending >= STEP) {
        stepCourseSim(sim, input.current, STEP)
        pending -= STEP
      }
      view.render(sim, { ...viewOpts.current, dt: elapsed })
      drawMinimap(mapCtx, mapSize, sim, viewOpts.current.guided)

      if (now - lastHud >= HUD_INTERVAL || sim.status === 'finished') {
        lastHud = now
        const next = snapshot(sim)
        const key = JSON.stringify(next)
        if (key !== lastHudKey) {
          lastHudKey = key
          setHud(next)
        }
      }
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      view.dispose()
    }
  }, [input, webglError])

  // Pause when the tab is hidden: the clock shouldn't count it as driving.
  useEffect(() => {
    const onVisibility = () => {
      if (document.hidden && simRef.current.status === 'running') setStatus('paused')
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => document.removeEventListener('visibilitychange', onVisibility)
  }, [setStatus])

  useEffect(() => {
    if (hud.status !== 'finished') return
    if (!dialogRef.current?.open) dialogRef.current?.showModal()
  }, [hud.status])

  const station = COURSE.stations[hud.station]
  const total = COURSE.stations.length
  const passed = hud.score >= PASS_SCORE
  const faultsAt = (id: number) => hud.faults.filter((f) => f.station === id).length

  return (
    <main className="sim course">
      <div className="sim-head">
        <h1>Sa hình 3D</h1>
        <div className="sim-actions">
          <div className="course-switch" role="group" aria-label="Góc nhìn">
            {CAMERAS.map((c) => (
              <button
                key={c.mode}
                type="button"
                className={`btn btn-quiet${camera === c.mode ? ' is-active' : ''}`}
                aria-pressed={camera === c.mode}
                onClick={() => setCamera(c.mode)}
              >
                {c.label}
              </button>
            ))}
          </div>
          <button type="button" className="btn btn-quiet" aria-pressed={guided} onClick={toggleGuide}>
            {guided ? 'Tắt hướng dẫn' : 'Bật hướng dẫn'}
          </button>
          {(hud.status === 'running' || hud.status === 'paused') && (
            <button type="button" className="btn btn-quiet" onClick={togglePause}>
              {hud.status === 'paused' ? 'Tiếp tục' : 'Tạm dừng'}
            </button>
          )}
          {hud.status !== 'ready' && (
            <button type="button" className="btn btn-quiet" onClick={restart}>
              Lái lại
            </button>
          )}
        </div>
      </div>

      <div className="course-layout">
        <div className="sim-stage">
          <canvas
            ref={canvasRef}
            className="sim-canvas"
            role="img"
            aria-label="Sân sa hình 3D với xe của bạn màu đỏ"
          />
          <canvas ref={mapRef} className="course-map" aria-hidden="true" />

          <div className="sim-hud">
            <div className="sim-gauge">
              <span className={`sim-blinker${hud.signal === 'left' ? ' is-on' : ''}`} aria-hidden="true">
                ◀
              </span>
              <span className="sim-speed">
                {hud.kmh}
                <small>km/h</small>
              </span>
              <span className={`sim-blinker${hud.signal === 'right' ? ' is-on' : ''}`} aria-hidden="true">
                ▶
              </span>
              {hud.holding && <span className="course-badge">Giữ phanh</span>}
            </div>
            <dl className="sim-stats">
              <div>
                <dt>Điểm</dt>
                <dd className={hud.score < PASS_SCORE ? 'is-failing' : undefined}>{hud.score}</dd>
              </div>
              <div>
                <dt>Bài</dt>
                <dd>
                  {Math.min(hud.station + 1, total)}/{total}
                </dd>
              </div>
              <div>
                <dt>Thời gian</dt>
                <dd>{formatTime(hud.seconds)}</dd>
              </div>
            </dl>
            {station && (
              <div className="sim-hint">
                {guided || hud.revealed ? (
                  <strong>
                    Bài {station.id}: {station.name}
                  </strong>
                ) : (
                  <strong>Bài {station.id}: bạn nhớ bài này là gì?</strong>
                )}
                {guided && <p>{station.hint}</p>}
                {hud.light && <p className={`course-light is-${hud.light}`}>{LIGHT_LABEL[hud.light]}</p>}
                {station.task.kind === 'park' && hud.parked && <p className="course-ok">Đã ghép xe xong, đi tiếp.</p>}
              </div>
            )}
            {hud.lost && <p className="sim-hint course-lost">Sai đường! Quay lại đường sa hình.</p>}
          </div>

          <ul className="sim-toasts" aria-live="polite">
            {hud.recent.map((f) => (
              <li key={`${f.kind}-${f.at}`}>
                <strong>−{FAULTS[f.kind].points}</strong> {FAULTS[f.kind].label}
              </li>
            ))}
          </ul>

          {webglError && (
            <div className="sim-overlay">
              <div className="sim-card">
                <h2>Không mở được chế độ 3D</h2>
                <p>Trình duyệt này không hỗ trợ WebGL. Hãy thử Chrome, Edge hoặc Safari bản mới.</p>
              </div>
            </div>
          )}
          {!webglError && hud.status === 'ready' && (
            <div className="sim-overlay">
              <div className="sim-card">
                <h2>Luyện nhớ sa hình hạng B</h2>
                <p>
                  Lái hết {total} bài theo đúng thứ tự thi. Chế độ <strong>hướng dẫn</strong> hiện biển số bài, mũi tên và
                  việc cần làm. Chế độ <strong>tự nhớ</strong> ẩn hết, bạn phải tự nhớ đường và bài tiếp theo.
                </p>
                <fieldset className="course-modes">
                  <legend>Chế độ</legend>
                  <label>
                    <input type="radio" name="guide" checked={guided} onChange={() => setGuided(true)} /> Có hướng dẫn
                  </label>
                  <label>
                    <input type="radio" name="guide" checked={!guided} onChange={() => setGuided(false)} /> Tự nhớ đường
                  </label>
                </fieldset>
                <ul className="sim-keys">
                  <li>
                    <kbd>↑</kbd>/<kbd>W</kbd> ga · <kbd>↓</kbd>/<kbd>S</kbd> phanh, đứng yên thì lùi · <kbd>←</kbd>{' '}
                    <kbd>→</kbd>/<kbd>A</kbd> <kbd>D</kbd> đánh lái
                  </li>
                  <li>
                    <kbd>Space</kbd> giữ phanh (dùng ở bài dốc) · <kbd>Q</kbd>/<kbd>E</kbd> xi nhan trái/phải
                  </li>
                  <li>
                    <kbd>V</kbd> đổi góc nhìn · <kbd>H</kbd> bật/tắt hướng dẫn · <kbd>P</kbd> tạm dừng
                  </li>
                </ul>
                <button type="button" className="btn btn-primary btn-block" onClick={() => setStatus('running')}>
                  Bắt đầu
                </button>
              </div>
            </div>
          )}
          {hud.status === 'paused' && (
            <div className="sim-overlay">
              <div className="sim-card">
                <h2>Đang tạm dừng</h2>
                <button type="button" className="btn btn-primary btn-block" onClick={togglePause}>
                  Tiếp tục
                </button>
              </div>
            </div>
          )}

          {hud.status === 'running' && <CourseTouchControls input={input} onSignal={signal} />}
        </div>

        <aside className="course-list" aria-label="Thứ tự các bài thi">
          <h2>Thứ tự bài thi</h2>
          <ol>
            {COURSE.stations.map((s, i) => {
              const done = i < hud.station
              const current = i === hud.station
              const known = guided || done || (current && hud.revealed)
              const count = faultsAt(s.id)
              return (
                <li key={s.id} className={done ? 'is-done' : current ? 'is-current' : undefined}>
                  <span className="course-num">{done ? '✓' : s.id}</span>
                  <span>{known ? s.name : '? ? ?'}</span>
                  {count > 0 && <span className="course-faults">{count} lỗi</span>}
                </li>
              )
            })}
          </ol>
        </aside>
      </div>

      <p className="sim-note muted">
        Sân do ứng dụng tự vẽ theo thứ tự 11 bài sa hình hạng B, kích thước gần đúng để luyện nhớ đường. Điểm trừ chỉ mang tính
        tham khảo, không thay cho quy định chấm thi hiện hành.
      </p>

      <dialog ref={dialogRef} className="confirm sim-result" aria-labelledby="course-result-title">
        <h2 id="course-result-title" className={passed ? 'is-pass' : 'is-fail'}>
          {passed ? 'Đạt' : 'Chưa đạt'}: {hud.score}/100 điểm
        </h2>
        <p>
          Hoàn thành {total} bài trong {formatTime(hud.seconds)}
          {guided ? ' (có hướng dẫn)' : ' (tự nhớ đường)'}. Cần từ {PASS_SCORE} điểm để đạt.
        </p>
        {hud.faults.length === 0 ? (
          <p>Không mắc lỗi nào. Tuyệt vời!</p>
        ) : (
          <ul className="sim-rules">
            {tally(hud.faults).map(([kind, count]) => (
              <li key={kind}>
                {FAULTS[kind].label} ×{count} <span>−{FAULTS[kind].points * count}</span>
              </li>
            ))}
          </ul>
        )}
        <div className="confirm-actions">
          <button type="button" className="btn btn-quiet" onClick={() => dialogRef.current?.close()}>
            Đóng
          </button>
          <button type="button" className="btn btn-primary" onClick={restart}>
            Lái lại
          </button>
        </div>
      </dialog>
    </main>
  )
}
