import test from 'node:test'
import assert from 'node:assert/strict'
import { zipSync, strToU8 } from 'fflate'
import { readKml, writeGpx, unpack } from '../src/formats'
import {
  analyze,
  between,
  convert,
  distance,
  initial,
  iso,
  localDate,
  parseTime,
  LIMIT,
  US,
  type Point,
  type Options,
} from '../src/track'
import { sample } from '../src/sample'
import { clean } from '../src/prefs'
import { readings } from '../src/display'
import { project, nearest, dotDiameter, fitsLayer } from '../src/markers'
import { xy, yAt } from '../src/atlas'
const start = parseTime('2025-01-10T08:00:00+08:00')
function p(lon: number, t: number, lat = 0, ele: number | null = 0): Point {
  return { lon, lat, us: start + US * t, ele }
}
const path = [p(0, 0, 0, 100), p(0.1, 100, 0, 200)]
const process = (seg: Point[], o: Partial<Options> = {}) => convert([seg], { ...initial, ...o })[0]
const folder = (str: string) => '<Folder><name>Route</name>' + str + '</Folder>'
const kml = (str: string) =>
  '<kml xmlns="http://www.opengis.net/kml/2.2"><Document>' + str + '</Document></kml>'
const pm = (time: string, coord: string) =>
  '<Placemark><TimeStamp><when>' +
  time +
  '</when></TimeStamp><Point><coordinates>' +
  coord +
  '</coordinates></Point></Placemark>'
const a = pm('2025-01-10T08:00:00+08:00', '116,39,123.4')
const b = pm('2025-01-10T00:02:00.123456Z', '117,40')
test('UTC offsets and GPX structure', () => {
  const xml = writeGpx(readKml(kml(folder(a + b))).track, 'A & B <x>')
  assert.match(xml, /creator="FR24_to_GPX"/)
  assert.match(xml, /<ele>123.4<\/ele><time>2025-01-10T00:00:00Z/)
  assert.ok(xml.includes('A &amp; B &lt;x&gt;'))
  assert.ok(xml.includes('00:02:00.123456Z'))
  assert.equal(xml.match(/<ele>/g)?.length, 1)
})
test('FR24 pairing skips incomplete records, never shifts timestamps', () => {
  const r = readKml(
    kml(folder(a + '<Placemark><Point><coordinates>1,2</coordinates></Point></Placemark>' + b)),
  )
  assert.equal(r.skipped, 1)
  assert.equal(r.track[0][1].lon, 117)
  assert.equal(r.track[0][1].us, start + 120123456)
})
test('handles KML prefixes, multiple routes and CDATA', () => {
  const r = readKml(
    kml(
      folder(a).replace('<name>Route</name>', '<m:name xmlns:m="x"><![CDATA[Route]]></m:name>') +
        folder(b),
    ),
  )
  assert.deepEqual(
    r.track.map((s) => s.length),
    [1, 1],
  )
})
test('time gap 100 s with 30 s intervals, no loss of endpoints', () => {
  const out = process(path, { seconds: 30, meters: 0 })
  assert.deepEqual(
    out.map((pt) => (pt.us - start) / US),
    [0, 30, 60, 90, 100],
  )
  assert.ok(Math.abs(out[1].lon - 0.03) < 1e-8)
  assert.equal(out[1].ele, 130)
  assert.equal(writeGpx([out], 'test', true).match(/<fr24:generated>/g)?.length, 3)
})
test('time and distance constraints can be combined without overshooting', () => {
  const out = process(path, { seconds: 30, meters: 900 })
  const s = analyze([out])
  assert.ok(s.maxGap <= 30)
  assert.ok(s.maxD <= 900.001)
  assert.ok(out.some((pt) => pt.us === start + 30 * US))
})
test('keep every original turn, including ground positions', () => {
  const seg = [...path, p(0.1, 150, 0.02), p(0.1, 151, 0.02)]
  const out = process(seg)
  assert.ok(seg.every((pt) => out.includes(pt)))
  assert.ok(analyze([out]).maxD <= 1000.01)
  assert.deepEqual(process(seg, { mode: 'raw' }), seg)
})
test('global distance resampling, auto, and no duplicate terminal', () => {
  const out = process(path, { mode: 'even', meters: 1000 })
  assert.equal(out[0], path[0])
  assert.equal(out.at(-1), path.at(-1))
  assert.equal(out.length, 13)
  assert.ok(Math.abs(distance(out[0], out[1]) - 1000) < 1e-6)
  const seg = [p(0, 0), p(0.01, 20), p(0.1, 100)]
  assert.equal(process(seg, { mode: 'even', meters: 0 }).length, 3)
})
test('stationary and single point flights work', () => {
  for (const seg of [[path[0]], [p(0, 0), p(0, 1), p(0, 2)]])
    assert.deepEqual(process(seg, { mode: 'even', meters: 0 }), seg)
})
test('guide the short arc across the antimeridian', () => {
  const m = between(p(179, 0, 10), p(-179, 120, 10), 0.5)
  assert.ok(Math.abs(Math.abs(m.lon) - 180) < 1e-6)
  assert.ok(writeGpx([[m]], 'geo').includes('lon="-180"'))
})
test('great circle bends north and antipodes are explicit', () => {
  assert.ok(between(p(-60, 0, 45), p(60, 120, 45), 0.5).lat > 60)
  assert.throws(() => process([p(-90, 0), p(90, 100)]), /对跖/)
})
test('local date shift preserves microseconds and cross-midnight duration', () => {
  const base = parseTime('2025-01-10T17:00:00.123456Z')
  const seg = [
    { ...path[0], us: base },
    { ...path[1], us: base + DAY25() },
  ]
  function DAY25() {
    return 25 * 3600 * US
  }
  const out = process(seg, { date: '2025-01-15', mode: 'raw' })
  assert.equal(localDate(base), '2025-01-11')
  assert.equal(iso(out[0].us), '2025-01-14T17:00:00.123456Z')
  assert.equal(out[1].us - out[0].us, DAY25())
})
test('source anomalies and long-gap separation', () => {
  const seg = [p(0, 0), p(10, 60), p(12, 2460)]
  const stats = analyze([seg])
  assert.equal(stats.gaps, 1)
  assert.equal(stats.speeds, 1)
  const split = convert([seg], { ...initial, split: true, mode: 'raw' })
  assert.equal(split.length, 2)
  assert.equal(writeGpx(split, '').match(/<trkseg>/g)?.length, 2)
})
test('missing folders and empty routes', () => {
  assert.throws(() => readKml(kml('')), /Route/)
  assert.throws(() => readKml(kml(folder(''))), /时间和坐标/)
})
test('reject malformed XML, DTDs, invalid coordinates and dates', () => {
  assert.throws(() => readKml('<kml></x>'))
  assert.throws(() => readKml('<!DOCTYPE kml><kml/>'), /DOCTYPE/)
  assert.throws(() => readKml(kml(folder(a.replace('116,39', '116,91')))), /坐标/)
  assert.throws(() => parseTime('2024-02-31T00:00:00Z'))
  assert.throws(() => parseTime('invalid'))
})
test('reject reversed and repeated times and bad parameters', () => {
  for (const data of [b + a, a + a]) assert.throws(() => readKml(kml(folder(data))), /倒序/)
  assert.throws(() => process(path, { meters: -1 }))
  assert.throws(() => process([p(0, 0), p(3, 400)], { meters: 1 }), /25 万/)
})
test('KMZ import and missing file', () => {
  const z = zipSync({ 'doc.kml': strToU8(kml(folder(a + b))) })
  assert.equal(readKml(new TextDecoder().decode(unpack(z))).track[0].length, 2)
  assert.throws(() => unpack(zipSync({ 'readme.txt': strToU8('x') })))
})
test('missing altitude stays missing and timestamp without zone warns', () => {
  const seg = readKml(kml(folder(a + b.replace('456Z', '456'))))
  assert.ok(seg.assumedUTC)
  assert.equal(process(seg.track[0])[1].ele, null)
})
test('preset storage never carries over a departure date', () => {
  assert.equal(clean({ ...initial, date: '2025-01-01' }).date, '')
})
test('SQ833 demo preserves the source observations and computes added points on demand', () => {
  const s = sample()
  const source = analyze(s.track)
  assert.equal(source.count, 844)
  assert.equal(source.added, 0)
  assert.equal(source.speeds, 2)
  assert.equal(iso(s.track[0][0].us), '2026-12-25T08:48:37Z')
  assert.equal(iso(s.track[0].at(-1)!.us), '2026-12-25T14:29:02Z')
  const out = convert(s.track, initial)
  assert.equal(analyze(out).added, 3739)
  assert.deepEqual(
    out[0].filter((p) => !p.added),
    s.track[0],
  )
  assert.equal(analyze(convert(s.track, { ...initial, mode: 'raw' })).added, 0)
  assert.ok(analyze(out).maxD <= 1000.01)
  assert.ok(readings(s.track).every((r) => Number.isFinite(r.speed)))
})
test('all SQ833 symbols are drawn at their recorded or interpolated coordinates', () => {
  const original = sample().track,
    output = convert(original, initial)
  const raw = project(original, false),
    added = project(output, true)
  assert.equal(raw.indices.length, 844)
  assert.equal(added.indices.length, 3739)
  assert.equal(added.x.length, 4583)
  for (const layer of [raw, added]) {
    const source = layer.added ? output[0] : original[0]
    for (const i of layer.indices) {
      assert.equal(layer.x[i], source[i].lon)
      assert.equal(layer.y[i], yAt(source[i].lat))
      assert.equal(!!source[i].added, layer.added)
    }
  }
  for (const w of [320, 1024]) {
    const v = { x: 113, y: yAt(16), w, h: w === 320 ? 330 : 630, s: w === 320 ? 6 : 15 }
    const [x, y] = xy(output[0][added.indices[801]], v)
    assert.equal(nearest([raw, added], v, x, y, 1)?.index, added.indices[801])
    assert.equal(nearest([raw], v, x, y, 0.00001), undefined)
  }
})
test('map dots scale with the projection across subpixel and extreme zoom levels', () => {
  for (const lat of [-70, 0, 31, 80]) {
    const y = yAt(lat)
    const d = dotDiameter(y, 300, 10)
    assert.ok(d > 0 && d < 1)
    assert.equal(dotDiameter(y, 300, 20), d * 2)
    assert.equal(dotDiameter(y, 150, 10), d / 2)
    assert.ok(Math.abs(dotDiameter(y, 300, 1600000) / d - 160000) < 1e-8)
    const delta = 150 / 111195
    assert.ok(Math.abs((yAt(lat - delta) - yAt(lat + delta)) * 10 - d) < 1e-8)
  }
})
test('cache reuse requires complete circles, even near the date line', () => {
  const layer = project([[p(-179.999, 0)]], false)
  const v = { x: 180, y: 0, w: 80, h: 80, s: 20000 }
  assert.ok(fitsLayer(layer, v, 100))
  assert.ok(!fitsLayer(layer, v, 300))
  assert.ok(!fitsLayer(layer, { ...v, x: 0 }, 1))
})
test('a quarter million overlapping points including both ends are retained', () => {
  const point = p(1, 0)
  const layer = project([Array(LIMIT).fill(point)], false)
  assert.equal(layer.indices.length, LIMIT)
  for (let i = 0; i < LIMIT; i++) assert.equal(layer.indices[i], i)
})
test('map picking wraps at the date line and preserves segment boundaries and missing altitude', () => {
  const layer = project([[p(179, 0)], [{ ...p(-179, 10), ele: null }]], false)
  assert.deepEqual([...layer.starts], [0, 1, 2])
  const view = { x: 180, y: 0, s: 20, w: 400, h: 200 }
  const hit = nearest([layer], view, 220, 100, 1)
  assert.equal(hit?.index, 1)
  assert.equal(hit?.ele, null)
  assert.equal(nearest([layer], view, 200, 100, 5), undefined)
})
