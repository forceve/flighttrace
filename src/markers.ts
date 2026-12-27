import { wrap, yAt, type View } from './atlas'
import type { Track } from './track'

// A diameter is fixed in map space. Match the local north/south scale of
// yAt(lat), whose derivative in degrees is -sec(0.8 * lat).
export function unitsPerMeter(y: number) {
  return Math.cosh((0.8 * Math.PI * y) / 180) / 111195
}

export function dotDiameter(y: number, meters: number, scale: number) {
  return meters * unitsPerMeter(y) * scale
}

// Match the cache to the full discs, including those centred off screen.
export function fitsLayer(layer: Layer, v: View, meters: number) {
  const { bounds } = layer
  for (let b = 0; b < bounds.length; b += 4) {
    const left = wrap(bounds[b], v.x),
      right = wrap(bounds[b + 2], v.x)
    const top = bounds[b + 1],
      bottom = bounds[b + 3]
    const margin = dotDiameter(Math.max(Math.abs(top), Math.abs(bottom)), meters, v.s) / 2 + 2
    if (
      left > right ||
      Math.max(Math.abs(left - v.x), Math.abs(right - v.x)) * v.s + margin > v.w / 2 ||
      Math.max(Math.abs(top - v.y), Math.abs(bottom - v.y)) * v.s + margin > v.h / 2
    )
      return false
  }
  return true
}

// Coordinates stay in double precision for picking, including at metre-level zoom.
// A layer holds the complete path. Its index lists exactly the symbols to draw:
// all original observations, or only the new points in the converted track.
export type Layer = ReturnType<typeof project>
export type Marker = {
  x: number
  y: number
  index: number
  added: boolean
  us: number
  ele: number | null
}
const blockSize = 128
export function project(track: Track, added: boolean) {
  const count = track.reduce((n, g) => n + g.length, 0)
  const x = new Float64Array(count),
    y = new Float64Array(count)
  const time = new Float64Array(count),
    height = new Float64Array(count)
  const gap = new Float32Array(count)
  const starts = new Uint32Array(track.length + 1)
  const indices = new Uint32Array(count)
  let i = 0,
    n = 0
  track.forEach((group, segment) => {
    starts[segment] = i
    for (const p of group) {
      x[i] = p.lon
      y[i] = yAt(p.lat)
      time[i] = p.us
      height[i] = p.ele ?? NaN
      if (Boolean(p.added) === added) indices[n++] = i
      if (i > starts[segment]) {
        const d = Math.hypot(wrap(x[i], x[i - 1]) - x[i - 1], y[i] - y[i - 1])
        gap[i] = d
        gap[i - 1] = Math.min(gap[i - 1], d)
      } else gap[i] = Infinity
      i++
    }
  })
  starts[track.length] = count
  // Flight points tend to be close in recording order. Bounds let pointer events
  // reject whole runs without constructing per-frame objects or dropping any points.
  const bounds = new Float64Array(Math.ceil(n / blockSize) * 4)
  for (let k = 0; k < n; k++) {
    const j = indices[k],
      b = Math.floor(k / blockSize) * 4
    if (k % blockSize === 0) {
      bounds[b] = bounds[b + 2] = x[j]
      bounds[b + 1] = bounds[b + 3] = y[j]
    } else {
      bounds[b] = Math.min(bounds[b], x[j])
      bounds[b + 1] = Math.min(bounds[b + 1], y[j])
      bounds[b + 2] = Math.max(bounds[b + 2], x[j])
      bounds[b + 3] = Math.max(bounds[b + 3], y[j])
    }
  }
  return { x, y, time, height, gap, starts, indices: indices.subarray(0, n), bounds, added }
}

export function nearest(
  layers: Layer[],
  v: View,
  px: number,
  py: number,
  radius = Infinity,
): Marker | undefined {
  const tx = v.x + (px - v.w / 2) / v.s,
    ty = v.y + (py - v.h / 2) / v.s
  let limit = (radius / v.s) ** 2,
    found: Layer | undefined,
    index = -1
  for (const layer of layers) {
    const { x, y, bounds, indices } = layer
    for (let b = 0, k = 0; b < bounds.length; b += 4, k += blockSize) {
      const center = (bounds[b] + bounds[b + 2]) / 2
      const dx = Math.max(0, Math.abs(wrap(tx, center) - center) - (bounds[b + 2] - bounds[b]) / 2)
      const dy = Math.max(0, bounds[b + 1] - ty, ty - bounds[b + 3])
      if (dx * dx + dy * dy > limit) continue
      const stop = Math.min(indices.length, k + blockSize)
      for (let j = k; j < stop; j++) {
        const i = indices[j],
          d = (wrap(x[i], v.x) - tx) ** 2 + (y[i] - ty) ** 2
        if (d < limit) {
          limit = d
          found = layer
          index = i
        }
      }
    }
  }
  if (!found) return
  return {
    index,
    added: found.added,
    us: found.time[index],
    ele: Number.isNaN(found.height[index]) ? null : found.height[index],
    x: (wrap(found.x[index], v.x) - v.x) * v.s + v.w / 2,
    y: (found.y[index] - v.y) * v.s + v.h / 2,
  }
}
