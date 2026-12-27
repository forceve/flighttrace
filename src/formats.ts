import { SaxesParser } from 'saxes'
import { Unzip, UnzipInflate } from 'fflate'
import { iso, parseTime, LIMIT, type Track, type Point, type Source } from './track'

const maxBytes = 32 * 1024 * 1024
export function readKml(xml: string): Source {
  const parser = new SaxesParser({ xmlns: true })
  const stack: string[] = []
  type Folder = { name: string; seg: Point[] }
  const folders: Folder[] = [],
    routes: Folder[] = []
  let text = '',
    skipped = 0,
    assumedUTC = false,
    n = 0,
    id = 0
  let item: { time: string; coord: string; folder: Folder } | null = null
  parser.on('doctype', () => {
    throw Error('不支持带有 DOCTYPE 的文件。')
  })
  parser.on('error', () => {
    throw Error('KML 的 XML 结构有误，请检查第 ' + parser.line + ' 行。')
  })
  parser.on('opentag', (tag) => {
    const name = tag.local
    if (stack.length > 120) throw Error('文件层级过深。')
    stack.push(name)
    text = ''
    if (name === 'Folder') folders.push({ name: '', seg: [] })
    if (name === 'Placemark') {
      const folder = folders.findLast((f) => f.name === 'Route')
      if (folder) {
        id++
        item = { time: '', coord: '', folder }
      }
    }
  })
  function append(s: string) {
    if (['name', 'when', 'coordinates'].includes(stack[stack.length - 1])) text += s
  }
  parser.on('text', append)
  parser.on('cdata', append)
  parser.on('closetag', (tag) => {
    const name = tag.local
    stack.pop()
    const parent = stack[stack.length - 1],
      s = text.trim()
    if (name === 'name' && parent === 'Folder') {
      const f = folders[folders.length - 1]
      f.name = s
      if (s === 'Route') routes.push(f)
    }
    if (name === 'Folder') folders.pop()
    if (item && name === 'when' && parent === 'TimeStamp') item.time = s
    if (item && name === 'coordinates' && parent === 'Point') item.coord = s
    if (item && name === 'Placemark') {
      const { time, coord, folder } = item
      item = null
      if (!time || !coord) {
        skipped++
        return
      }
      try {
        const parts = coord.split(',').map((x) => x.trim())
        const [lon, lat, ele] = parts.map(Number)
        if (
          parts.length < 2 ||
          parts.length > 3 ||
          !parts[0] ||
          !parts[1] ||
          !Number.isFinite(lon) ||
          !Number.isFinite(lat) ||
          Math.abs(lat) > 90 ||
          Math.abs(lon) > 180 ||
          (parts[2] && !Number.isFinite(ele))
        )
          throw Error('坐标或高度无效')
        if (!/(?:Z|[+-]\d\d:?\d\d)$/i.test(time)) assumedUTC = true
        const us = parseTime(time)
        const prev = folder.seg.at(-1)
        if (prev && us <= prev.us) throw Error('时间重复或倒序，请检查原始时间戳')
        if (++n > LIMIT) throw Error('原始点数超过 25 万')
        folder.seg.push({ lat, lon, ele: parts[2] ? ele : null, us })
      } catch (err) {
        throw Error('Route 第 ' + id + ' 条记录 · ' + (err as Error).message)
      }
    }
    text = ''
  })
  parser.write(xml).close()
  if (!routes.length) throw Error('找不到 Route 文件夹，请选择从 Flightradar24 导出的 KML。')
  const track = routes.map((r) => r.seg).filter((s) => s.length)
  if (!track.length) throw Error('Route 里没有同时包含时间和坐标的轨迹点。')
  return { track, skipped, assumedUTC }
}
export function unpack(data: Uint8Array) {
  const pieces: Uint8Array[] = []
  let found = false,
    done = false,
    size = 0
  const archive = new Unzip((file) => {
    if (found || !file.name.toLowerCase().endsWith('.kml')) return
    found = true
    if ((file.originalSize || 0) > maxBytes) throw Error('解压后的 KML 超过 32 MB。')
    file.ondata = (err, part, last) => {
      if (err) throw Error('无法解压 KMZ。')
      if ((size += part.length) > maxBytes) throw Error('解压后的 KML 超过 32 MB。')
      pieces.push(part)
      done = last
    }
    file.start()
  })
  archive.register(UnzipInflate)
  for (let i = 0; i < data.length && !done; i += 4096)
    archive.push(data.subarray(i, i + 4096), i + 4096 >= data.length)
  if (!found || !done) throw Error('KMZ 内没有完整的 KML 文件。')
  const result = new Uint8Array(size)
  let pos = 0
  for (const p of pieces) {
    result.set(p, pos)
    pos += p.length
  }
  return result
}
export async function readFile(file: File) {
  if (file.size > maxBytes) throw Error('文件超过 32 MB，请先拆分航班。')
  if (!/\.(?:kml|kmz)$/i.test(file.name)) throw Error('请选择 KML 或 KMZ 文件。')
  const data = new Uint8Array(await file.arrayBuffer())
  const xml = /\.kmz$/i.test(file.name) ? unpack(data) : data
  return readKml(
    new TextDecoder(xml[0] === 255 ? 'utf-16le' : xml[0] === 254 ? 'utf-16be' : 'utf-8').decode(xml),
  )
}
const number = (n: number) => n.toFixed(9).replace(/\.?0+$/, '') || '0'
const escapeXML = (s: string) =>
  s
    .replace(/[\u0000-\u001f]/g, '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
export function writeGpx(track: Track, title: string, mark = false) {
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<gpx version="1.1" creator="FR24_to_GPX" xmlns="http://www.topografix.com/GPX/1/1"' +
      (mark ? ' xmlns:fr24="https://github.com/forceve/FR24_to_GPX/ns/1"' : '') +
      '>',
    '<trk><name>' + escapeXML(title) + '</name>',
  ]
  for (const seg of track) {
    lines.push('<trkseg>')
    for (const p of seg) {
      const lng = number(p.lon)
      lines.push(
        '<trkpt lat="' +
          number(p.lat) +
          '" lon="' +
          (lng === '180' ? '-180' : lng) +
          '">' +
          (p.ele === null ? '' : '<ele>' + number(p.ele) + '</ele>') +
          '<time>' +
          iso(p.us) +
          '</time>' +
          (mark && p.added ? '<extensions><fr24:generated>true</fr24:generated></extensions>' : '') +
          '</trkpt>',
      )
    }
    lines.push('</trkseg>')
  }
  lines.push('</trk></gpx>')
  return lines.join('\n')
}
