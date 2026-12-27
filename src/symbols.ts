import { wrap, type View } from './atlas'
import type { Layer } from './markers'
import { context } from './display'

type Palette = { ink: string; paper: string; red: string }
type Painter = { paint: (layers: Layer[], v: View, colors: Palette) => void; dispose: () => void }

// One vertex per marker. Split degrees into high and low parts to avoid jitter
// when the camera is many orders of magnitude closer than a whole-world view.
const vertex = `#version 300 es
in vec4 position;
in float spacing;
uniform vec4 center;
uniform vec2 size;
uniform float scale, dpr, added;
out float radius, border, diameter;
void main(){
  vec2 delta=position.xy-center.xy;
  float shift=360.0*floor(0.5-delta.x/360.0);
  delta.x=position.x-(center.x-shift);
  delta+=position.zw-center.zw;
  float t=smoothstep(1.0,12.0,spacing*scale);
  radius=mix(mix(1.35,2.65,added),mix(3.15,4.1,added),t);
  border=1.22*t;
  diameter=ceil(2.0*(radius+border)*dpr+1.0);
  gl_PointSize=diameter;
  gl_Position=vec4(delta*scale*vec2(2.0,-2.0)/size,0.0,1.0);
}`
const fragment = `#version 300 es
precision highp float;
in float radius, border, diameter;
uniform vec3 ink, paper;
uniform float dpr, added;
out vec4 color;
void main(){
  vec2 p=abs(gl_PointCoord-0.5)*diameter/dpr;
  float d=mix(length(p),p.x+p.y,added);
  float aa=mix(0.55,0.74,added)/dpr;
  float alpha=1.0-smoothstep(radius+border-aa,radius+border+aa,d);
  // Suppress outlines where they would paint over adjacent markers.
  float edge=smoothstep(radius-aa,radius+aa,d)*smoothstep(0.0,0.9,border);
  color=vec4(mix(ink,paper,edge)*alpha,alpha);
}`
function split(a: number, b: number) {
  const x = Math.fround(a),
    y = Math.fround(b)
  return [x, y, a - x, b - y]
}
function rgb(color: string) {
  const n = parseInt(color.slice(1), 16)
  return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]
}
function gpu(gl: WebGL2RenderingContext): Painter {
  const program = gl.createProgram()!
  for (const [kind, code] of [
    [gl.VERTEX_SHADER, vertex],
    [gl.FRAGMENT_SHADER, fragment],
  ] as const) {
    const shader = gl.createShader(kind)!
    gl.shaderSource(shader, code)
    gl.compileShader(shader)
    gl.attachShader(program, shader)
    gl.deleteShader(shader)
  }
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const reason = gl.getProgramInfoLog(program)
    gl.deleteProgram(program)
    throw Error(reason || 'WebGL program unavailable')
  }
  gl.useProgram(program)
  gl.enable(gl.BLEND)
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
  const uniforms = Object.fromEntries(
    ['center', 'size', 'scale', 'dpr', 'paper', 'ink', 'added'].map((name) => [
      name,
      gl.getUniformLocation(program, name),
    ]),
  )
  const pos = gl.getAttribLocation(program, 'position'),
    gap = gl.getAttribLocation(program, 'spacing')
  gl.enableVertexAttribArray(pos)
  gl.enableVertexAttribArray(gap)
  const buffers = new Map<boolean, { source: Layer; buffer: WebGLBuffer }>()
  function upload(layer: Layer) {
    const current = buffers.get(layer.added)
    const buffer = current?.buffer ?? gl.createBuffer()!
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
    if (current?.source !== layer) {
      const data = new Float32Array(layer.indices.length * 5)
      let k = 0
      for (const i of layer.indices) {
        const x = layer.x[i],
          y = layer.y[i]
        data[k++] = Math.fround(x)
        data[k++] = Math.fround(y)
        data[k++] = x - Math.fround(x)
        data[k++] = y - Math.fround(y)
        data[k++] = Math.min(360, layer.gap[i])
      }
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW)
      buffers.set(layer.added, { source: layer, buffer })
    }
    gl.vertexAttribPointer(pos, 4, gl.FLOAT, false, 20, 0)
    gl.vertexAttribPointer(gap, 1, gl.FLOAT, false, 20, 16)
  }
  return {
    paint(layers, v, colors) {
      const dpr = Math.min(2, devicePixelRatio || 1)
      const w = Math.round(v.w * dpr),
        h = Math.round(v.h * dpr)
      if (gl.canvas.width !== w || gl.canvas.height !== h) {
        gl.canvas.width = w
        gl.canvas.height = h
      }
      gl.viewport(0, 0, w, h)
      gl.clear(gl.COLOR_BUFFER_BIT)
      gl.uniform4fv(uniforms.center, split(wrap(v.x, 0), v.y))
      gl.uniform2f(uniforms.size, v.w, v.h)
      gl.uniform1f(uniforms.scale, v.s)
      gl.uniform1f(uniforms.dpr, dpr)
      gl.uniform3fv(uniforms.paper, rgb(colors.paper))
      for (const layer of layers) {
        if (!layer.indices.length) continue
        upload(layer)
        gl.uniform3fv(uniforms.ink, rgb(layer.added ? colors.red : colors.ink))
        gl.uniform1f(uniforms.added, Number(layer.added))
        gl.drawArrays(gl.POINTS, 0, layer.indices.length)
      }
    },
    dispose() {
      for (const entry of buffers.values()) gl.deleteBuffer(entry.buffer)
      buffers.clear()
      gl.deleteProgram(program)
    },
  }
}

// Canvas fallback for devices without WebGL or while the GPU context is lost.
// Use bounded batches so dense paths do not cause unbounded tessellation.
function canvasPaint(canvas: HTMLCanvasElement, layers: Layer[], v: View, colors: Palette) {
  const ctx = context(canvas, v.w, v.h)
  ctx.lineJoin = 'round'
  for (const layer of layers) {
    const { indices, x, y, gap, added } = layer
    for (const outline of [true, false]) {
      ctx.fillStyle = outline ? colors.paper : added ? colors.red : colors.ink
      ctx.beginPath()
      let count = 0
      for (const i of indices) {
        const a = (wrap(x[i], v.x) - v.x) * v.s + v.w / 2,
          b = (y[i] - v.y) * v.s + v.h / 2
        if (a < -6 || a > v.w + 6 || b < -6 || b > v.h + 6) continue
        const q = Math.max(0, Math.min(1, (gap[i] * v.s - 1) / 11))
        const t = q * q * (3 - 2 * q)
        const r = (added ? 2.65 + 1.45 * t : 1.35 + 1.8 * t) + (outline ? 1.22 * t : 0)
        if (added) {
          ctx.moveTo(a, b - r)
          ctx.lineTo(a + r, b)
          ctx.lineTo(a, b + r)
          ctx.lineTo(a - r, b)
          ctx.closePath()
        } else {
          ctx.moveTo(a + r, b)
          ctx.arc(a, b, r, 0, 2 * Math.PI)
        }
        if (++count % 256 === 0) {
          ctx.fill()
          ctx.beginPath()
        }
      }
      ctx.fill()
    }
  }
}

export function symbols(host: HTMLElement, refresh: () => void): Painter {
  const canvas = document.createElement('canvas')
  const fallback = document.createElement('canvas')
  host.append(canvas, fallback)
  const gl = canvas.getContext('webgl2', { antialias: false, alpha: true, depth: false, stencil: false })
  let painter: Painter | undefined
  function setup() {
    if (gl) {
      try {
        painter = gpu(gl)
      } catch {
        painter = undefined
      }
    }
    canvas.hidden = !painter
    fallback.hidden = !!painter
  }
  const lost = (e: Event) => {
    e.preventDefault()
    painter = undefined
    canvas.hidden = true
    fallback.hidden = false
    refresh()
  }
  const restored = () => {
    setup()
    refresh()
  }
  canvas.addEventListener('webglcontextlost', lost)
  canvas.addEventListener('webglcontextrestored', restored)
  setup()
  return {
    paint(layers, v, colors) {
      if (painter) painter.paint(layers, v, colors)
      else canvasPaint(fallback, layers, v, colors)
    },
    dispose() {
      canvas.removeEventListener('webglcontextlost', lost)
      canvas.removeEventListener('webglcontextrestored', restored)
      painter?.dispose()
      gl?.getExtension('WEBGL_lose_context')?.loseContext()
      canvas.remove()
      fallback.remove()
    },
  }
}
