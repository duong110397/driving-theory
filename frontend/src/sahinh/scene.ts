import * as THREE from 'three'
import { CAR_LENGTH, CAR_WIDTH } from '../sim/car'
import {
  COURSE,
  forward,
  heightAt,
  lightAt,
  poseAt,
  rightOf,
  shapeContains,
  type Pose,
  type RectShape,
  type Shape,
  type Station,
} from './course'
import type { CourseSim } from './engine'

/** `driver`: from the driver's seat; `chase`: from behind the car; `top`: overhead, north up. */
export type CameraMode = 'driver' | 'chase' | 'top'

export interface CourseView {
  render(sim: CourseSim, opts: { camera: CameraMode; guided: boolean; dt: number }): void
  resize(width: number, height: number, dpr: number): void
  dispose(): void
}

const COLORS = {
  sky: 0xbfd9ef,
  grass: 0x6f9e4f,
  asphalt: 0x50555d,
  bay: 0x5b6169,
  paint: 0xf4f4f0,
  yellow: 0xffc21a,
  track: 0xc9c3b6,
  rail: 0x8a8f96,
  sleeper: 0x6b4f35,
  car: 0xc8102e,
  glass: 0x1d2a36,
  tyre: 0x1a1a1a,
}

/** The plane's (x, y) map to three.js (x, z); up is +y. */
const at = (x: number, y: number, h: number) => new THREE.Vector3(x, h, y)

/** Poses along a straight line, `step` metres apart, ends included. */
function line(from: Pose, len: number, step = 1): Pose[] {
  const f = forward(from.heading)
  const n = Math.max(1, Math.ceil(len / step))
  return Array.from({ length: n + 1 }, (_, i) => {
    const t = (len * i) / n
    return { x: from.x + f.x * t, y: from.y + f.y * t, heading: from.heading }
  })
}

function rectPoses(r: RectShape, step = 1): Pose[] {
  const f = forward(r.heading)
  return line({ x: r.x - f.x * r.halfLen, y: r.y - f.y * r.halfLen, heading: r.heading }, r.halfLen * 2, step)
}

/** Centre-line poses from `s0` to `s1`. */
function pathPoses(s0: number, s1: number, step = 0.5): Pose[] {
  const n = Math.max(1, Math.ceil((s1 - s0) / step))
  return Array.from({ length: n + 1 }, (_, i) => poseAt(s0 + ((s1 - s0) * i) / n))
}

/**
 * A ribbon following `poses`, spanning lateral offsets `v0`..`v1` (positive: right of the heading),
 * draped over the ground height plus `lift`.
 */
function band(poses: readonly Pose[], v0: number, v1: number, lift: number): THREE.BufferGeometry {
  const positions: number[] = []
  const index: number[] = []
  poses.forEach((p, i) => {
    const r = rightOf(p.heading)
    for (const v of [v0, v1]) {
      const x = p.x + r.x * v
      const y = p.y + r.y * v
      positions.push(x, heightAt({ x, y }) + lift, y)
    }
    if (i > 0) {
      const a = (i - 1) * 2
      index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2)
    }
  })
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setIndex(index)
  geometry.computeVertexNormals()
  return geometry
}

function shapeBands(shape: Shape): { poses: Pose[]; halfWid: number } {
  if (shape.kind === 'rect') return { poses: rectPoses(shape), halfWid: shape.halfWid }
  const radius = (shape.rIn + shape.rOut) / 2
  const n = Math.max(2, Math.ceil((shape.sweep * radius) / 1))
  const poses = Array.from({ length: n + 1 }, (_, i) => {
    const a = shape.start + (shape.sweep * i) / n
    return { x: shape.cx + Math.cos(a) * radius, y: shape.cy + Math.sin(a) * radius, heading: a + Math.PI / 2 }
  })
  return { poses, halfWid: (shape.rOut - shape.rIn) / 2 }
}

function labelTexture(lines: string[], bg: string, fg: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = 512
  canvas.height = 256
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = bg
  ctx.fillRect(0, 0, 512, 256)
  ctx.strokeStyle = fg
  ctx.lineWidth = 10
  ctx.strokeRect(10, 10, 492, 236)
  ctx.fillStyle = fg
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  const [title, ...rest] = lines
  ctx.font = 'bold 84px system-ui, sans-serif'
  ctx.fillText(title, 256, rest.length ? 78 : 128)
  ctx.font = '600 34px system-ui, sans-serif'
  rest.forEach((text, i) => ctx.fillText(text, 256, 150 + i * 42, 470))
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.anisotropy = 4
  return texture
}

/** Splits a station name over two lines of a sign. */
function wrap(text: string, max = 22): string[] {
  const words = text.split(' ')
  const out = ['']
  for (const w of words) {
    const last = out[out.length - 1]
    if (last && (last + ' ' + w).length > max && out.length < 2) out.push(w)
    else out[out.length - 1] = last ? `${last} ${w}` : w
  }
  return out
}

/** Pseudo-random but stable, so the trees stay put between visits. */
function seeded(seed: number) {
  let s = seed
  return () => {
    s = (s * 16807) % 2147483647
    return (s - 1) / 2147483646
  }
}

function nearRoad(x: number, y: number, margin: number): boolean {
  return COURSE.shapes.some((shape) => {
    if (shape.kind === 'rect') {
      const dx = x - shape.x
      const dy = y - shape.y
      const c = Math.cos(shape.heading)
      const s = Math.sin(shape.heading)
      return Math.abs(dx * c + dy * s) <= shape.halfLen + margin && Math.abs(-dx * s + dy * c) <= shape.halfWid + margin
    }
    const r = Math.hypot(x - shape.cx, y - shape.cy)
    return r >= shape.rIn - margin && r <= shape.rOut + margin
  })
}

interface CarModel {
  group: THREE.Group
  frontWheels: THREE.Object3D[]
  wheels: THREE.Mesh[]
  brakeLights: THREE.MeshLambertMaterial
  blinkers: { left: THREE.MeshLambertMaterial; right: THREE.MeshLambertMaterial }
}

const WHEEL_R = 0.33

function buildCar(): CarModel {
  const group = new THREE.Group()
  group.rotation.order = 'YZX'
  const body = new THREE.Mesh(new THREE.BoxGeometry(CAR_LENGTH, 0.7, CAR_WIDTH), new THREE.MeshLambertMaterial({ color: COLORS.car }))
  body.position.y = 0.65
  const cabin = new THREE.Mesh(
    new THREE.BoxGeometry(2.3, 0.55, CAR_WIDTH - 0.16),
    new THREE.MeshLambertMaterial({ color: COLORS.glass }),
  )
  cabin.position.set(-0.3, 1.275, 0)
  const brakeLights = new THREE.MeshLambertMaterial({ color: 0x5a0d0d, emissive: 0x000000 })
  const tail = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.14, CAR_WIDTH - 0.3), brakeLights)
  tail.position.set(-CAR_LENGTH / 2 - 0.01, 0.8, 0)
  const head = new THREE.Mesh(
    new THREE.BoxGeometry(0.06, 0.14, CAR_WIDTH - 0.3),
    new THREE.MeshLambertMaterial({ color: 0xfff6d8, emissive: 0x403a26 }),
  )
  head.position.set(CAR_LENGTH / 2 + 0.01, 0.8, 0)

  const blinkers = {
    left: new THREE.MeshLambertMaterial({ color: 0x7a4c00 }),
    right: new THREE.MeshLambertMaterial({ color: 0x7a4c00 }),
  }
  const blinkerGeometry = new THREE.BoxGeometry(0.1, 0.1, 0.22)
  for (const [side, z] of [
    ['left', -1],
    ['right', 1],
  ] as const) {
    for (const x of [1, -1]) {
      const b = new THREE.Mesh(blinkerGeometry, blinkers[side])
      b.position.set((x * CAR_LENGTH) / 2, 0.82, (z * (CAR_WIDTH - 0.2)) / 2)
      group.add(b)
    }
  }

  const tyre = new THREE.MeshLambertMaterial({ color: COLORS.tyre })
  const wheelGeometry = new THREE.CylinderGeometry(WHEEL_R, WHEEL_R, 0.24, 18)
  wheelGeometry.rotateX(Math.PI / 2) // axle along local z
  const wheels: THREE.Mesh[] = []
  const frontWheels: THREE.Object3D[] = []
  for (const x of [1.35, -1.35]) {
    for (const z of [-0.78, 0.78]) {
      const wheel = new THREE.Mesh(wheelGeometry, tyre)
      const pivot = new THREE.Group()
      pivot.position.set(x, WHEEL_R, z)
      pivot.add(wheel)
      group.add(pivot)
      wheels.push(wheel)
      if (x > 0) frontWheels.push(pivot)
    }
  }
  const shadow = new THREE.Mesh(
    new THREE.PlaneGeometry(CAR_LENGTH + 0.6, CAR_WIDTH + 0.5),
    new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.28, depthWrite: false }),
  )
  shadow.rotation.x = -Math.PI / 2
  shadow.position.y = 0.05
  group.add(body, cabin, tail, head, shadow)
  return { group, frontWheels, wheels, brakeLights, blinkers }
}

function buildTree(rand: () => number): THREE.Group {
  const tree = new THREE.Group()
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.2, 1.6, 6), new THREE.MeshLambertMaterial({ color: 0x6b4a2f }))
  trunk.position.y = 0.8
  const size = 1.4 + rand() * 1.2
  const crown = new THREE.Mesh(new THREE.ConeGeometry(size, size * 2.2, 8), new THREE.MeshLambertMaterial({ color: 0x3d7a3a }))
  crown.position.y = 1.4 + size * 1.1
  tree.add(trunk, crown)
  return tree
}

export function createCourseView(canvas: HTMLCanvasElement): CourseView {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true })
  const scene = new THREE.Scene()
  scene.background = new THREE.Color(COLORS.sky)
  scene.fog = new THREE.Fog(COLORS.sky, 90, 340)
  const camera = new THREE.PerspectiveCamera(65, 1, 0.05, 800)

  scene.add(new THREE.HemisphereLight(0xffffff, 0x5a7a46, 1.6))
  const sun = new THREE.DirectionalLight(0xffffff, 1.6)
  sun.position.set(-60, 120, 40)
  scene.add(sun)

  const { bounds } = COURSE
  const cx = (bounds.minX + bounds.maxX) / 2
  const cy = (bounds.minY + bounds.maxY) / 2
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(900, 900), new THREE.MeshLambertMaterial({ color: COLORS.grass }))
  ground.rotation.x = -Math.PI / 2
  ground.position.set(cx, 0, cy)
  scene.add(ground)

  const mat = (color: number) => new THREE.MeshLambertMaterial({ color, side: THREE.DoubleSide })
  const asphalt = mat(COLORS.asphalt)
  const bayMat = mat(COLORS.bay)
  const paint = mat(COLORS.paint)
  const yellowPaint = mat(COLORS.yellow)
  const blackPaint = mat(0x111111)
  const railMat = mat(COLORS.rail)
  const sleeperMat = mat(COLORS.sleeper)
  const trackMat = mat(COLORS.track)

  // The hill's embankment, so the ramp doesn't float above the grass.
  for (const hill of COURSE.hills) {
    const len = hill.up + hill.flat + hill.down
    scene.add(new THREE.Mesh(band(line(hill.from, len, 0.5), -(hill.halfWid + 4), hill.halfWid + 4, 0.005), mat(COLORS.grass)))
  }

  // Road surfaces, then painted kerb lines along their sides.
  for (const shape of COURSE.shapes) {
    const { poses, halfWid } = shapeBands(shape)
    const lift = shape.role === 'bay' ? 0.025 : 0.02
    scene.add(new THREE.Mesh(band(poses, -halfWid, halfWid, lift), shape.role === 'bay' ? bayMat : asphalt))
    if (shape.role === 'bay') continue
    const edges = shape.kind === 'rect' ? shape.edges : 'both'
    if (edges === 'both' || edges === 'left') scene.add(new THREE.Mesh(band(poses, -halfWid, -halfWid + 0.15, 0.03), paint))
    if (edges === 'both' || edges === 'right') scene.add(new THREE.Mesh(band(poses, halfWid - 0.15, halfWid, 0.03), paint))
  }

  // Parking bays: outline on the three sides away from the road.
  for (const shape of COURSE.shapes) {
    if (shape.kind !== 'rect' || shape.role !== 'bay') continue
    const f = forward(shape.heading)
    const r = rightOf(shape.heading)
    const sides = [
      { x: shape.x + f.x * shape.halfLen, y: shape.y + f.y * shape.halfLen, heading: shape.heading + Math.PI / 2, half: shape.halfWid },
      { x: shape.x - f.x * shape.halfLen, y: shape.y - f.y * shape.halfLen, heading: shape.heading + Math.PI / 2, half: shape.halfWid },
      { x: shape.x + r.x * shape.halfWid, y: shape.y + r.y * shape.halfWid, heading: shape.heading, half: shape.halfLen },
      { x: shape.x - r.x * shape.halfWid, y: shape.y - r.y * shape.halfWid, heading: shape.heading, half: shape.halfLen },
    ]
    // The open side is the one whose midpoint, nudged outward, lies on the course.
    const mouth = sides.findIndex((side) => {
      const len = Math.hypot(side.x - shape.x, side.y - shape.y)
      const out = { x: side.x + ((side.x - shape.x) / len) * 0.2, y: side.y + ((side.y - shape.y) / len) * 0.2 }
      return COURSE.shapes.some((other) => other.role === 'route' && shapeContains(other, out))
    })
    sides.forEach((side, i) => {
      if (i === mouth) return
      const sf = forward(side.heading)
      const from = { x: side.x - sf.x * side.half, y: side.y - sf.y * side.half, heading: side.heading }
      scene.add(new THREE.Mesh(band(line(from, side.half * 2, 0.5), -0.08, 0.08, 0.035), yellowPaint))
    })
  }

  const lineAcross = (s: number, depth: number, material: THREE.Material, lift = 0.035) => {
    const hw = poseAt(s).halfWid
    scene.add(new THREE.Mesh(band(pathPoses(s - depth, s, 0.1), -hw + 0.15, hw - 0.15, lift), material))
  }

  // Exercise markings and props.
  let lightLamps: Record<'red' | 'yellow' | 'green', THREE.MeshLambertMaterial> | null = null
  for (const station of COURSE.stations) {
    const { task } = station
    if (task.kind === 'start' || task.kind === 'finish') {
      // Chequered line.
      const hw = poseAt(task.line).halfWid
      const n = 12
      for (let i = 0; i < n; i++) {
        const v0 = -hw + ((2 * hw) / n) * i
        for (const [k, s0] of [0, 0.5].entries()) {
          const black = (i + k) % 2 === 0
          scene.add(new THREE.Mesh(band(pathPoses(task.line - 1 + s0, task.line - 0.5 + s0, 0.25), v0, v0 + (2 * hw) / n, 0.035), black ? blackPaint : paint))
        }
      }
    }
    if (task.kind === 'stop' || task.kind === 'light') lineAcross(task.line, 0.4, paint)
    if (task.kind === 'stop' && task.decor === 'zebra') {
      const hw = poseAt(task.line).halfWid
      for (let v = -hw + 0.4; v < hw - 0.4; v += 1.1) {
        scene.add(new THREE.Mesh(band(pathPoses(task.line + 1.2, task.line + 4.2, 0.5), v, v + 0.55, 0.035), paint))
      }
    }
    if (task.kind === 'stop' && task.decor === 'rail') {
      const hw = poseAt(task.line).halfWid
      for (const s of [task.line + 3, task.line + 4.5]) {
        scene.add(new THREE.Mesh(band(pathPoses(s, s + 0.12, 0.06), -hw - 14, hw + 14, 0.09), railMat))
      }
      for (let v = -hw - 14; v < hw + 14; v += 0.9) {
        scene.add(new THREE.Mesh(band(pathPoses(task.line + 2.6, task.line + 4.9, 0.5), v, v + 0.25, 0.04), sleeperMat))
      }
      // Level-crossing sign (St. Andrew's cross).
      const p = poseAt(task.line - 1)
      const r = rightOf(p.heading)
      const post = new THREE.Group()
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 2.6, 6), mat(0xdddddd))
      pole.position.y = 1.3
      post.add(pole)
      for (const tilt of [0.6, -0.6]) {
        const bar = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.16, 0.04), mat(0xc8102e))
        bar.position.y = 2.4
        bar.rotation.z = tilt
        post.add(bar)
      }
      post.position.copy(at(p.x + r.x * (p.halfWid + 1), p.y + r.y * (p.halfWid + 1), 0))
      post.rotation.y = -p.heading + Math.PI / 2
      scene.add(post)
    }
    if (task.kind === 'tracks') {
      for (const v of [-0.8, 0.8]) {
        scene.add(new THREE.Mesh(band(pathPoses(task.from, task.to, 0.5), v - 0.28, v + 0.28, 0.06), trackMat))
      }
    }
    if (task.kind === 'light') {
      const p = poseAt(task.line)
      const r = rightOf(p.heading)
      const f = forward(p.heading)
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 3.6, 8), mat(0x444a52))
      const base = { x: p.x + r.x * (p.halfWid + 0.8), y: p.y + r.y * (p.halfWid + 0.8) }
      pole.position.copy(at(base.x, base.y, 1.8))
      const housing = new THREE.Mesh(new THREE.BoxGeometry(0.42, 1.15, 0.42), mat(0x1b1f24))
      housing.position.copy(at(base.x, base.y, 3.6))
      housing.rotation.y = -p.heading
      scene.add(pole, housing)
      lightLamps = {
        red: new THREE.MeshLambertMaterial({ color: 0x3a0b0b }),
        yellow: new THREE.MeshLambertMaterial({ color: 0x3a2d05 }),
        green: new THREE.MeshLambertMaterial({ color: 0x0b2e18 }),
      }
      ;(['red', 'yellow', 'green'] as const).forEach((color, i) => {
        const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.13, 12, 8), lightLamps![color])
        // On the face toward the approaching car.
        lamp.position.copy(at(base.x - f.x * 0.22, base.y - f.y * 0.22, 3.95 - i * 0.35))
        scene.add(lamp)
      })
    }
  }

  // Numbered signs at each exercise, hidden in memory mode.
  const signs = new THREE.Group()
  const signSpot = (station: Station) => {
    const p = poseAt(Math.min(station.sReveal, COURSE.length))
    const r = rightOf(p.heading)
    return { p, x: p.x + r.x * (p.halfWid + 1.6), y: p.y + r.y * (p.halfWid + 1.6) }
  }
  for (const station of COURSE.stations) {
    const { p, x, y } = signSpot(station)
    const h = heightAt({ x, y })
    const board = new THREE.Mesh(
      new THREE.PlaneGeometry(2.6, 1.3),
      new THREE.MeshBasicMaterial({ map: labelTexture([`Bài ${station.id}`, ...wrap(station.name)], '#0b5cad', '#ffffff'), side: THREE.DoubleSide }),
    )
    board.position.copy(at(x, y, h + 2.4))
    board.rotation.y = Math.atan2(-Math.cos(p.heading), -Math.sin(p.heading))
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 2.4, 6), mat(0xcccccc))
    pole.position.copy(at(x, y, h + 1.2))
    signs.add(board, pole)
  }
  scene.add(signs)

  // Guidance: chevrons along the route and a beacon over the next exercise.
  const guide = new THREE.Group()
  const chevron = new THREE.Shape()
  chevron.moveTo(0.6, 0)
  chevron.lineTo(-0.3, 0.7)
  chevron.lineTo(-0.05, 0)
  chevron.lineTo(-0.3, -0.7)
  chevron.closePath()
  const chevronGeometry = new THREE.ShapeGeometry(chevron)
  chevronGeometry.rotateX(Math.PI / 2) // into the ground plane; local x stays forward, local y becomes +z (right)
  const chevronMat = new THREE.MeshBasicMaterial({ color: COLORS.yellow, transparent: true, opacity: 0.75, depthWrite: false, side: THREE.DoubleSide })
  for (let s = 6; s < COURSE.length - 4; s += 7) {
    const p = poseAt(s)
    const m = new THREE.Mesh(chevronGeometry, chevronMat)
    m.position.copy(at(p.x, p.y, heightAt(p) + 0.06))
    m.rotation.y = -p.heading
    guide.add(m)
  }
  const beacon = new THREE.Mesh(
    new THREE.CylinderGeometry(0.5, 0.5, 14, 16, 1, true),
    new THREE.MeshBasicMaterial({ color: 0x3ddc84, transparent: true, opacity: 0.28, depthWrite: false, side: THREE.DoubleSide }),
  )
  guide.add(beacon)
  scene.add(guide)

  // Scenery: trees off the road, and the control booth by the start.
  const rand = seeded(7)
  for (let placed = 0, tries = 0; placed < 90 && tries < 2000; tries++) {
    const x = bounds.minX - 30 + rand() * (bounds.maxX - bounds.minX + 60)
    const y = bounds.minY - 30 + rand() * (bounds.maxY - bounds.minY + 60)
    if (nearRoad(x, y, 6)) continue
    const tree = buildTree(rand)
    tree.position.copy(at(x, y, 0))
    scene.add(tree)
    placed++
  }
  const booth = new THREE.Mesh(new THREE.BoxGeometry(8, 3.5, 5), mat(0xe8e2d4))
  booth.position.copy(at(6, -14, 1.75))
  const roof = new THREE.Mesh(new THREE.BoxGeometry(9, 0.3, 6), mat(0x0b5cad))
  roof.position.copy(at(6, -14, 3.65))
  scene.add(booth, roof)

  const car = buildCar()
  scene.add(car.group)

  let rolled = 0
  let lastMode: CameraMode | null = null
  const v = new THREE.Vector3()
  const look = new THREE.Vector3()

  function render(sim: CourseSim, opts: { camera: CameraMode; guided: boolean; dt: number }) {
    const { car: state } = sim
    car.group.position.set(state.x, sim.height, state.y)
    car.group.rotation.set(0, -state.heading, sim.pitch)
    for (const w of car.frontWheels) w.rotation.y = -state.steer
    rolled -= (state.speed * opts.dt) / WHEEL_R
    for (const w of car.wheels) w.rotation.z = rolled
    car.brakeLights.emissive.setHex(sim.braking ? 0xff2020 : 0x000000)
    const blinkOn = Math.floor(sim.t * 2.5) % 2 === 0
    car.blinkers.left.emissive.setHex(sim.signal === 'left' && blinkOn ? 0xffa000 : 0x000000)
    car.blinkers.right.emissive.setHex(sim.signal === 'right' && blinkOn ? 0xffa000 : 0x000000)
    car.group.updateMatrixWorld()

    if (lightLamps) {
      const light = lightAt(sim.t)
      lightLamps.red.emissive.setHex(light === 'red' ? 0xff2a2a : 0)
      lightLamps.yellow.emissive.setHex(light === 'yellow' ? 0xffc21a : 0)
      lightLamps.green.emissive.setHex(light === 'green' ? 0x3ddc84 : 0)
    }

    signs.visible = opts.guided
    guide.visible = opts.guided
    const next = COURSE.stations[sim.station]
    beacon.visible = Boolean(next)
    if (next) {
      const { x, y } = signSpot(next)
      beacon.position.copy(at(x, y, heightAt({ x, y }) + 7))
    }

    // Camera.
    const jump = lastMode !== opts.camera
    lastMode = opts.camera
    if (opts.camera === 'driver') {
      camera.fov = 72
      // Eye on the driver's side (left), high enough that the bonnet only fills the bottom of the view.
      car.group.localToWorld(camera.position.set(-0.1, 1.45, -0.4))
      car.group.localToWorld(look.set(20, 1.05, -0.4))
      camera.lookAt(look)
    } else if (opts.camera === 'chase') {
      camera.fov = 60
      car.group.localToWorld(v.set(-8, 3.4, 0))
      if (jump) camera.position.copy(v)
      else camera.position.lerp(v, 1 - Math.exp(-opts.dt * 6))
      car.group.localToWorld(look.set(4, 1, 0))
      camera.lookAt(look)
    } else {
      camera.fov = 50
      camera.position.set(state.x, sim.height + 60, state.y + 22)
      camera.lookAt(state.x, sim.height, state.y)
    }
    camera.updateProjectionMatrix()
    renderer.render(scene, camera)
  }

  function resize(width: number, height: number, dpr: number) {
    renderer.setPixelRatio(Math.min(dpr, 2))
    renderer.setSize(width, height, false)
    camera.aspect = width / Math.max(1, height)
    camera.updateProjectionMatrix()
  }

  function dispose() {
    scene.traverse((object) => {
      if (!(object instanceof THREE.Mesh)) return
      object.geometry.dispose()
      const materials = Array.isArray(object.material) ? object.material : [object.material]
      for (const m of materials) {
        if ('map' in m && m.map instanceof THREE.Texture) m.map.dispose()
        m.dispose()
      }
    })
    renderer.dispose()
  }

  return { render, resize, dispose }
}
