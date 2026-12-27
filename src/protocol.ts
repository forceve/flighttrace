import type { Options, Track, analyze } from './track'
import type { Layer } from './markers'
export type Request = { seq: number; options: Options } & (
  | { type: 'load'; file: File | null }
  | { type: 'update'; includeSource: boolean }
  | { type: 'export'; title: string }
  | { type: 'batch'; files: File[] }
)
export type Result = {
  original: Track
  output: Layer
  base: ReturnType<typeof analyze>
  stats: ReturnType<typeof analyze>
  skipped: number
  assumedUTC: boolean
}
export type Reply = { seq: number } & (
  | { type: 'result'; result: Omit<Result, 'original'> & { original?: Track } }
  | { type: 'error'; message: string }
  | { type: 'file'; blob: Blob; name: string }
)
