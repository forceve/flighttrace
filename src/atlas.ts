import { gunzipSync, strFromU8 } from 'fflate'
import { distance, RAD, type Point } from './track'

type City = [number, number, string, number]
type Airport = [number, number, string, string]
type World = {
  land: number[][]
  rivers: number[][]
  lakes: number[][]
  cities: City[]
  airports: Airport[]
}
export type Atlas = { land: Path2D; lakes: Path2D; rivers: Path2D; cities: City[]; airports: Airport[] }
export const yAt = (lat: number) => -Math.asinh(Math.tan(0.8 * lat * RAD)) / (0.8 * RAD)
export const latAt = (y: number) => Math.atan(Math.sinh(-y * 0.8 * RAD)) / (0.8 * RAD)
export const wrap = (x: number, center: number) => x + Math.round((center - x) / 360) * 360
export interface View {
  x: number
  y: number
  s: number
  w: number
  h: number
}
export function xy(p: Point, v: View) {
  return [(wrap(p.lon, v.x) - v.x) * v.s + v.w / 2, (yAt(p.lat) - v.y) * v.s + v.h / 2]
}
function decode(lines: number[][], close: boolean) {
  const path = new Path2D()
  for (const line of lines) {
    let x = 0,
      y = 0
    for (let k = 0; k < line.length; k += 2) {
      x += line[k]
      y += line[k + 1]
      if (k === 0) path.moveTo(x / 1000, yAt(y / 1000))
      else path.lineTo(x / 1000, yAt(y / 1000))
    }
    if (close) path.closePath()
  }
  return path
}
let pending: Promise<Atlas> | undefined
export function getAtlas() {
  return (pending ??= load())
}
async function load() {
  const inline = document.getElementById('bundled-atlas')?.textContent
  const bytes = inline
    ? Uint8Array.from(atob(inline), (c) => c.charCodeAt(0))
    : new Uint8Array(await (await fetch('./atlas.bin')).arrayBuffer())
  const data: World = JSON.parse(strFromU8(gunzipSync(bytes)))
  return {
    land: decode(data.land, true),
    rivers: decode(data.rivers, false),
    lakes: decode(data.lakes, true),
    cities: data.cities,
    airports: data.airports,
  }
}
export function airport(p: Point, atlas?: Atlas) {
  if (!atlas || (p.ele !== null && p.ele > 3800)) return
  let best = 11000,
    near: Airport | undefined
  for (const ap of atlas.airports) {
    const d = distance(p, { lon: ap[0], lat: ap[1], us: 0, ele: null })
    if (d < best) {
      near = ap
      best = d
    }
  }
  if (near) {
    const [, , code, title] = near
    return { code, title: code === 'HND' ? '东京羽田' : title.replace(/(国际|國際)?(机场|機場)$/, '') }
  }
}
type Box = [number, number, number, number]
export function basemap(
  ctx: CanvasRenderingContext2D,
  v: View,
  atlas: Atlas,
  dark: boolean,
  blocked: Box[],
) {
  const { w, h, s, x, y } = v
  const water = dark ? '#202a32' : '#d9e5ec',
    land = dark ? '#384045' : '#f6f5f0'
  ctx.fillStyle = water
  ctx.fillRect(0, 0, w, h)
  ctx.lineJoin = 'round'
  const left = Math.floor((x - w / (2 * s) + 180) / 360),
    right = Math.floor((x + w / (2 * s) + 180) / 360)
  for (let copy = left; copy <= right; copy++) {
    ctx.save()
    ctx.translate(w / 2 + (copy * 360 - x) * s, h / 2 - y * s)
    ctx.scale(s, s)
    ctx.fillStyle = land
    ctx.fill(atlas.land, 'evenodd')
    ctx.strokeStyle = dark ? '#535e65' : '#bcccd1'
    ctx.lineWidth = 0.7 / s
    ctx.stroke(atlas.land)
    ctx.fillStyle = water
    ctx.fill(atlas.lakes, 'evenodd')
    ctx.lineWidth = 1.2 / s
    ctx.strokeStyle = dark ? '#28343b' : '#c9dce4'
    ctx.stroke(atlas.rivers)
    ctx.restore()
  }
  const px = (lng: number) => (wrap(lng, x) - x) * s + w / 2,
    py = (lat: number) => (yAt(lat) - y) * s + h / 2
  const box = (b: Box) => !blocked.some((t) => t[0] < b[2] && t[2] > b[0] && t[1] < b[3] && t[3] > b[1])
  const size = w < 550 ? 11 : 12
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  for (const [lon, lat, name, pop] of atlas.cities) {
    const a = px(lon),
      b = py(lat)
    if (a < 20 || b < 18 || a > w - 20 || b > h - 30) continue
    if ((s < 18 && pop < 500000) || (s < 6 && pop < 2000000)) continue
    const big = pop > 4000000
    ctx.font = (big ? '550 ' : '400 ') + (size + Number(big)) + 'px system-ui,sans-serif'
    const dw = ctx.measureText(name).width / 2 + 13
    const area: Box = [a - dw, b - 15, a + dw, b + 30]
    if (!box(area) || a < dw - 10 || a > w - dw + 10) continue
    blocked.push(area)
    ctx.fillStyle = dark ? '#a9b5bc' : '#869197'
    ctx.beginPath()
    ctx.arc(a, b, big ? 2.3 : 1.6, 0, 2 * Math.PI)
    ctx.fill()
    ctx.lineWidth = 3
    ctx.strokeStyle = dark ? '#384045bf' : '#f6f5f0cf'
    ctx.strokeText(name, a, b + 13)
    ctx.fillStyle = dark ? '#c2cdd3' : big ? '#58636b' : '#707d83'
    ctx.fillText(name, a, b + 13)
  }
  if (s > 14 && s < 150) {
    ctx.font = 'italic 13px Georgia,serif'
    ctx.fillStyle = dark ? '#91a3b3' : '#7f98a8'
    for (const [lon, lat, name] of [
      [125.35, 29.15, '东  海'],
      [123.8, 35.25, '黄  海'],
      [137.3, 39.4, '日 本 海'],
      [139.2, 30.5, '太 平 洋'],
      [115, 16, '南  海'],
    ] as [number, number, string][]) {
      const a = px(lon),
        b = py(lat)
      if (a > 50 && a < w - 50 && b > 35 && b < h - 38 && box([a - 32, b - 12, a + 32, b + 12]))
        ctx.fillText(name, a, b)
    }
  }
}
