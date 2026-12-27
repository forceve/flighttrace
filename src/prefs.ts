import { initial, type Options } from './track'
export function store(key: string, value: unknown) {
  try {
    localStorage.setItem('fr24:' + key, JSON.stringify(value))
    return true
  } catch {
    return false
  }
}
export function read<T>(key: string, defaultValue: T): T {
  try {
    return JSON.parse(localStorage.getItem('fr24:' + key) || 'null') ?? defaultValue
  } catch {
    return defaultValue
  }
}
export function clean(input?: Partial<Options>): Options {
  if (
    !input ||
    !['fill', 'raw', 'even'].includes(input.mode ?? '') ||
    !Number.isInteger(input.meters) ||
    !Number.isInteger(input.seconds)
  )
    return { ...initial }
  return {
    mode: input.mode!,
    meters: Math.max(0, input.meters!),
    seconds: Math.max(0, input.seconds!),
    split: !!input.split,
    mark: !!input.mark,
    date: '',
  }
}
