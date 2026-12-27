import { wrap, yAt, type View } from './atlas'
import { unitsPerMeter, dotDiameter, type Layer } from './markers'
import { context } from './display'

type Palette = { ink: string; red: string; meters: number; opacity: number }
type Painter = { paint: (layers: Layer[], v: View, colors: Palette) => void; dispose: () => void }

// Use single vertices at overview scale. At close zoom quads avoid hardware
// point size limits and keep discs whose centres move outside the viewport.
// Split map coordinates to retain precision at metre-level zoom.
const vertex = `#version 300 es
in vec4 position;
in float unit;
uniform vec4 center;
uniform vec2 size, pixels;
uniform float scale, dpr, meters;
uniform bool sprites;
flat out vec2 dotCenter;
flat out float radius;
const vec2 corners[4]=vec2[4](vec2(-1,-1),vec2(1,-1),vec2(-1,1),vec2(1,1));
void main(){
  vec2 delta=position.xy-center.xy;
  float shift=360.0*floor(0.5-delta.x/360.0);
  delta.x=position.x-(center.x-shift);
  delta+=position.zw-center.zw;
  radius=0.5*unit*meters*scale*dpr;
  vec2 origin=delta*scale*vec2(2.0,-2.0)/size;
  dotCenter=(origin+1.0)*0.5*pixels;
  gl_PointSize=ceil(radius*2.0+2.0);
  if(!sprites) origin+=corners[gl_VertexID]*(radius+1.0)*2.0/pixels;
  gl_Position=vec4(origin,0.0,1.0);
}`
const fragment = `#version 300 es
precision highp float;
flat in vec2 dotCenter;
flat in float radius;
uniform vec3 ink;
uniform float opacity;
out vec4 color;
void main(){
  vec2 offset=gl_FragCoord.xy-dotCenter;
  float coverage=1.0-smoothstep(radius-0.55,radius+0.55,length(offset));
  // For subpixel dots distribute ink to neighbouring pixels and fade with
  // diameter. Never snap distinct observations onto a shared centre.
  if(radius<0.5){
    vec2 t=max(vec2(0),1.0-abs(offset));
    float weight=t.x*t.y*sqrt(2.0*radius);
    coverage=mix(weight,coverage,smoothstep(0.3,0.5,radius));
  }
  float a=opacity*coverage;
  color=vec4(ink*a,a);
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
    ['center', 'size', 'pixels', 'scale', 'dpr', 'meters', 'ink', 'opacity', 'sprites'].map((name) => [
      name,
      gl.getUniformLocation(program, name),
    ]),
  )
  const pos = gl.getAttribLocation(program, 'position'),
    unit = gl.getAttribLocation(program, 'unit')
  gl.enableVertexAttribArray(pos)
  gl.enableVertexAttribArray(unit)
  const spriteLimit = Math.min(48, gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE)[1])
  const pole = yAt(90)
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
        data[k++] = unitsPerMeter(y)
      }
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW)
      buffers.set(layer.added, { source: layer, buffer })
    }
    gl.vertexAttribPointer(pos, 4, gl.FLOAT, false, 20, 0)
    gl.vertexAttribPointer(unit, 1, gl.FLOAT, false, 20, 16)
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
      gl.uniform2f(uniforms.pixels, w, h)
      gl.uniform1f(uniforms.scale, v.s)
      gl.uniform1f(uniforms.dpr, dpr)
      gl.uniform1f(uniforms.meters, colors.meters)
      gl.uniform1f(uniforms.opacity, colors.opacity)
      // The choice of primitive only changes cost, never the rendered radius.
      const sprites = Math.ceil(dotDiameter(pole, colors.meters, v.s) * dpr + 2) <= spriteLimit
      gl.uniform1i(uniforms.sprites, Number(sprites))
      gl.vertexAttribDivisor(pos, sprites ? 0 : 1)
      gl.vertexAttribDivisor(unit, sprites ? 0 : 1)
      for (const layer of layers) {
        if (!layer.indices.length) continue
        upload(layer)
        gl.uniform3fv(uniforms.ink, rgb(layer.added ? colors.red : colors.ink))
        if (sprites) gl.drawArrays(gl.POINTS, 0, layer.indices.length)
        else gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, layer.indices.length)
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
// Apply alpha once per dot, so coincident measurements naturally darken.
function canvasPaint(canvas: HTMLCanvasElement, layers: Layer[], v: View, colors: Palette) {
  const ctx = context(canvas, v.w, v.h)
  const pixel = 1 / ctx.getTransform().a
  for (const { indices, x, y, added } of layers) {
    ctx.fillStyle = added ? colors.red : colors.ink
    for (const i of indices) {
      const a = (wrap(x[i], v.x) - v.x) * v.s + v.w / 2,
        b = (y[i] - v.y) * v.s + v.h / 2
      const diameter = dotDiameter(y[i], colors.meters, v.s)
      const margin = diameter / 2 + pixel
      if (a < -margin || a > v.w + margin || b < -margin || b > v.h + margin) continue
      if (diameter < pixel) {
        ctx.globalAlpha = colors.opacity * Math.sqrt(diameter / pixel)
        ctx.fillRect(a - pixel / 2, b - pixel / 2, pixel, pixel)
      } else {
        ctx.globalAlpha = colors.opacity
        ctx.beginPath()
        ctx.arc(a, b, diameter / 2, 0, 2 * Math.PI)
        ctx.fill()
      }
    }
  }
  ctx.globalAlpha = 1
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
