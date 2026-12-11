/**
 * A practice test course (sa hình hạng B), drawn as data. Units are metres; the plane uses the same
 * convention as the town simulator: x grows east, y grows south, heading 0 faces east and a growing
 * heading turns right (clockwise seen from above).
 *
 * The layout is our own drawing of the 11 exercises in their exam order, not a survey of a real
 * centre: lane widths are a little generous so the course is drivable with a keyboard. Every number
 * that shapes the course lives in `buildCourse`, so it can be tuned without touching the rest.
 */

export interface Vec {
  x: number
  y: number
}

export interface Pose extends Vec {
  heading: number
}

/** `route` is the course itself, `bay` a parking space, `branch` a road that leads off the course. */
export type ShapeRole = 'route' | 'bay' | 'branch'

/** Which long sides of a road rectangle get a painted kerb line. */
export type Edges = 'both' | 'left' | 'right' | 'none'

export interface RectShape {
  kind: 'rect'
  /** Centre. */
  x: number
  y: number
  heading: number
  halfLen: number
  halfWid: number
  role: ShapeRole
  edges: Edges
}

export interface ArcShape {
  kind: 'arc'
  cx: number
  cy: number
  rIn: number
  rOut: number
  /** Angle (atan2 on the plane) where the sweep starts; it runs clockwise for `sweep` radians. */
  start: number
  sweep: number
  role: ShapeRole
}

export type Shape = RectShape | ArcShape

/** A point on the course centre line, every `SAMPLE_STEP` metres. */
export interface PathSample extends Pose {
  /** Distance along the course from its start. */
  s: number
  /** Half the drivable width here. */
  halfWid: number
}

export interface Hill {
  /** Foot of the up-slope, on the centre line. */
  from: Pose
  up: number
  flat: number
  down: number
  rise: number
  halfWid: number
}

export type Task =
  | { kind: 'start'; line: number }
  | { kind: 'stop'; line: number; decor: 'zebra' | 'hill' | 'rail' }
  | { kind: 'tracks'; from: number; to: number }
  | { kind: 'light'; line: number }
  | { kind: 'pass' }
  | { kind: 'park'; bay: RectShape; style: 'reverse' | 'parallel' }
  | { kind: 'speed'; from: number; mid: number; to: number }
  | { kind: 'finish'; line: number }

export interface Station {
  id: number
  name: string
  /** What to do there, shown in guided mode. */
  hint: string
  /** The station spans [sStart, sEnd) along the course. */
  sStart: number
  sEnd: number
  /** Where the exercise really begins; memory mode names the station only once the car gets here. */
  sReveal: number
  task: Task
}

export interface Course {
  shapes: Shape[]
  samples: PathSample[]
  length: number
  stations: Station[]
  hills: Hill[]
  start: Pose
  bounds: { minX: number; minY: number; maxX: number; maxY: number }
}

export const SAMPLE_STEP = 0.5
const TAU = Math.PI * 2
const deg = (d: number) => (d * Math.PI) / 180

export const forward = (h: number): Vec => ({ x: Math.cos(h), y: Math.sin(h) })
/** Unit vector to the right of a heading. */
export const rightOf = (h: number): Vec => ({ x: -Math.sin(h), y: Math.cos(h) })
const mod = (a: number, n: number) => ((a % n) + n) % n

/** Draws the course like a turtle: straights, smooth arcs and sharp corners, recording the centre line. */
class Builder {
  readonly shapes: Shape[] = []
  readonly samples: PathSample[] = []
  readonly hills: Hill[] = []
  pose: Pose
  s = 0
  halfWid: number
  private lastRect: RectShape | null = null
  /** A sharp corner was just turned: the next straight reaches back to fill it. */
  private cornerFill = 0

  constructor(start: Pose, halfWid: number) {
    this.pose = { ...start }
    this.halfWid = halfWid
  }

  private sample(p: Pose, s: number) {
    this.samples.push({ x: p.x, y: p.y, heading: p.heading, s, halfWid: this.halfWid })
  }

  straight(len: number, opts: { halfWid?: number; edges?: Edges } = {}): this {
    if (opts.halfWid !== undefined) this.halfWid = opts.halfWid
    const { x, y, heading } = this.pose
    const d = forward(heading)
    for (let t = 0; t < len; t += SAMPLE_STEP) this.sample({ x: x + d.x * t, y: y + d.y * t, heading }, this.s + t)
    const back = this.cornerFill
    const rect: RectShape = {
      kind: 'rect',
      x: x + (d.x * (len - back)) / 2,
      y: y + (d.y * (len - back)) / 2,
      heading,
      halfLen: (len + back) / 2,
      halfWid: this.halfWid,
      role: 'route',
      edges: opts.edges ?? 'both',
    }
    this.shapes.push(rect)
    this.lastRect = rect
    this.cornerFill = 0
    this.pose = { x: x + d.x * len, y: y + d.y * len, heading }
    this.s += len
    return this
  }

  /** A smooth bend; positive degrees turn right. */
  arc(radius: number, degrees: number): this {
    const { x, y, heading } = this.pose
    const turn = deg(degrees)
    const side = Math.sign(turn)
    const r = rightOf(heading)
    const cx = x + r.x * radius * side
    const cy = y + r.y * radius * side
    const a0 = Math.atan2(y - cy, x - cx)
    const len = Math.abs(turn) * radius
    for (let t = 0; t < len; t += SAMPLE_STEP) {
      const a = a0 + (t / radius) * side
      this.sample({ x: cx + Math.cos(a) * radius, y: cy + Math.sin(a) * radius, heading: heading + (t / radius) * side }, this.s + t)
    }
    const a1 = a0 + turn
    this.shapes.push({
      kind: 'arc',
      cx,
      cy,
      rIn: radius - this.halfWid,
      rOut: radius + this.halfWid,
      start: mod(Math.min(a0, a1), TAU),
      sweep: Math.abs(turn),
      role: 'route',
    })
    this.lastRect = null
    this.cornerFill = 0
    this.pose = { x: cx + Math.cos(a1) * radius, y: cy + Math.sin(a1) * radius, heading: heading + turn }
    this.s += len
    return this
  }

  /** A square corner (the right-angle exercise): both straights run on to fill the outside corner. */
  corner(degrees: number): this {
    const last = this.lastRect
    if (last) {
      const d = forward(last.heading)
      last.x += (d.x * last.halfWid) / 2
      last.y += (d.y * last.halfWid) / 2
      last.halfLen += last.halfWid / 2
    }
    this.cornerFill = this.halfWid
    this.pose = { ...this.pose, heading: this.pose.heading + deg(degrees) }
    return this
  }

  hill(up: number, flat: number, down: number, rise: number): this {
    this.hills.push({ from: { ...this.pose }, up, flat, down, rise, halfWid: this.halfWid })
    return this
  }

  /** A rectangle beside the course, `offset` metres right (negative: left) of the centre line, `ahead` metres on. */
  side(ahead: number, offset: number, len: number, wid: number, heading: number, role: ShapeRole): RectShape {
    const f = forward(this.pose.heading)
    const r = rightOf(this.pose.heading)
    const rect: RectShape = {
      kind: 'rect',
      x: this.pose.x + f.x * ahead + r.x * offset,
      y: this.pose.y + f.y * ahead + r.y * offset,
      heading,
      halfLen: len / 2,
      halfWid: wid / 2,
      role,
      edges: 'both',
    }
    this.shapes.push(rect)
    return rect
  }

  finish(): { samples: PathSample[]; length: number } {
    this.sample(this.pose, this.s)
    return { samples: this.samples, length: this.s }
  }
}

function buildCourse(): Course {
  const start: Pose = { x: 0, y: 0, heading: 0 }
  const b = new Builder(start, 3)
  const stations: Station[] = []
  const add = (station: Omit<Station, 'id' | 'sEnd'>) => stations.push({ ...station, id: stations.length + 1, sEnd: Infinity })
  const close = () => {
    stations[stations.length - 1].sEnd = b.s
  }

  // 1. Xuất phát
  add({
    name: 'Xuất phát',
    hint: 'Bật xi nhan trái (Q) rồi xuất phát trong 20 giây, qua vạch xuất phát.',
    sStart: 0,
    sReveal: 0,
    task: { kind: 'start', line: 10 },
  })
  b.straight(16)
  close()

  // 2. Dừng xe nhường đường cho người đi bộ
  add({
    name: 'Dừng xe nhường đường cho người đi bộ',
    hint: 'Dừng xe sát vạch dừng trước vạch người đi bộ (không quá vạch), rồi đi tiếp.',
    sStart: b.s,
    sReveal: b.s + 4,
    task: { kind: 'stop', line: b.s + 14, decor: 'zebra' },
  })
  b.straight(26)
  close()

  // 3. Dừng và khởi hành xe ngang dốc
  b.hill(20, 6, 14, 1.8)
  add({
    name: 'Dừng và khởi hành xe ngang dốc',
    hint: 'Dừng sát vạch trên dốc, giữ phanh (Space). Khởi hành trong 30 giây, không để xe tụt dốc quá 50 cm.',
    sStart: b.s,
    sReveal: b.s,
    task: { kind: 'stop', line: b.s + 14, decor: 'hill' },
  })
  b.straight(50)
  close()

  // 4. Qua vệt bánh xe và đường vòng vuông góc
  const tracksFrom = b.s + 6
  add({
    name: 'Qua vệt bánh xe và đường vòng vuông góc',
    hint: 'Đi thẳng, giữ bánh xe trên hai vệt. Sau đó rẽ trái rồi rẽ phải qua hai góc vuông, không chạm vạch.',
    sStart: b.s,
    sReveal: tracksFrom - 4,
    task: { kind: 'tracks', from: tracksFrom, to: tracksFrom + 12 },
  })
  b.straight(22)
    .straight(8, { halfWid: 3 })
    .corner(-90)
    .straight(14)
    .corner(90)
    .straight(12)
    .straight(10, { halfWid: 3 })
    .arc(12, -90)
  close()

  // 5. Qua ngã tư có đèn tín hiệu
  add({
    name: 'Qua ngã tư có đèn tín hiệu',
    hint: 'Đèn đỏ: dừng trước vạch. Đèn xanh: đi thẳng qua ngã tư. Không rẽ sang đường ngang.',
    sStart: b.s,
    sReveal: b.s + 16,
    task: { kind: 'light', line: b.s + 28 },
  })
  b.straight(30)
  // The cross road leaves the course on both sides: a wrong turn here is the classic way to get lost.
  b.side(3, -18, 30, 6, b.pose.heading + Math.PI / 2, 'branch')
  b.side(3, 18, 30, 6, b.pose.heading + Math.PI / 2, 'branch')
  b.straight(6, { edges: 'none' }).straight(25).arc(12, -90)
  close()

  // 6. Qua đường vòng quanh co (chữ S)
  add({
    name: 'Qua đường vòng quanh co (chữ S)',
    hint: 'Đi chậm, đánh lái theo đường cong chữ S, không để bánh xe chạm vạch hai bên.',
    sStart: b.s,
    sReveal: b.s + 4,
    task: { kind: 'pass' },
  })
  b.straight(10).arc(10, 50).arc(10, -100).arc(10, 50)
  close()

  // 7. Ghép xe dọc vào nơi đỗ
  b.straight(6, { halfWid: 4 })
  const bay7 = b.side(14 + 1.75, 4 + 3.4, 6.8, 3.5, b.pose.heading + Math.PI / 2, 'bay')
  add({
    name: 'Ghép xe dọc vào nơi đỗ',
    hint: 'Tiến qua nơi đỗ bên phải, rồi lùi (S) vào nơi đỗ cho cả xe nằm trong vạch và dừng lại. Sau đó tiến ra đi tiếp.',
    sStart: b.s - 6,
    sReveal: b.s,
    task: { kind: 'park', bay: bay7, style: 'reverse' },
  })
  b.straight(14).straight(3.5, { edges: 'left' }).straight(18)
  close()

  // 8. Tạm dừng ở chỗ có đường sắt chạy qua
  add({
    name: 'Tạm dừng ở chỗ có đường sắt chạy qua',
    hint: 'Dừng sát vạch dừng trước đường sắt, rồi đi tiếp qua đường ray.',
    sStart: b.s,
    sReveal: b.s + 2,
    task: { kind: 'stop', line: b.s + 12, decor: 'rail' },
  })
  b.straight(26, { halfWid: 3 })
  close()

  // 9. Thay đổi số trên đường bằng
  const speedFrom = b.s + 4
  add({
    name: 'Thay đổi số trên đường bằng',
    hint: 'Trong 25 m đầu tăng tốc lên trên 20 km/h; trong 25 m sau giảm về dưới 20 km/h.',
    sStart: b.s,
    sReveal: speedFrom - 4,
    task: { kind: 'speed', from: speedFrom, mid: speedFrom + 25, to: speedFrom + 50 },
  })
  b.straight(60).arc(12, -90)
  close()

  // 10. Ghép xe ngang vào nơi đỗ
  b.straight(4, { halfWid: 3.5 })
  const bay10 = b.side(12 + 3.75, 3.5 + 1.5, 7.5, 3, b.pose.heading, 'bay')
  add({
    name: 'Ghép xe ngang vào nơi đỗ',
    hint: 'Tiến qua nơi đỗ bên phải, rồi lùi chéo vào cho cả xe nằm gọn trong vạch và dừng lại. Sau đó ra đi tiếp.',
    sStart: b.s - 4,
    sReveal: b.s,
    task: { kind: 'park', bay: bay10, style: 'parallel' },
  })
  b.straight(12).straight(7.5, { edges: 'left' }).straight(16)
  close()

  // 11. Kết thúc
  const finishFrom = b.s
  b.arc(12, -90)
  add({
    name: 'Kết thúc',
    hint: 'Bật xi nhan phải (E) trước khi qua vạch kết thúc.',
    sStart: finishFrom,
    sReveal: b.s,
    task: { kind: 'finish', line: b.s + 18 },
  })
  b.straight(28)
  close()
  const { samples, length } = b.finish()

  const xs = samples.map((p) => p.x)
  const ys = samples.map((p) => p.y)
  const margin = 40
  return {
    shapes: b.shapes,
    samples,
    length,
    stations,
    hills: b.hills,
    start: { x: start.x + 3, y: start.y, heading: start.heading },
    bounds: {
      minX: Math.min(...xs) - margin,
      minY: Math.min(...ys) - margin,
      maxX: Math.max(...xs) + margin,
      maxY: Math.max(...ys) + margin,
    },
  }
}

export const COURSE: Course = buildCourse()

export function shapeContains(shape: Shape, p: Vec): boolean {
  if (shape.kind === 'rect') {
    const dx = p.x - shape.x
    const dy = p.y - shape.y
    const c = Math.cos(shape.heading)
    const s = Math.sin(shape.heading)
    return Math.abs(dx * c + dy * s) <= shape.halfLen && Math.abs(-dx * s + dy * c) <= shape.halfWid
  }
  const r = Math.hypot(p.x - shape.cx, p.y - shape.cy)
  if (r < shape.rIn || r > shape.rOut) return false
  return mod(Math.atan2(p.y - shape.cy, p.x - shape.cx) - shape.start, TAU) <= shape.sweep
}

export function onCourse(p: Vec): boolean {
  return COURSE.shapes.some((shape) => shapeContains(shape, p))
}

/** On a road that leads off the course, and not on the course itself. */
export function offRoute(p: Vec): boolean {
  let branch = false
  for (const shape of COURSE.shapes) {
    if (!shapeContains(shape, p)) continue
    if (shape.role !== 'branch') return false
    branch = true
  }
  return branch
}

const smooth = (t: number) => t * t * (3 - 2 * t)

function hillHeight(hill: Hill, p: Vec): number {
  const f = forward(hill.from.heading)
  const dx = p.x - hill.from.x
  const dy = p.y - hill.from.y
  const u = dx * f.x + dy * f.y
  const v = Math.abs(-dx * f.y + dy * f.x)
  const { up, flat, down, rise } = hill
  if (u <= 0 || u >= up + flat + down) return 0
  // A plain ramp so the grade (and the roll-back) is steady on the slope; rounded only at the crest.
  const along = u < up ? rise * (u / up) : u < up + flat ? rise : rise * smooth(1 - (u - up - flat) / down)
  // The embankment slopes down to the grass beside the road.
  const shoulder = Math.min(1, Math.max(0, (hill.halfWid + 4 - v) / 3))
  return along * shoulder
}

export function heightAt(p: Vec): number {
  let h = 0
  for (const hill of COURSE.hills) h = Math.max(h, hillHeight(hill, p))
  return h
}

export interface Projection {
  index: number
  s: number
  /** Signed distance from the centre line, positive to the right. */
  lateral: number
  heading: number
  halfWid: number
}

/** The nearest point on the centre line, searched within ±30 m of `hint` so nearby roads don't capture it. */
export function project(p: Vec, hint: number): Projection {
  const { samples } = COURSE
  const lo = Math.max(0, hint - 60)
  const hi = Math.min(samples.length - 2, hint + 60)
  let best: Projection = { index: hint, s: samples[hint].s, lateral: 0, heading: samples[hint].heading, halfWid: samples[hint].halfWid }
  let bestDist = Infinity
  for (let i = lo; i <= hi; i++) {
    const a = samples[i]
    const b = samples[i + 1]
    const ex = b.x - a.x
    const ey = b.y - a.y
    const len2 = ex * ex + ey * ey || 1
    const t = Math.min(1, Math.max(0, ((p.x - a.x) * ex + (p.y - a.y) * ey) / len2))
    const fx = a.x + ex * t
    const fy = a.y + ey * t
    const dist = Math.hypot(p.x - fx, p.y - fy)
    if (dist < bestDist) {
      bestDist = dist
      const r = rightOf(a.heading)
      best = {
        index: i,
        s: a.s + (b.s - a.s) * t,
        lateral: (p.x - fx) * r.x + (p.y - fy) * r.y,
        heading: a.heading,
        halfWid: a.halfWid,
      }
    }
  }
  return best
}

/** The centre-line pose `s` metres along the course. */
export function poseAt(s: number): PathSample {
  const { samples } = COURSE
  const i = Math.min(samples.length - 2, Math.max(0, Math.floor(s / SAMPLE_STEP)))
  // Samples are not exactly evenly spaced across pieces; walk to the right interval.
  let k = i
  while (k > 0 && samples[k].s > s) k--
  while (k < samples.length - 2 && samples[k + 1].s <= s) k++
  const a = samples[k]
  const b = samples[k + 1]
  const t = b.s === a.s ? 0 : Math.min(1, Math.max(0, (s - a.s) / (b.s - a.s)))
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, heading: a.heading, s, halfWid: a.halfWid }
}

export type Light = 'green' | 'yellow' | 'red'
const GREEN = 12
const YELLOW = 3
const RED = 12

export function lightAt(t: number): Light {
  const phase = mod(t, GREEN + YELLOW + RED)
  return phase < GREEN ? 'green' : phase < GREEN + YELLOW ? 'yellow' : 'red'
}
