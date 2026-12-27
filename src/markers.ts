import { xy, type View } from './atlas'
import type { Point, Track } from './track'

export type Marker = { p: Point; x: number; y: number; segment: number; index: number }

// Select real projected points, never shift them to separate overlapping symbols.
// Leave space between original records for a second pass of interpolation markers.
export function markers(original: Track, output: Track, v: View) {
  const visible: Marker[] = []
  const grid = new Map<number, Marker[]>()
  const cell = 20,
    columns = Math.ceil(v.w / cell) + 2
  const ends = [original[0]?.[0], original.at(-1)?.at(-1)]
    .filter((p): p is Point => !!p)
    .map((p) => xy(p, v))
  function place(m: Marker, separation: number) {
    const { x, y } = m
    const key = Math.floor(y / cell) * columns + Math.floor(x / cell)
    for (let row = -1; row <= 1; row++) {
      for (let col = -1; col <= 1; col++) {
        const nearby = grid.get(key + row * columns + col)
        if (nearby?.some((q) => (x - q.x) ** 2 + (y - q.y) ** 2 < separation ** 2)) return false
      }
    }
    const bucket = grid.get(key)
    if (bucket) bucket.push(m)
    else grid.set(key, [m])
    visible.push(m)
    return true
  }
  const remaining: Marker[] = []
  function collect(track: Track, added: boolean) {
    track.forEach((group, segment) =>
      group.forEach((p, index) => {
        if (!!p.added !== added) return
        const [x, y] = xy(p, v)
        if (x < 0 || y < 0 || x > v.w || y > v.h) return
        if (ends.some(([a, b]) => (a - x) ** 2 + (b - y) ** 2 < 13 ** 2)) return
        const marker = { p, x, y, segment, index }
        if (!place(marker, !added && output.length ? cell : 9) && !added && output.length)
          remaining.push(marker)
      }),
    )
  }
  collect(original, false)
  collect(output, true)
  for (const marker of remaining) place(marker, 9)
  return visible
}
