export type Point = { lat: number; lon: number; ele: number | null; us: number; added?: boolean }
export type Track = Point[][]
export type Source = { track: Track; skipped: number; assumedUTC: boolean }
export interface Options {
  mode: 'fill' | 'raw' | 'even'
  meters: number // 0 = automatic (even) or no distance limit (fill)
  seconds: number
  split: boolean
  mark: boolean
  date: string
}
export const initial: Options = {
  mode: 'fill',
  meters: 1000,
  seconds: 0,
  split: false,
  mark: false,
  date: '',
}
export const LIMIT = 250000
export const US = 1e6,
  DAY = 86400 * US,
  RAD = Math.PI / 180
const radius = 6371008.8
export function parseTime(s: string) {
  const m =
    /^(\d{4}-\d\d-\d\d)T([01]\d|2[0-3]):([0-5]\d):([0-5]\d)(?:\.(\d+))?(Z|[+-](?:[01]\d|2[0-3]):?[0-5]\d)?$/i.exec(
      s,
    )
  if (!m) throw Error('时间格式无效')
  const time = Date.parse(m[1] + 'T' + m[2] + ':' + m[3] + ':' + m[4] + (m[6] || 'Z'))
  const us = time * 1000 + Number((m[5] || '').slice(0, 6).padEnd(6, '0'))
  if (!Number.isSafeInteger(us) || new Date(m[1]).toISOString().slice(0, 10) !== m[1])
    throw Error('日期无效或超出范围')
  return us
}
export function iso(us: number) {
  const s = Math.floor(us / US),
    sub = us - s * US
  return (
    new Date(s * 1000).toISOString().slice(0, 19) +
    (sub
      ? '.' +
        String(sub)
          .padStart(6, '0')
          .slice(0, sub % 1000 ? 6 : 3)
      : '') +
    'Z'
  )
}
export const localDate = (us: number) => iso(us + 8 * 3600 * US).slice(0, 10)
export const clock = (us: number) => iso(us + 8 * 3600 * US).slice(11, 19)
export function distance(a: Point, b: Point) {
  const h =
    Math.sin(((a.lat - b.lat) * RAD) / 2) ** 2 +
    Math.cos(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.sin(((a.lon - b.lon) * RAD) / 2) ** 2
  return radius * 2 * Math.asin(Math.min(1, Math.sqrt(h)))
}
function vector(p: Point) {
  const f = p.lat * RAD,
    l = p.lon * RAD
  return [Math.cos(f) * Math.cos(l), Math.cos(f) * Math.sin(l), Math.sin(f)]
}
export function between(a: Point, b: Point, t: number, angle = distance(a, b) / radius): Point {
  if (t <= 0) return a
  if (t >= 1) return b
  if (Math.PI - angle < 1e-7) throw Error('两点处于地球对跖位置，无法确定路径。请选择原样转换。')
  const u = vector(a),
    v = vector(b)
  const k = angle < 1e-9 ? 1 - t : Math.sin((1 - t) * angle) / Math.sin(angle)
  const j = angle < 1e-9 ? t : Math.sin(t * angle) / Math.sin(angle)
  const [x, y, z] = u.map((n, i) => n * k + v[i] * j)
  return {
    lat: Math.atan2(z, Math.hypot(x, y)) / RAD,
    lon: Math.atan2(y, x) / RAD,
    us: a.us + Math.round(t * (b.us - a.us)),
    ele: a.ele === null || b.ele === null ? null : a.ele + (b.ele - a.ele) * t,
    added: true,
  }
}
export interface Notice {
  kind: 'gap' | 'speed'
  from: Point
  to: Point
  value: number
}
export function analyze(track: Track) {
  let length = 0,
    duration = 0,
    maxGap = 0,
    maxD = 0,
    gaps = 0,
    speeds = 0,
    count = 0,
    added = 0
  const notices: Notice[] = []
  for (const seg of track)
    for (let i = 0; i < seg.length; i++) {
      const b = seg[i]
      count++
      if (b.added) added++
      if (!i) continue
      const a = seg[i - 1],
        dt = (b.us - a.us) / US,
        d = distance(a, b)
      if (dt <= 0) throw Error('轨迹点时间需要严格递增。')
      duration += dt
      length += d
      maxD = Math.max(d, maxD)
      maxGap = Math.max(maxGap, dt)
      if (dt > 1800) {
        gaps++
        if (notices.length < 100) notices.push({ kind: 'gap', from: a, to: b, value: dt })
      }
      if ((d / dt) * 3.6 > 1400) {
        speeds++
        if (notices.length < 100) notices.push({ kind: 'speed', from: a, to: b, value: (d / dt) * 3.6 })
      }
    }
  return { count, added, length, duration, maxGap, maxD, gaps, speeds, notices }
}
export function convert(track: Track, o: Options) {
  if (!track[0]?.length) throw Error('航迹中没有可用的点。')
  if (
    o.mode !== 'raw' &&
    (!Number.isInteger(o.meters) || !Number.isInteger(o.seconds) || o.meters < 0 || o.seconds < 0)
  )
    throw Error('间距和时间必须是非负整数。')
  const shift = o.date
    ? parseTime(o.date + 'T00:00:00Z') - parseTime(localDate(track[0][0].us) + 'T00:00:00Z')
    : 0
  const groups: Track = []
  for (const seg of track) {
    let cut = 0
    for (let i = 1; i < seg.length; i++) {
      const t = seg[i].us - seg[i - 1].us
      if (t <= 0) throw Error('原始轨迹中有重复或倒序的时间。')
      if (o.split && t > 1800 * US) {
        groups.push(seg.slice(cut, i))
        cut = i
      }
    }
    if (seg.length) groups.push(seg.slice(cut))
  }
  let slots = LIMIT
  const limit = () => {
    throw Error('预计超过 25 万个导出点。请增大间距或改为原样转换。')
  }
  return groups.map((seg) => {
    const out: Point[] = []
    function push(p: Point) {
      if (--slots < 0) limit()
      const us = p.us + shift
      if (!Number.isSafeInteger(us)) throw Error('目标时间超出范围。')
      if (out.length && us <= out[out.length - 1].us)
        throw Error('补点间隔过小，无法分配有效时间。请增大间距。')
      out.push(shift ? { ...p, us } : p)
    }
    if (o.mode === 'raw' || seg.length === 1) {
      seg.forEach(push)
      return out
    }
    push(seg[0])
    if (o.mode === 'even') {
      const ds = seg.map((b, i) => (i ? distance(seg[i - 1], b) : 0))
      const sum = ds.reduce((s, d) => s + d, 0)
      if (sum < 1e-6) {
        seg.slice(1).forEach(push)
        return out
      }
      const step = o.meters || sum / (seg.length - 1)
      if (sum / step > slots + 1) limit()
      let base = 0,
        k = 1
      for (let i = 1; i < seg.length; i++) {
        const d = ds[i]
        if (!d) continue
        while (k * step <= base + d + 1e-7 && k * step < sum - 1e-7) {
          const offset = k * step - base
          push(d - offset < 1e-7 ? seg[i] : between(seg[i - 1], seg[i], offset / d, d / radius))
          k++
        }
        base += d
      }
      push(seg[seg.length - 1])
    } else {
      for (let i = 1; i < seg.length; i++) {
        const a = seg[i - 1],
          b = seg[i],
          dt = b.us - a.us,
          d = distance(a, b)
        const tick = o.seconds * US || dt
        if (Math.ceil(dt / tick) > slots || (o.meters && d / o.meters > slots)) limit()
        for (let prev = 0; prev < dt; prev += tick) {
          const next = Math.min(dt, prev + tick)
          const n = o.meters ? Math.max(1, Math.ceil((((next - prev) / dt) * d) / o.meters)) : 1
          if (n > slots) limit()
          for (let j = 1; j <= n; j++) {
            const t = (prev + ((next - prev) * j) / n) / dt
            push(j === n && next === dt ? b : between(a, b, t, d / radius))
          }
        }
      }
    }
    return out
  })
}
export function preview(track: Track, capacity = 32000) {
  const stride = Math.ceil(track.reduce((n, s) => n + s.length, 0) / capacity)
  if (stride <= 1) return track
  return track.map((s) => {
    if (s.length <= 2) return s
    const points = [s[0]]
    // A fixed stride can skip every interpolated point in an alternating sequence.
    // Keep one actual added point in each sampled interval that contains any.
    for (let start = 1; start < s.length - 1; start += stride) {
      const end = Math.min(start + stride, s.length - 1)
      let i = start
      while (i < end && !s[i].added) i++
      points.push(s[i === end ? end - 1 : i])
    }
    points.push(s[s.length - 1])
    return points
  })
}
