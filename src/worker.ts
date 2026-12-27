import { zipSync, strToU8 } from 'fflate'
import { analyze, convert, type Source } from './track'
import { project } from './markers'
import { readFile, writeGpx } from './formats'
import { sample } from './sample'
import type { Request, Reply } from './protocol'

let source: Source | undefined
const send = (r: Reply, transfer: Transferable[] = []) => self.postMessage(r, { transfer })
async function process(r: Request) {
  const { seq, options: o } = r
  if (r.type === 'batch') {
    const files: Record<string, Uint8Array> = {}
    let bytes = 0
    for (const file of r.files) {
      try {
        const { track } = await readFile(file)
        const name = file.name.replace(/\.(kml|kmz)$/i, '').replace(/[\\/:*?"<>|]/g, '_') || 'flight'
        let key = name + '.gpx'
        for (let i = 2; files[key]; i++) key = name + ' (' + i + ').gpx'
        files[key] = strToU8(writeGpx(convert(track, { ...o, date: '' }), name, o.mark))
        if ((bytes += files[key].length) > 64 * 1024 * 1024)
          throw Error('批量结果超过 64 MB，请分批转换。')
      } catch (e) {
        throw Error(file.name + ' · ' + (e as Error).message)
      }
    }
    const zip = zipSync(files, { level: 4 })
    send({
      seq,
      type: 'file',
      blob: new Blob([zip as Uint8Array<ArrayBuffer>], { type: 'application/zip' }),
      name: 'FR24-tracks.zip',
    })
    return
  }
  if (r.type === 'load') source = r.file ? await readFile(r.file) : sample()
  if (!source) throw Error('请重新选择文件。')
  const { track, skipped, assumedUTC } = source
  const out = convert(track, o)
  if (r.type === 'export') {
    const xml = writeGpx(out, r.title, o.mark)
    send({
      seq,
      type: 'file',
      blob: new Blob([xml], { type: 'application/gpx+xml;charset=utf-8' }),
      name: r.title + '.gpx',
    })
    return
  }
  const output = project(out, true)
  send(
    {
      seq,
      type: 'result',
      result: {
        base: analyze(track),
        stats: analyze(out),
        original: r.type === 'load' || r.includeSource ? track : undefined,
        output,
        skipped,
        assumedUTC,
      },
    },
    Object.values(output)
      .filter((a) => typeof a !== 'boolean')
      .map((a) => a.buffer),
  )
}
// Serialize reads and recalculations so a file is never mixed with the previous one.
let pending = Promise.resolve()
self.onmessage = ({ data: r }: MessageEvent<Request>) => {
  pending = pending
    .then(() => process(r))
    .catch((e) => send({ seq: r.seq, type: 'error', message: e.message || '处理失败' }))
}
