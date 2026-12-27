import type { Options, Track, analyze } from './track'
export type Request = { seq: number; options: Options } & (
  | { type: 'load'; file: File | null }
  | { type: 'update' }
  | { type: 'export'; title: string }
  | { type: 'batch'; files: File[] }
)
export type Result = {
  original: Track
  output: Track
  base: ReturnType<typeof analyze>
  stats: ReturnType<typeof analyze>
  skipped: number
  assumedUTC: boolean
}
export type Reply = { seq: number } & (
  | { type: 'result'; result: Result }
  | { type: 'error'; message: string }
  | { type: 'file'; blob: Blob; name: string }
)
