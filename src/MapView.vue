<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, ref, watch, shallowRef } from 'vue'
import { Plus, Minus, Scan, Layers2 } from 'lucide-vue-next'
import { airport, basemap, getAtlas, latAt, wrap, yAt, xy, type Atlas, type View } from './atlas'
import { RAD, type Point, type Track } from './track'
import { context, endpoints, type Reading } from './display'
const props = defineProps<{
  original: Track
  output: Track
  cursor: Reading
  dark: boolean
  demo: boolean
}>()
const emit = defineEmits<{
  locate: [segment: number, index: number]
  names: [start: string, end: string]
}>()
const host = ref<HTMLElement>(),
  base = ref<HTMLCanvasElement>(),
  line = ref<HTMLCanvasElement>()
const world = shallowRef<Atlas>(),
  failed = ref(false),
  compare = ref(false)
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
    Math.max(50, h - (w < 520 ? 144 : 175)) / Math.max(0.01, bottom - top),
    points ? 5000 : 1100,
  )
  view.value = { w, h, x: (left + right) / 2, y: (top + bottom) / 2, s: Math.max(s, w / 415) }
}
defineExpose({ fit })
const ruler = computed(() => {
  const m = (111.195 * Math.cos(latAt(view.value.y) * RAD)) / view.value.s
  const km =
    [0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000]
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
let frame = 0,
  needBase = true
function queue(background = true) {
  needBase ||= background
  if (!frame)
    frame = requestAnimationFrame(() => {
      frame = 0
      paint(needBase)
      needBase = false
    })
}
function paint(background: boolean) {
  if (!base.value || !line.value) return
  const v = view.value,
    { s, w, h } = v
  const ink = props.dark ? '#f7f8f9' : '#101315',
    paper = props.dark ? '#141618' : '#ffffff'
  const ends = startEnd.value.map((p) => xy(p, v)),
    close = Math.hypot(ends[1][0] - ends[0][0], ends[1][1] - ends[0][1]) < 56
  if (background) {
    const ctx = context(base.value, w, h)
    const blocked: [number, number, number, number][] = ends.map(([x, y]) => [
      x - 38,
      y - 47,
      x + 38,
      y + 47,
    ])
    blocked.push([w - 65, h - 203, w, h], [0, h - 50, 110, h], [w - 120, h - 36, w, h])
    if (props.demo) blocked.push([0, 0, 110, 58])
    for (const group of props.original) {
      let last: number[] | undefined
      for (const p of group) {
        const [x, y] = xy(p, v)
        if (last && Math.hypot(x - last[0], y - last[1]) < 9) continue
        if (x >= 0 && x <= w && y >= 0 && y <= h && blocked.length < 600)
          blocked.push([x - 5, y - 6, x + 5, y + 6])
        last = [x, y]
      }
    }
    if (world.value) basemap(ctx, v, world.value, props.dark, blocked)
  }
  const ctx = context(line.value, w, h)
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  function draw(track: Track, color: string, width: number, dash = false) {
    ctx.beginPath()
    for (const group of track) {
      let before: number | undefined,
        previousY = 0
      for (const p of group) {
        const [x, y] = xy(p, v)
        if (before === undefined) ctx.moveTo(x, y)
        else if (Math.abs(x - before) > 180 * s) {
          const shift = x > before ? 360 * s : -360 * s
          ctx.lineTo(x - shift, y)
          ctx.moveTo(before + shift, previousY)
          ctx.lineTo(x, y)
        } else ctx.lineTo(x, y)
        before = x
        previousY = y
      }
    }
    ctx.strokeStyle = color
    ctx.lineWidth = width
    ctx.setLineDash(dash ? [5, 5] : [])
    ctx.stroke()
    ctx.setLineDash([])
  }
  if (compare.value) draw(props.original, props.dark ? '#b1bac1' : '#737e88', 2.4, true)
  draw(props.output, paper, 5)
  draw(props.output, ink, 2.55)
  if (compare.value) {
    function dots(track: Track, added: boolean) {
      for (const group of track) {
        let lx = -100,
          ly = -100
        for (const p of group) {
          if (Boolean(p.added) !== added) continue
          const [x, y] = xy(p, v)
          if (x < 0 || x > w || y < 0 || y > h || Math.hypot(lx - x, ly - y) < (added ? 9 : 12)) continue
          lx = x
          ly = y
          ctx.beginPath()
          if (added) ctx.rect(x - 2.1, y - 2.1, 4.2, 4.2)
          else ctx.arc(x, y, 3.4, 0, Math.PI * 2)
          ctx.fillStyle = added ? ink : paper
          ctx.fill()
          ctx.strokeStyle = added ? paper : ink
          ctx.lineWidth = 1.35
          ctx.stroke()
        }
      }
    }
    dots(props.output, true)
    dots(props.original, false)
  }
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
function zoom(ratio: number, px = view.value.w / 2, py = view.value.h / 2) {
  const v = view.value,
    scale = Math.min(18000, Math.max(v.w / 415, v.s * ratio))
  view.value = {
    ...v,
    s: scale,
    x: v.x + (px - v.w / 2) * (1 / v.s - 1 / scale),
    y: Math.max(-105, Math.min(105, v.y + (py - v.h / 2) * (1 / v.s - 1 / scale))),
  }
}
function wheel(e: WheelEvent) {
  zoom(Math.exp(Math.min(0.6, Math.max(-0.6, -e.deltaY * 0.002))), e.offsetX, e.offsetY)
}
const active = new Map<number, number[]>()
let moved = false
function down(e: PointerEvent) {
  if (e.button !== 0) return
  ;(e.target as Element).setPointerCapture(e.pointerId)
  active.set(e.pointerId, [e.clientX, e.clientY])
  moved = active.size > 1
}
function move(e: PointerEvent) {
  const prev = active.get(e.pointerId)
  if (!prev) return
  const [x, y] = prev,
    dx = e.clientX - x,
    dy = e.clientY - y
  if (!moved && Math.hypot(dx, dy) < 3) return
  moved = true
  if (active.size === 2) {
    const other = [...active.entries()].find(([key]) => key !== e.pointerId)![1]
    const d = Math.hypot(other[0] - x, other[1] - y)
    if (d > 1)
      zoom(
        Math.hypot(other[0] - e.clientX, other[1] - e.clientY) / d,
        e.offsetX - dx / 2,
        e.offsetY - dy / 2,
      )
  } else {
    const v = view.value
    view.value = { ...v, x: v.x - dx / v.s, y: Math.min(105, Math.max(-105, v.y - dy / v.s)) }
  }
  active.set(e.pointerId, [e.clientX, e.clientY])
}
function up(e: PointerEvent) {
  if (!active.delete(e.pointerId) || moved || e.type === 'pointercancel') return
  let best = Infinity,
    seg = 0,
    idx = 0
  props.original.forEach((group, i) =>
    group.forEach((p, j) => {
      const [x, y] = xy(p, view.value),
        d = (x - e.offsetX) ** 2 + (y - e.offsetY) ** 2
      if (d < best) {
        best = d
        seg = i
        idx = j
      }
    }),
  )
  emit('locate', seg, idx)
}
let observer: ResizeObserver
onMounted(() => {
  observer = new ResizeObserver(() => fit())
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
  observer.disconnect()
  cancelAnimationFrame(frame)
})
watch([view, () => props.dark, world], () => queue())
watch(
  () => props.output,
  () => queue(false),
)
watch(compare, () => queue(false))
</script>
<template>
  <section class="map" ref="host" aria-label="航线地图">
    <canvas ref="base"></canvas>
    <canvas
      ref="line"
      class="draw"
      @pointerdown="down"
      @pointermove="move"
      @pointerup="up"
      @pointercancel="up"
      @dblclick="zoom(1.7, $event.offsetX, $event.offsetY)"
      @wheel.prevent="wheel"
    ></canvas>
    <svg
      v-if="plane.show"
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
    <div class="map-tag" v-if="demo">示例航线</div>
    <div v-if="failed" class="map-warning">离线底图未加载，仍可转换</div>
    <div class="map-controls">
      <button aria-label="放大地图" title="放大" @click="zoom(1.6)"><Plus /></button>
      <button aria-label="缩小地图" title="缩小" @click="zoom(1 / 1.6)"><Minus /></button>
      <button aria-label="适配航线" title="适配航线" @click="fit()"><Scan /></button>
      <button
        aria-label="对照原始航点"
        title="对照原始航点"
        :aria-pressed="compare"
        @click="compare = !compare"
      >
        <Layers2 />
      </button>
    </div>
    <div v-if="compare" class="legend">○ 原始点　▪ 估算点</div>
    <div class="ruler" :style="{ width: ruler.w + 'px' }">{{ ruler.text }}</div>
    <span class="attribution">Natural Earth</span>
  </section>
</template>
