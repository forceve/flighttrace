<script setup lang="ts">
import { computed, watch, onMounted, onBeforeUnmount, ref } from 'vue'
import { clock, type Track } from './track'
import { fmt, context, type Reading } from './display'
const props = defineProps<{
  rows: Reading[]
  index: number
  dark: boolean
  original: Track
  split: boolean
}>()
const emit = defineEmits<{ scrub: [i: number] }>()
const speed = ref(false)
const stage = ref<HTMLDivElement>(),
  chart = ref<HTMLCanvasElement>()
const value = (r: Reading) => (speed.value ? r.speed : r.p.ele)
const unit = computed(() => (speed.value ? 'km/h' : 'm'))
const current = computed(() => props.rows[props.index])
const empty = computed(() => props.rows.every((row) => value(row) === null))
const size = ref({ width: 1, height: 1 })
const bounds = computed(() => {
  let min = 0,
    max = 0,
    from = Infinity,
    to = -Infinity
  for (const r of props.rows) {
    const n = value(r)
    if (n !== null) {
      min = Math.min(min, n)
      max = Math.max(max, n)
    }
    from = Math.min(from, r.p.us)
    to = Math.max(to, r.p.us)
  }
  const delta = Math.max(1, (max - min) / 2),
    order = 10 ** Math.floor(Math.log10(delta))
  const step = Math.ceil(delta / order) * order
  const lo = Math.floor(min / step) * step,
    hi = Math.ceil(max / step) * step || step
  return { from, to, span: Math.max(1, to - from), lo, hi }
})
function x(us: number) {
  return 48 + ((size.value.width - 64) * (us - bounds.value.from)) / bounds.value.span
}
function y(n: number) {
  const { hi, lo } = bounds.value
  return 10 + (size.value.height - 36) * (1 - (n - lo) / (hi - lo))
}
const marker = computed(() => ({
  left: x(current.value.p.us) + 'px',
  top: y(value(current.value) ?? 0) + 'px',
}))
let ro: ResizeObserver
function render() {
  if (!chart.value) return
  const { width: w, height: h } = size.value,
    ctx = context(chart.value, w, h)
  const { lo, hi, from, span } = bounds.value
  const muted = props.dark ? '#a2a4a6' : '#74787a',
    ink = props.dark ? '#eceeed' : '#141618'
  ctx.font = '11px "SFMono-Regular", Consolas, monospace'
  ctx.textBaseline = 'middle'
  for (const val of [lo, (hi + lo) / 2, hi]) {
    const level = y(val)
    ctx.textAlign = 'right'
    ctx.fillStyle = muted
    ctx.fillText(fmt(val), 40, level)
    ctx.strokeStyle = props.dark ? '#33373b' : '#e4e6e7'
    ctx.setLineDash(val === lo ? [] : [3, 4])
    ctx.beginPath()
    ctx.moveTo(48, level)
    ctx.lineTo(w - 16, level)
    ctx.stroke()
  }
  const ticks = Math.max(1, Math.min(props.rows.length - 1, Math.floor((w - 64) / 112)))
  ctx.setLineDash([])
  for (let i = 0; i <= ticks; i++) {
    if (i && span === 1) break
    ctx.textAlign = i === 0 ? 'left' : i === ticks ? 'right' : 'center'
    const stamp = Math.round(from + (span * i) / ticks)
    ctx.fillText(clock(stamp).slice(0, span < 600e6 ? 8 : 5), x(stamp), h - 9)
  }
  const shade = ctx.createLinearGradient(0, 0, 0, h - 20)
  shade.addColorStop(0, props.dark ? '#ffffff26' : '#161d2220')
  shade.addColorStop(1, props.dark ? '#ffffff03' : '#161d2203')
  ctx.lineJoin = 'round'
  ctx.lineWidth = 1.6
  ctx.strokeStyle = ink
  ctx.fillStyle = shade
  let first = 0,
    last = 0,
    active = false,
    prev: Reading | undefined
  function end() {
    if (!active) return
    ctx.stroke()
    ctx.lineTo(last, y(lo))
    ctx.lineTo(first, y(lo))
    ctx.closePath()
    ctx.fill()
    active = false
  }
  for (const r of props.rows) {
    const n = value(r)
    if (
      n === null ||
      (prev && (prev.segment !== r.segment || (props.split && r.p.us - prev.p.us > 1800e6)))
    )
      end()
    if (n !== null) {
      last = x(r.p.us)
      if (!active) {
        ctx.beginPath()
        first = last
        ctx.moveTo(last, y(n))
        active = true
      } else ctx.lineTo(last, y(n))
    }
    prev = r
  }
  end()
}
// Timestamps are ordered within each segment. Multiple folders can overlap.
const byTime = computed(() => {
  if (props.original.length === 1) return
  const indices = Uint32Array.from(props.rows, (_, i) => i)
  indices.sort((a, b) => props.rows[a].p.us - props.rows[b].p.us)
  return indices
})
function inspect(e: PointerEvent) {
  const at = e.clientX - stage.value!.getBoundingClientRect().left
  const ids = byTime.value
  const position = (n: number) => x(props.rows[ids?.[n] ?? n].p.us)
  let lo = 0,
    hi = props.rows.length - 1
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (position(mid) < at) lo = mid + 1
    else hi = mid
  }
  if (lo > 0 && at - position(lo - 1) <= position(lo) - at) lo--
  emit('scrub', ids?.[lo] ?? lo)
}
function key(e: KeyboardEvent) {
  if (['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(e.key)) {
    e.preventDefault()
    emit(
      'scrub',
      e.key === 'Home'
        ? 0
        : e.key === 'End'
          ? props.rows.length - 1
          : Math.max(
              0,
              Math.min(props.rows.length - 1, props.index + (e.key === 'ArrowRight' ? 1 : -1)),
            ),
    )
  }
}
onMounted(() => {
  ro = new ResizeObserver(() => {
    size.value = { width: stage.value!.clientWidth, height: stage.value!.clientHeight }
  })
  ro.observe(stage.value!)
})
onBeforeUnmount(() => ro.disconnect())
watch([size, speed, () => props.rows, () => props.dark, () => props.split], render)
</script>
<template>
  <section class="profile" aria-label="原始轨迹曲线">
    <div class="profile-head">
      <div class="chart-tabs">
        <button :aria-pressed="!speed" @click="speed = false">高度</button>
        <button :aria-pressed="speed" @click="speed = true">地速</button>
      </div>
      <div class="reading">
        <span>
          {{ clock(current.p.us) }}
          <small>UTC+8</small>
        </span>
        <b>{{ value(current) === null ? '—' : fmt(value(current)!) }} {{ unit }}</b>
      </div>
    </div>
    <div
      ref="stage"
      class="chart"
      role="slider"
      tabindex="0"
      :aria-label="speed ? '估算地速' : '飞行高度'"
      :aria-valuemin="1"
      :aria-valuemax="rows.length"
      :aria-valuenow="index + 1"
      :aria-valuetext="clock(current.p.us) + ' ' + (value(current) ?? '无数据') + unit"
      @keydown="key"
      @pointermove="inspect"
      @pointerdown="inspect"
    >
      <canvas ref="chart"></canvas>
      <div class="empty-chart" v-if="empty">这一航段没有{{ speed ? '地速' : '高度' }}数据</div>
      <template v-else>
        <div class="hairline" :style="{ left: marker.left }"></div>
        <div v-if="value(current) !== null" class="chart-point" :style="marker"></div>
      </template>
    </div>
  </section>
</template>
