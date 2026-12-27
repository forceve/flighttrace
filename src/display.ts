import { US, distance, type Point, type Track } from './track'
export const fmt = (n: number) => Math.round(n).toLocaleString('en-US')
export const duration = (seconds: number) => {
  const minutes = Math.round(seconds / 60)
  if (seconds < 60) return Math.round(seconds) + ' 秒'
  return minutes >= 60 ? Math.floor(minutes / 60) + ' 小时 ' + (minutes % 60) + ' 分' : minutes + ' 分'
}
export const endpoints = (track: Track) => [track[0][0], track.at(-1)!.at(-1)!]
export type Reading = { p: Point; speed: number | null; idx: number; segment: number }
export function readings(track: Track) {
  const result: Reading[] = []
  track.forEach((seg, segment) =>
    seg.forEach((p, idx) => {
      const a = seg[idx - 1] ?? p,
        b = seg[idx + 1] ?? p
      result.push({
        p,
        idx,
        segment,
        speed: b.us === a.us ? null : ((distance(a, p) + distance(p, b)) * 3.6 * US) / (b.us - a.us),
      })
    }),
  )
  return result
}
export function context(canvas: HTMLCanvasElement, w: number, h: number) {
  const scale = Math.min(2, devicePixelRatio || 1)
  if (canvas.width !== Math.round(w * scale) || canvas.height !== Math.round(h * scale)) {
    canvas.width = Math.round(w * scale)
    canvas.height = Math.round(h * scale)
  }
  const ctx = canvas.getContext('2d')!
  ctx.setTransform(scale, 0, 0, scale, 0, 0)
  ctx.clearRect(0, 0, w, h)
  return ctx
}
