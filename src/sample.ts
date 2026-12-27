import { US, type Source } from './track'
import observations from './sq833.json'

// SQ833, PVG–SIN. Keep only the Route timestamps (Unix seconds) and positions.
// The worker applies the same conversion to the demo and to imported flights.
export function sample(): Source {
  const points = observations.map(([seconds, lon, lat, ele]) => ({ us: seconds * US, lon, lat, ele }))
  return { track: [points], skipped: 0, assumedUTC: false }
}
