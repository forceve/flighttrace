<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, ref, watch, shallowRef } from 'vue'
import { Plus, Minus, Scan, ScanSearch, SlidersHorizontal } from 'lucide-vue-next'
import { airport, basemap, getAtlas, latAt, wrap, yAt, xy, type Atlas, type View } from './atlas'
import { RAD, clock, type Point, type Track } from './track'
import { context, endpoints, fmt, type Reading } from './display'
import { project, nearest, dotDiameter, fitsLayer, type Layer, type Marker } from './markers'
import { symbols } from './symbols'
import { read, store } from './prefs'
const props = defineProps<{
  original: Track
  output: Layer
  originalCount: number
  addedCount: number
  even: boolean
  cursor: Reading
  dark: boolean
  demo: boolean
}>()
const emit = defineEmits<{
  locate: [index: number]
  names: [start: string, end: string]
}>()
const host = ref<HTMLElement>(),
  scene = ref<HTMLElement>(),
  base = ref<HTMLCanvasElement>(),
  traces = ref<HTMLElement>(),
  pathCanvas = ref<HTMLCanvasElement>(),
  symbolsHost = ref<HTMLElement>(),
  line = ref<HTMLCanvasElement>()
const world = shallowRef<Atlas>(),
  failed = ref(false),
  showOriginal = ref(true),
  showAdded = ref(true)
const addedLabel = computed(() => (props.even ? '插值点' : '补点'))
const addedColor = computed(() => (props.dark ? '#ff6866' : '#df262d'))
const detail = shallowRef<Marker>()
const settingsOpen = ref(false)
const sizes = [1, 2, 5, 10, 15, 20, 30, 50, 75, 100, 150, 200, 250, 300, 400, 500, 750, 1000, 1500, 2000]
const defaults = { meters: 300, opacity: 80, connect: false }
const stored = read('dots', defaults)
const sizeIndex = ref(sizes.indexOf(sizes.includes(stored.meters) ? stored.meters : defaults.meters))
const meters = computed(() => sizes[sizeIndex.value])
const opacity = ref(
  Number.isInteger(stored.opacity) && stored.opacity >= 5 && stored.opacity <= 100
    ? stored.opacity
    : defaults.opacity,
)
const connect = ref(stored.connect === true)
function resetStyle() {
  sizeIndex.value = sizes.indexOf(defaults.meters)
  opacity.value = defaults.opacity
  connect.value = defaults.connect
}
function closeOutside(e: Event) {
  if (settingsOpen.value && !(e.target as Element).closest('.dot-settings, .style-toggle'))
    settingsOpen.value = false
}
watch(
  () => props.cursor,
  (r) => {
    const m = detail.value
    if (m && (m.added || m.index !== original.value.starts[r.segment] + r.idx)) detail.value = undefined
  },
)
const original = computed(() => project(props.original, false))
const layers = computed(() => {
  const visible: Layer[] = []
  if (showAdded.value && props.addedCount) visible.push(props.output)
  if (showOriginal.value) visible.push(original.value)
  return visible
})
let points: ReturnType<typeof symbols> | undefined
const maxScale = 1600000
const view = ref<View>({ x: 0, y: 0, s: 10, w: 1, h: 1 })
const ports = computed(() => endpoints(props.original).map((p) => airport(p, world.value)))
const startEnd = computed(() => endpoints(props.original))
const codes = computed(() => ports.value.map((a, i) => a?.code ?? (i ? '终点' : '起点')))
watch(ports, () => emit('names', ports.value[0]?.title || '起点', ports.value[1]?.title || '终点'), {
  immediate: true,
})
function fit(points?: Point[]) {
  if (!host.value) return
  const w = host.value.clientWidth,
    h = host.value.clientHeight
  if (!w || !h) return
  let left = Infinity,
    right = -Infinity,
    top = Infinity,
    bottom = -Infinity,
    last = 0
  for (const group of points ? [points] : props.original)
    for (const p of group) {
      const x = left === Infinity ? p.lon : wrap(p.lon, last),
        y = yAt(p.lat)
      last = x
      left = Math.min(x, left)
      right = Math.max(x, right)
      top = Math.min(y, top)
      bottom = Math.max(y, bottom)
    }
  const pad = w < 520 ? 60 : Math.min(128, w * 0.14)
  const s = Math.min(
    (w - pad * 2) / Math.max(0.01, right - left),
    Math.max(50, h - (w < 520 ? 132 : 148)) / Math.max(0.01, bottom - top),
    points ? 5000 : 1100,
  )
  const scale = Math.max(s, w / 415)
  view.value = { w, h, x: (left + right) / 2, y: (top + bottom) / 2 - 19 / scale, s: scale }
}
defineExpose({ fit })
const ruler = computed(() => {
  const m = (111.195 * Math.cos(latAt(view.value.y) * RAD)) / view.value.s
  const km =
    [
      0.001, 0.002, 0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500, 1000,
      2000, 5000,
    ]
      .filter((k) => k / m < 82)
      .at(-1) || 0.01
  return { w: Math.max(1, km / m), text: km < 1 ? Math.round(km * 1000) + ' m' : km + ' km' }
})
const plane = computed(() => {
  const r = props.cursor,
    seg = props.original[r.segment],
    v = view.value
  const [x, y] = xy(r.p, v),
    a = seg?.[r.idx - 1] || r.p,
    b = seg?.[r.idx + 1] || r.p
  const angle = Math.atan2(yAt(b.lat) - yAt(a.lat), wrap(b.lon, a.lon) - a.lon) / RAD + 90
  return { x, y, angle, show: x >= 0 && x <= v.w && y >= 0 && y <= v.h && seg?.length > 1 }
})
// Keep a margin of already drawn map around the viewport. Gestures move all
// layers together on the compositor. Repaint when leaving the cached area or
// when zoom settles, so labels and symbols return to their native resolution.
let frame = 0,
  settle = 0,
  symbolsDirty = false
let cached: View | undefined
let completeTrace: View | undefined
function queue(refresh = true) {
  if (refresh) cached = completeTrace = undefined
  if (!frame)
    frame = requestAnimationFrame(() => {
      frame = 0
      paint()
    })
}
function paint() {
  if (!scene.value || !line.value || !traces.value) return
  const v = view.value
  const ratio = cached ? v.s / cached.s : 1
  const dx = cached ? (cached.x - v.x) * v.s : 0
  const dy = cached ? (cached.y - v.y) * v.s : 0
  if (
    !cached ||
    ratio > 2 ||
    (dx !== 0 && Math.abs(dx) + v.w / 2 >= 180 * v.s) ||
    Math.abs(dx) + v.w / 2 > (cached.w * ratio) / 2 ||
    Math.abs(dy) + v.h / 2 > (cached.h * ratio) / 2
  ) {
    const padX = Math.min(300, Math.ceil(v.w * 0.28)),
      padY = Math.min(215, Math.ceil(v.h * 0.28))
    // During a zoom-out gesture, fetch a wider area before hitting the next
    // edge. A short idle pass restores pixel-perfect type and marker sizes.
    const extra = cached && ratio < 1 && ratio > 0.4 && v.s > v.w / 180 ? 1.35 : 1
    cached = { ...v, s: v.s / extra, w: v.w + 2 * padX, h: v.h + 2 * padY }
    Object.assign(scene.value.style, {
      inset: `-${padY}px -${padX}px`,
      transform: extra === 1 ? 'none' : `scale(${extra})`,
    })
    paintBase(cached, padX, padY)
    // A complete trace can be moved independently across successive basemaps.
    // Reproject when the zoom changes or a different world copy can enter view.
    if (
      completeTrace &&
      completeTrace.s === cached.s &&
      Math.abs(completeTrace.x - cached.x) + completeTrace.w / (2 * cached.s) < 180
    ) {
      const tx = (completeTrace.x - cached.x) * cached.s,
        ty = (completeTrace.y - cached.y) * cached.s
      traces.value.style.transform = `translate3d(${tx}px,${ty}px,0)`
    } else {
      traces.value.style.transform = 'none'
      completeTrace = paintTrace(cached) ? cached : undefined
      symbolsDirty = true
    }
  } else {
    scene.value.style.transform = `translate3d(${dx}px,${dy}px,0) scale(${ratio})`
  }
  if (symbolsDirty) {
    points?.paint(layers.value, completeTrace ?? cached, palette.value)
    symbolsDirty = false
  }
  paintEndpoints(v)
}
const palette = computed(() => ({
  ink: props.dark ? '#f7f8f9' : '#101315',
  paper: props.dark ? '#141618' : '#ffffff',
  red: addedColor.value,
  meters: meters.value,
  opacity: opacity.value / 100,
}))
function paintBase(v: View, padX: number, padY: number) {
  const { s, w, h } = v
  const ctx = context(base.value!, w, h)
  const blocked: [number, number, number, number][] = startEnd.value.map((p) => {
    const [x, y] = xy(p, v)
    return [x - 38, y - 47, x + 38, y + 47]
  })
  blocked.push(
    [w - padX - 65, h - padY - 235, w - padX, h - padY],
    [padX, h - padY - 50, padX + 110, h - padY],
    [w - padX - 120, h - padY - 36, w - padX, h - padY],
  )
  blocked.push([padX, padY, padX + (props.demo ? 370 : 260), padY + 64])
  // Reserve the viewport edges as well as the overscan edges for place names.
  for (const x of [padX, w - padX]) blocked.push([x - 1, 0, x + 1, h])
  for (const y of [padY, h - padY]) blocked.push([0, y - 1, w, y + 1])
  // Only the label exclusion boxes are spaced out. Every track vertex and
  // marker below uses the full projection buffers.
  const source = original.value
  let lx = Infinity,
    ly = Infinity
  for (let i = 0; i < source.x.length && blocked.length < 600; i++) {
    const x = (wrap(source.x[i], v.x) - v.x) * s + w / 2,
      y = (source.y[i] - v.y) * s + h / 2
    if (x < 0 || y < 0 || x > w || y > h || (x - lx) ** 2 + (y - ly) ** 2 < 81) continue
    blocked.push([x - 5, y - 6, x + 5, y + 6])
    lx = x
    ly = y
  }
  if (world.value) basemap(ctx, v, world.value, props.dark, blocked)
}
function paintTrace(v: View) {
  const { s, w, h } = v
  const { ink, meters } = palette.value
  const ctx = context(pathCanvas.value!, w, h)
  let complete = fitsLayer(original.value, v, meters) && fitsLayer(props.output, v, meters)
  if (!connect.value) return complete
  ctx.globalAlpha = 0.45
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  function path(layer: Layer) {
    ctx.beginPath()
    for (let seg = 1; seg < layer.starts.length; seg++) {
      const start = layer.starts[seg - 1],
        end = layer.starts[seg]
      let before = 0,
        previousY = 0
      for (let i = start; i < end; i++) {
        const x = (wrap(layer.x[i], v.x) - v.x) * s + w / 2,
          y = (layer.y[i] - v.y) * s + h / 2
        if (x < 7 || y < 7 || x > w - 7 || y > h - 7) complete = false
        if (i === start) ctx.moveTo(x, y)
        else if (Math.abs(x - before) > 180 * s) {
          const shift = x > before ? 360 * s : -360 * s
          ctx.lineTo(x - shift, y)
          ctx.moveTo(before + shift, previousY)
          ctx.lineTo(x, y)
        } else if (
          (x < -5 && before < -5) ||
          (x > w + 5 && before > w + 5) ||
          (y < -5 && previousY < -5) ||
          (y > h + 5 && previousY > h + 5)
        ) {
          ctx.moveTo(x, y)
        } else ctx.lineTo(x, y)
        before = x
        previousY = y
      }
    }
  }
  if (props.even && showOriginal.value) {
    path(original.value)
    ctx.strokeStyle = props.dark ? '#b1bac1' : '#737e88'
    ctx.lineWidth = 1
    ctx.setLineDash([5, 5])
    ctx.stroke()
    ctx.setLineDash([])
  }
  path(props.output)
  ctx.strokeStyle = ink
  ctx.lineWidth = 0.85
  ctx.stroke()
  return complete
}
function paintEndpoints(v: View) {
  const { w, h } = v,
    ctx = context(line.value!, w, h)
  const { ink, paper } = palette.value
  const ends = startEnd.value.map((p) => xy(p, v))
  const close = Math.hypot(ends[1][0] - ends[0][0], ends[1][1] - ends[0][1]) < 56
  ends.forEach(([x, y], i) => {
    if (x < 0 || x > w || y < 0 || y > h || (close && i === 1)) return
    ctx.beginPath()
    ctx.arc(x, y, 7.5, 0, Math.PI * 2)
    ctx.fillStyle = ink
    ctx.fill()
    ctx.lineWidth = 2
    ctx.strokeStyle = paper
    ctx.stroke()
    ctx.beginPath()
    ctx.arc(x, y, 3, 0, Math.PI * 2)
    ctx.fillStyle = paper
    ctx.fill()
    const text = close ? '起降点' : codes.value[i],
      ty = y + (y < h / 2 ? -23 : 26)
    ctx.font = 'bold ' + (w < 500 ? 15 : 18) + 'px Arial, sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.lineWidth = 4
    ctx.strokeStyle = paper
    ctx.strokeText(text, x, ty)
    ctx.fillStyle = ink
    ctx.fillText(text, x, ty)
  })
}
// Place the closest interpolated point to the chart cursor in context.
function inspectAdded() {
  const v = view.value
  const [x, y] = xy(props.cursor.p, v)
  const target = nearest([props.output], v, x, y)
  if (!target) return
  const i = target.index
  showOriginal.value = showAdded.value = true
  view.value = {
    ...v,
    x: props.output.x[i],
    y: props.output.y[i],
    s: Math.min(
      maxScale,
      Math.max(v.s, 24 / Math.max(props.output.gap[i], dotDiameter(props.output.y[i], meters.value, 1))),
    ),
  }
}
function zoom(ratio: number, px = view.value.w / 2, py = view.value.h / 2, dx = 0, dy = 0) {
  const v = view.value,
    scale = Math.min(maxScale, Math.max(v.w / 415, v.s * ratio))
  view.value = {
    ...v,
    s: scale,
    x: v.x + (px - v.w / 2) * (1 / v.s - 1 / scale) - dx / v.s,
    y: Math.max(-105, Math.min(105, v.y + (py - v.h / 2) * (1 / v.s - 1 / scale) - dy / v.s)),
  }
}
function wheel(e: WheelEvent) {
  zoom(Math.exp(Math.min(0.6, Math.max(-0.6, -e.deltaY * 0.002))), e.offsetX, e.offsetY)
}
const active = new Map<number, number[]>()
let moved = false
function hit(e: PointerEvent) {
  const v = view.value
  const radius = dotDiameter(v.y + (e.offsetY - v.h / 2) / v.s, meters.value, v.s) / 2
  return nearest(
    layers.value,
    v,
    e.offsetX,
    e.offsetY,
    Math.max(radius, e.pointerType === 'touch' ? 16 : 8),
  )
}
const detailTime = computed(() => {
  const p = detail.value
  if (!p) return ''
  // Use the same source clock as the profile even after changing the export date.
  const shift = p.added ? props.output.time[0] - props.original[0][0].us : 0
  return clock(p.us - shift)
})
function leave(e: PointerEvent) {
  if (e.pointerType === 'mouse') detail.value = undefined
}
function down(e: PointerEvent) {
  if (e.button !== 0) return
  ;(e.target as Element).setPointerCapture(e.pointerId)
  active.set(e.pointerId, [e.clientX, e.clientY])
  moved = active.size > 1
}
function move(e: PointerEvent) {
  const prev = active.get(e.pointerId)
  if (!prev) {
    if (e.pointerType === 'mouse') detail.value = hit(e)
    return
  }
  const [x, y] = prev,
    dx = e.clientX - x,
    dy = e.clientY - y
  if (!moved && Math.hypot(dx, dy) < 3) return
  moved = true
  if (active.size === 2) {
    const other = [...active.entries()].find(([key]) => key !== e.pointerId)![1]
    const d = Math.hypot(other[0] - x, other[1] - y)
    // Preserve the map position under the midpoint as both fingers move.
    if (d > 1)
      zoom(
        Math.hypot(other[0] - e.clientX, other[1] - e.clientY) / d,
        e.offsetX + (other[0] - e.clientX) / 2,
        e.offsetY + (other[1] - e.clientY) / 2,
        dx / 2,
        dy / 2,
      )
  } else {
    const v = view.value
    view.value = { ...v, x: v.x - dx / v.s, y: Math.min(105, Math.max(-105, v.y - dy / v.s)) }
  }
  active.set(e.pointerId, [e.clientX, e.clientY])
}
function up(e: PointerEvent) {
  if (!active.delete(e.pointerId) || moved || e.type === 'pointercancel') return
  const marker = hit(e)
  detail.value = marker
  if (marker) {
    if (!marker.added) emit('locate', marker.index)
    return
  }
  const closest = nearest([original.value], view.value, e.offsetX, e.offsetY)
  if (closest) emit('locate', closest.index)
}
let observer: ResizeObserver
onMounted(() => {
  document.addEventListener('pointerdown', closeOutside)
  document.addEventListener('focusin', closeOutside)
  points = symbols(symbolsHost.value!, () => queue())
  observer = new ResizeObserver(() => {
    if (host.value?.clientWidth === view.value.w && host.value.clientHeight === view.value.h) return
    cached = completeTrace = undefined
    fit()
  })
  observer.observe(host.value!)
  getAtlas()
    .then((atlas) => {
      world.value = atlas
      queue()
    })
    .catch(() => (failed.value = true))
  fit()
})
onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', closeOutside)
  document.removeEventListener('focusin', closeOutside)
  observer.disconnect()
  points?.dispose()
  clearTimeout(settle)
  cancelAnimationFrame(frame)
})
watch(view, () => {
  detail.value = undefined
  queue(false)
  clearTimeout(settle)
  settle = window.setTimeout(() => {
    if (cached && cached.s !== view.value.s) queue()
  }, 110)
})
watch([() => props.dark, world, () => props.output], () => {
  detail.value = undefined
  queue()
})
watch([meters, opacity, connect], ([meters, opacity, connect], [oldMeters, , oldConnect]) => {
  store('dots', { meters, opacity, connect })
  symbolsDirty = true
  // Re-evaluate the cache margin after a size change. Opacity only touches the dots.
  queue(meters !== oldMeters || connect !== oldConnect)
})
watch([showOriginal, showAdded], ([visible], [previous]) => {
  detail.value = undefined
  symbolsDirty = true
  queue(connect.value && props.even && visible !== previous)
})
</script>
<template>
  <section
    class="map"
    ref="host"
    @keydown.esc="settingsOpen = false"
    aria-label="航线地图"
    :style="{ '--added': addedColor }"
  >
    <div class="scene" ref="scene">
      <canvas ref="base"></canvas>
      <div class="traces" ref="traces">
        <canvas ref="pathCanvas"></canvas>
        <div class="symbols" ref="symbolsHost"></div>
      </div>
    </div>
    <canvas
      ref="line"
      class="draw"
      :class="{ inspecting: detail }"
      @pointerdown="down"
      @pointermove="move"
      @pointerup="up"
      @pointercancel="up"
      @pointerleave="leave"
      @dblclick="zoom(1.7, $event.offsetX, $event.offsetY)"
      @wheel.prevent="wheel"
    ></canvas>
    <svg
      v-if="plane.show && (!detail || Math.hypot(plane.x - detail.x, plane.y - detail.y) > 25)"
      class="aircraft"
      :style="{
        left: plane.x + 'px',
        top: plane.y + 'px',
        transform: 'translate(-50%,-50%) rotate(' + plane.angle + 'deg)',
      }"
      viewBox="-20 -20 40 40"
      aria-hidden="true"
    >
      <path
        d="M0-18 Q2.3-18 2.4-11 L2.5-5 L16 4 V7 L2.3 3 L1.7 12 L6 15.6 V17.7 L0 16.4 L-6 17.7 V15.6 L-1.7 12 L-2.3 3 L-16 7 V4 L-2.5-5 L-2.4-11 Q-2.3-18 0-18Z"
      />
    </svg>
    <div class="legend" role="group" aria-label="航点图层">
      <span v-if="demo" class="map-tag">
        <b>SQ833</b>
        示例
      </span>
      <button
        :aria-pressed="showOriginal"
        title="显示或隐藏原始点"
        @click="showOriginal = !showOriginal"
      >
        <i class="dot"></i>
        原始点
        <b>{{ fmt(originalCount) }}</b>
      </button>
      <button
        :aria-pressed="showAdded && !!addedCount"
        :disabled="!addedCount"
        :title="'显示或隐藏' + addedLabel"
        @click="showAdded = !showAdded"
      >
        <i class="dot added-dot"></i>
        {{ addedLabel }}
        <b>{{ fmt(addedCount) }}</b>
      </button>
    </div>
    <span
      v-if="detail"
      class="point-ring"
      :style="{
        left: detail.x + 'px',
        top: detail.y + 'px',
        borderColor: detail.added ? addedColor : undefined,
      }"
    ></span>
    <div
      v-if="detail"
      class="point-info"
      :class="{ below: detail.y < 135 }"
      :style="{
        left: Math.max(78, Math.min(detail.x, view.w - 78)) + 'px',
        top: Math.max(8, Math.min(detail.y, view.h - 8)) + 'px',
      }"
    >
      <strong>
        <i :class="detail.added ? 'dot added-dot' : 'dot'"></i>
        {{ detail.added ? addedLabel + ' · 估算' : '原始点' }}
      </strong>
      <span>
        {{ detailTime }}
        <template v-if="detail.ele !== null">· {{ fmt(detail.ele) }} m</template>
      </span>
    </div>
    <div v-if="failed" class="map-warning">离线底图未加载，仍可转换</div>
    <div class="map-controls">
      <button aria-label="放大地图" title="放大" @click="zoom(1.6)"><Plus /></button>
      <button aria-label="缩小地图" title="缩小" @click="zoom(1 / 1.6)"><Minus /></button>
      <button aria-label="适配航线" title="适配航线" @click="fit()"><Scan /></button>
      <button
        v-if="addedCount"
        :aria-label="'放大查看' + addedLabel"
        :title="'放大查看飞机附近的' + addedLabel"
        @click="inspectAdded"
      >
        <ScanSearch />
      </button>
      <button
        aria-label="航点样式"
        title="航点样式"
        class="style-toggle"
        :aria-expanded="settingsOpen"
        aria-controls="dot-settings"
        @click="settingsOpen = !settingsOpen"
      >
        <SlidersHorizontal />
      </button>
    </div>
    <div v-show="settingsOpen" class="dot-settings" id="dot-settings" role="group" aria-label="航点样式">
      <div>
        <strong>航点样式</strong>
        <button @click="resetStyle">恢复默认</button>
      </div>
      <label>
        <span>
          点径
          <output>约 {{ fmt(meters) }} m</output>
        </span>
        <input
          v-model.number="sizeIndex"
          type="range"
          min="0"
          :max="sizes.length - 1"
          aria-label="点径"
          :aria-valuetext="meters + ' 米'"
        />
      </label>
      <label>
        <span>
          不透明度
          <output>{{ opacity }}%</output>
        </span>
        <input
          v-model.number="opacity"
          type="range"
          min="5"
          max="100"
          step="5"
          aria-label="不透明度"
          :aria-valuetext="opacity + '%'"
        />
      </label>
      <label>
        <input v-model="connect" type="checkbox" />
        连接航点
      </label>
    </div>
    <div class="ruler" :style="{ width: ruler.w + 'px' }">{{ ruler.text }}</div>
    <span class="attribution">Natural Earth</span>
  </section>
</template>
