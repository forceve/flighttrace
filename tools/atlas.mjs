// Optional regeneration. Pass a folder with the Natural Earth GeoJSON files.
import { readFileSync, writeFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { join } from 'node:path'
const dir = process.argv[2]
function read(id) {
  const prefix = dir.endsWith('geojson') ? 'ne_' : ''
  return JSON.parse(readFileSync(join(dir, prefix + id + (prefix ? '.geojson' : '.json')), 'utf8'))
    .features
}
function simplify(points, tolerance) {
  const keep = new Set([0, points.length - 1])
  const ranges = [[0, points.length - 1]]
  while (ranges.length) {
    const [i, j] = ranges.pop(),
      [x, y] = points[i],
      dx = points[j][0] - x,
      dy = points[j][1] - y
    let best = tolerance * tolerance,
      index = -1
    for (let k = i + 1; k < j; k++) {
      const u = points[k][0] - x,
        v = points[k][1] - y
      const t = Math.max(0, Math.min(1, (dx * u + dy * v) / (dx * dx + dy * dy || 1)))
      const d = (u - dx * t) ** 2 + (v - dy * t) ** 2
      if (d > best) {
        best = d
        index = k
      }
    }
    if (index !== -1) {
      keep.add(index)
      ranges.push([i, index], [index, j])
    }
  }
  return points.filter((_, i) => keep.has(i))
}
function paths(id) {
  const out = []
  function add(a) {
    if (!a?.length) return
    if (typeof a[0][0] !== 'number') {
      a.forEach(add)
      return
    }
    const line = simplify(a, 0.012)
    if (line.length < (id.includes('rivers') ? 2 : 4)) return
    const data = []
    let x = 0,
      y = 0
    for (const p of line) {
      const u = Math.round(p[0] * 1000),
        v = Math.round(p[1] * 1000)
      data.push(u - x, v - y)
      x = u
      y = v
    }
    out.push(data)
  }
  for (const f of read(id)) add(f.geometry.coordinates)
  return out
}
const cities = read('50m_populated_places')
  .sort((a, b) => b.properties.POP_MAX - a.properties.POP_MAX)
  .map(({ properties: p, geometry: g }) => [
    ...g.coordinates,
    (p.NAME_ZH || p.NAME).replace(/(广域|廣域|市)$/, ''),
    p.POP_MAX,
  ])
const airports = read('10m_airports')
  .filter((f) => /^[A-Z]{3}$/.test(f.properties.iata_code))
  .map(({ properties: p, geometry: g }) => [...g.coordinates, p.iata_code, p.name_zh || p.name])
const data = {
  land: paths('10m_land'),
  lakes: paths('50m_lakes'),
  rivers: paths('50m_rivers_lake_centerlines'),
  cities,
  airports,
}
writeFileSync('public/atlas.bin', gzipSync(JSON.stringify(data), { level: 9 }))
