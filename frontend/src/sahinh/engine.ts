import { CAR_LENGTH, carCorners, stepCar, type CarState } from '../sim/car'
import { COURSE, forward, heightAt, lightAt, offRoute, onCourse, project, shapeContains, type Station } from './course'

export type SimStatus = 'ready' | 'running' | 'paused' | 'finished'
export type Signal = 'left' | 'right' | null

/** Held driving keys, relative to the car (not the screen as in the town simulator). */
export interface DriveKeys {
  throttle: boolean
  brake: boolean
  left: boolean
  right: boolean
  /** Hold the car still (foot brake / handbrake), e.g. on the hill. */
  hold: boolean
}

export type Fault =
  | 'kerb'
  | 'wrong_way'
  | 'start_signal'
  | 'start_late'
  | 'no_stop'
  | 'stop_over'
  | 'stop_short'
  | 'rollback'
  | 'hill_late'
  | 'tracks'
  | 'red_light'
  | 'park_skip'
  | 'speed_low'
  | 'speed_high'
  | 'finish_signal'

/** Deductions are for practice only; they approximate the exam, not quote it. */
export const FAULTS: Readonly<Record<Fault, { label: string; points: number }>> = {
  kerb: { label: 'Bánh xe chạm vạch / vỉa giới hạn', points: 5 },
  wrong_way: { label: 'Đi sai đường', points: 5 },
  start_signal: { label: 'Không bật xi nhan trái khi xuất phát', points: 5 },
  start_late: { label: 'Quá 20 giây không xuất phát', points: 5 },
  no_stop: { label: 'Không dừng xe ở vạch dừng', points: 5 },
  stop_over: { label: 'Dừng xe quá vạch dừng', points: 5 },
  stop_short: { label: 'Dừng xe cách vạch dừng quá 1 m', points: 5 },
  rollback: { label: 'Xe tụt dốc quá 50 cm', points: 5 },
  hill_late: { label: 'Quá 30 giây không khởi hành trên dốc', points: 5 },
  tracks: { label: 'Bánh xe không đi trong vệt', points: 5 },
  red_light: { label: 'Vượt đèn đỏ', points: 10 },
  park_skip: { label: 'Không ghép xe vào nơi đỗ', points: 5 },
  speed_low: { label: 'Không tăng tốc lên trên 20 km/h', points: 5 },
  speed_high: { label: 'Không giảm tốc về dưới 20 km/h', points: 5 },
  finish_signal: { label: 'Không bật xi nhan phải khi về đích', points: 5 },
}

export const PASS_SCORE = 80

export interface FaultEvent {
  kind: Fault
  /** Simulation time in seconds. */
  at: number
  station: number
}

/** Bookkeeping for the station being driven; reset on entering the next one. */
interface StationState {
  faults: Set<Fault>
  stoppedAt: number | null
  stoppedS: number
  maxKmh: number
  parked: boolean
}

/** Mutable simulation state, owned by the animation loop (not React state). */
export interface CourseSim {
  status: SimStatus
  t: number
  car: CarState
  /** Ground height under the car and its nose-up pitch, for the 3D view. */
  height: number
  pitch: number
  braking: boolean
  holding: boolean
  signal: Signal
  /** Progress along the course centre line. */
  index: number
  s: number
  lateral: number
  /** Front bumper progress, to judge stop lines. */
  sFront: number
  /** Index into COURSE.stations; equals its length once finished. */
  station: number
  state: StationState
  lost: boolean
  onKerb: boolean
  faults: FaultEvent[]
}

export const STEP = 1 / 60
const G = 9.81
const HOLD_DECEL = 9
/** Below this the car counts as stopped (m/s). */
const STOPPED = 0.05
const KERB_COOLDOWN = 1.5
const TRACK_TOLERANCE = 0.35
const ROLLBACK_LIMIT = 0.5

const freshState = (): StationState => ({ faults: new Set(), stoppedAt: null, stoppedS: 0, maxKmh: 0, parked: false })

export function createCourseSim(): CourseSim {
  const { start } = COURSE
  const p = project(start, 0)
  return {
    status: 'ready',
    t: 0,
    car: { x: start.x, y: start.y, heading: start.heading, speed: 0, steer: 0 },
    height: 0,
    pitch: 0,
    braking: false,
    holding: false,
    signal: null,
    index: p.index,
    s: p.s,
    lateral: p.lateral,
    sFront: p.s + CAR_LENGTH / 2,
    station: 0,
    state: freshState(),
    lost: false,
    onKerb: false,
    faults: [],
  }
}

export const currentStation = (sim: CourseSim): Station | undefined => COURSE.stations[sim.station]

/** Rise per metre along the car's heading, from the ground under its bumpers. */
function gradeOf(car: CarState): number {
  const f = forward(car.heading)
  const half = CAR_LENGTH / 2
  const front = heightAt({ x: car.x + f.x * half, y: car.y + f.y * half })
  const back = heightAt({ x: car.x - f.x * half, y: car.y - f.y * half })
  return (front - back) / CAR_LENGTH
}

function fault(sim: CourseSim, kind: Fault, once = true) {
  if (once) {
    if (sim.state.faults.has(kind)) return
    sim.state.faults.add(kind)
  }
  sim.faults.push({ kind, at: sim.t, station: currentStation(sim)?.id ?? COURSE.stations.length })
}

export function stepCourseSim(sim: CourseSim, keys: DriveKeys, dt: number): void {
  if (sim.status !== 'running') return
  sim.t += dt

  // Gravity pulls the car back down the slope unless the brake holds it.
  const grade = gradeOf(sim.car)
  let speed = sim.car.speed
  if (keys.hold) speed = Math.sign(speed) * Math.max(0, Math.abs(speed) - HOLD_DECEL * dt)
  const controls = keys.hold
    ? { throttle: false, brake: false, left: keys.left, right: keys.right }
    : { throttle: keys.throttle, brake: keys.brake, left: keys.left, right: keys.right }
  const next = stepCar({ ...sim.car, speed }, controls, dt)
  // After the step, not before: stepCar stops a car that is pressing the throttle while rolling
  // backwards, so gravity applied first would pin it to the slope for good.
  if (!keys.hold) next.speed -= G * (grade / Math.hypot(1, grade)) * dt

  const hitKerb = carCorners(next).some((corner) => !onCourse(corner))
  sim.car = hitKerb ? { ...sim.car, speed: 0, steer: next.steer } : next
  if (hitKerb && !sim.onKerb && !sim.faults.some((f) => f.kind === 'kerb' && sim.t - f.at < KERB_COOLDOWN)) {
    fault(sim, 'kerb', false)
  }
  sim.onKerb = hitKerb
  sim.braking = (controls.brake && sim.car.speed > 0.1) || (keys.hold && Math.abs(sim.car.speed) > 0.1)
  sim.holding = keys.hold
  sim.height = heightAt(sim.car)
  sim.pitch = Math.atan(gradeOf(sim.car))

  const p = project(sim.car, sim.index)
  const prevS = sim.s
  const prevFront = sim.sFront
  sim.index = p.index
  sim.s = p.s
  sim.lateral = p.lateral
  sim.sFront = p.s + (CAR_LENGTH / 2) * Math.cos(sim.car.heading - p.heading)

  const lost = offRoute(sim.car)
  if (lost && !sim.lost) fault(sim, 'wrong_way', false)
  sim.lost = lost

  judge(sim, prevS, prevFront)
}

/** Applies the current station's exercise, then moves on once the car has driven past it. */
function judge(sim: CourseSim, prevS: number, prevFront: number) {
  const station = currentStation(sim)
  if (!station) return
  const { task } = station
  const st = sim.state
  const kmh = Math.abs(sim.car.speed) * 3.6
  const stopped = Math.abs(sim.car.speed) < STOPPED
  const frontCrossed = (line: number) => prevFront < line && sim.sFront >= line
  const crossed = (line: number) => prevS < line && sim.s >= line

  switch (task.kind) {
    case 'start':
      if (frontCrossed(task.line)) {
        if (sim.signal !== 'left') fault(sim, 'start_signal')
        if (sim.t > 20) fault(sim, 'start_late')
      }
      break
    case 'stop': {
      const gap = task.line - sim.sFront
      if (st.stoppedAt === null && stopped && gap < 4 && gap > -2.5) {
        st.stoppedAt = sim.t
        st.stoppedS = sim.s
        if (gap < 0) fault(sim, 'stop_over')
        else if (gap > 1) fault(sim, 'stop_short')
      }
      if (task.decor === 'hill' && st.stoppedAt !== null && st.stoppedS - sim.s > ROLLBACK_LIMIT) fault(sim, 'rollback')
      if (frontCrossed(task.line + 2.5)) {
        if (st.stoppedAt === null) fault(sim, 'no_stop')
        else if (task.decor === 'hill' && sim.t - st.stoppedAt > 30) fault(sim, 'hill_late')
      }
      break
    }
    case 'light':
      if (frontCrossed(task.line) && lightAt(sim.t) === 'red') fault(sim, 'red_light')
      break
    case 'tracks':
      if (sim.s >= task.from && sim.s <= task.to && Math.abs(sim.lateral) > TRACK_TOLERANCE) fault(sim, 'tracks')
      break
    case 'park':
      if (!st.parked && stopped && carCorners(sim.car).every((c) => shapeContains(task.bay, c))) st.parked = true
      break
    case 'speed':
      if (sim.s >= task.from && sim.s <= task.mid) st.maxKmh = Math.max(st.maxKmh, kmh)
      if (crossed(task.mid) && st.maxKmh <= 20) fault(sim, 'speed_low')
      if (crossed(task.to) && kmh >= 20) fault(sim, 'speed_high')
      break
    case 'finish':
      if (frontCrossed(task.line)) {
        if (sim.signal !== 'right') fault(sim, 'finish_signal')
        sim.status = 'finished'
        sim.station = COURSE.stations.length
      }
      return
    case 'pass':
      break
  }

  if (sim.s >= station.sEnd) {
    if (task.kind === 'park' && !st.parked) fault(sim, 'park_skip')
    sim.station += 1
    sim.state = freshState()
  }
}

export function toggleSignal(sim: CourseSim, side: 'left' | 'right'): void {
  sim.signal = sim.signal === side ? null : side
}

export function score(faults: readonly FaultEvent[]): number {
  return Math.max(0, 100 - faults.reduce((sum, f) => sum + FAULTS[f.kind].points, 0))
}

/** The parking exercise is done once the whole car has stopped inside the bay. */
export const isParked = (sim: CourseSim): boolean => sim.state.parked
