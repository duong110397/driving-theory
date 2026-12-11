import { CAR_LENGTH, CAR_WIDTH } from '../sim/car'
import { COURSE, forward, poseAt, rightOf, type Shape } from './course'
import type { CourseSim } from './engine'

const PAD = 8

function traceShape(ctx: CanvasRenderingContext2D, shape: Shape) {
  ctx.beginPath()
  if (shape.kind === 'rect') {
    const f = forward(shape.heading)
    const r = rightOf(shape.heading)
    const corners = [
      [1, 1],
      [1, -1],
      [-1, -1],
      [-1, 1],
    ].map(([a, b]) => ({
      x: shape.x + f.x * shape.halfLen * a + r.x * shape.halfWid * b,
      y: shape.y + f.y * shape.halfLen * a + r.y * shape.halfWid * b,
    }))
    corners.forEach((c, i) => (i ? ctx.lineTo(c.x, c.y) : ctx.moveTo(c.x, c.y)))
  } else {
    ctx.arc(shape.cx, shape.cy, shape.rOut, shape.start, shape.start + shape.sweep)
    ctx.arc(shape.cx, shape.cy, shape.rIn, shape.start + shape.sweep, shape.start, true)
  }
  ctx.closePath()
}

/**
 * North-up overview of the course. Guided mode shows the route travelled and ahead plus numbered
 * exercises; memory mode only the roads and the car.
 */
export function drawMinimap(ctx: CanvasRenderingContext2D, size: { width: number; height: number; dpr: number }, sim: CourseSim, guided: boolean) {
  const { bounds } = COURSE
  // The bounds include a scenery margin; the map only needs a little.
  const minX = bounds.minX + 30
  const minY = bounds.minY + 30
  const w = bounds.maxX - 30 - minX
  const h = bounds.maxY - 30 - minY
  const scale = Math.min((size.width - PAD * 2) / w, (size.height - PAD * 2) / h)
  const ox = (size.width - w * scale) / 2
  const oy = (size.height - h * scale) / 2

  ctx.setTransform(size.dpr, 0, 0, size.dpr, 0, 0)
  ctx.clearRect(0, 0, size.width, size.height)
  ctx.fillStyle = 'rgba(16, 19, 24, 0.72)'
  ctx.fillRect(0, 0, size.width, size.height)
  ctx.setTransform(size.dpr * scale, 0, 0, size.dpr * scale, size.dpr * (ox - minX * scale), size.dpr * (oy - minY * scale))

  for (const shape of COURSE.shapes) {
    traceShape(ctx, shape)
    ctx.fillStyle = shape.role === 'bay' ? '#8b929c' : '#6b727c'
    ctx.fill()
  }

  if (guided) {
    const lineWidth = 1.6 / scale + 1.2
    const stroke = (s0: number, s1: number, color: string) => {
      ctx.beginPath()
      for (let s = s0; s <= s1; s += 1) {
        const p = poseAt(s)
        if (s === s0) ctx.moveTo(p.x, p.y)
        else ctx.lineTo(p.x, p.y)
      }
      ctx.strokeStyle = color
      ctx.lineWidth = lineWidth
      ctx.stroke()
    }
    stroke(0, sim.s, '#3ddc84')
    stroke(sim.s, COURSE.length, '#7fb2ee')

    ctx.font = `bold ${11 / scale}px system-ui, sans-serif`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    for (const station of COURSE.stations) {
      const p = poseAt(station.sReveal)
      const r = rightOf(p.heading)
      const x = p.x + r.x * (p.halfWid + 6)
      const y = p.y + r.y * (p.halfWid + 6)
      const done = station.id - 1 < sim.station
      const current = station.id - 1 === sim.station
      ctx.beginPath()
      ctx.arc(x, y, 7 / scale, 0, Math.PI * 2)
      ctx.fillStyle = done ? '#1e7b4f' : current ? '#ffc21a' : '#0b5cad'
      ctx.fill()
      ctx.fillStyle = current ? '#111111' : '#ffffff'
      ctx.fillText(String(station.id), x, y + 0.5 / scale)
    }
  }

  // The car, drawn a little larger than life so it stays visible.
  const { car } = sim
  const grow = Math.max(1, 5 / (CAR_LENGTH * scale))
  ctx.save()
  ctx.translate(car.x, car.y)
  ctx.rotate(car.heading)
  ctx.scale(grow, grow)
  ctx.beginPath()
  ctx.moveTo(CAR_LENGTH / 2, 0)
  ctx.lineTo(-CAR_LENGTH / 2, CAR_WIDTH / 2 + 0.3)
  ctx.lineTo(-CAR_LENGTH / 2, -CAR_WIDTH / 2 - 0.3)
  ctx.closePath()
  ctx.fillStyle = '#ff3b3b'
  ctx.fill()
  ctx.lineWidth = 0.4
  ctx.strokeStyle = '#ffffff'
  ctx.stroke()
  ctx.restore()
}
