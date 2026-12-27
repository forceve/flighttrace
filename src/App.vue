<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, toRaw, watch } from 'vue'
import {
  ArrowRight,
  ArrowUpFromLine,
  Check,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  CloudOff,
  Download,
  FileCheck2,
  FileUp,
  FolderArchive,
  HardDrive,
  LockKeyhole,
  Moon,
  RotateCcw,
  Save,
  SlidersHorizontal,
  Sun,
  Trash2,
  X,
} from 'lucide-vue-next'
import MapView from './MapView.vue'
import Profile from './Profile.vue'
import Processor from './worker?worker&inline'
import type { Reply, Result, Request } from './protocol'
import { initial, localDate, clock, type Options, type Notice } from './track'
import { duration, fmt, readings } from './display'
import { read, store, clean } from './prefs'

const picker = ref<HTMLInputElement>(),
  dialog = ref<HTMLDialogElement>(),
  settings = ref<HTMLDialogElement>(),
  presetDialog = ref<HTMLDialogElement>(),
  map = ref<InstanceType<typeof MapView>>()
const dark = ref(read('dark', window.matchMedia('(prefers-color-scheme:dark)').matches))
const offline = ref(location.protocol === 'file:'),
  isOnline = ref(navigator.onLine)
const demo = ref(true),
  drag = ref(false),
  busy = ref(false),
  loading = ref(false),
  exporting = ref(false),
  error = ref(''),
  flash = ref('')
const files = shallowRef<File[]>([]),
  active = ref(0),
  name = ref(''),
  names = ref<string[]>([])
const result = shallowRef<Result>(),
  rows = shallowRef<ReturnType<typeof readings>>([]),
  cursor = ref(0)
const modeList = [
  ['fill', '足迹展示'],
  ['raw', '原样转换'],
  ['even', '全程等距'],
] as const
const options = ref(clean(read('options', initial)))
const presets = ref(read<{ name: string; config: Options }[]>('presets', []))
const label = ref(''),
  key = ref(0),
  changed = ref(false),
  optOpen = ref(false),
  warnings = ref(false)
const activePreset = computed(
  () =>
    presets.value.find((t) => JSON.stringify(clean(t.config)) === JSON.stringify(clean(options.value)))
      ?.name ?? '',
)
const sourceDate = computed(() => (result.value ? localDate(result.value.original[0][0].us) : ''))
const invalid = computed(
  () =>
    options.value.mode !== 'raw' &&
    (!Number.isInteger(options.value.meters) ||
      options.value.meters < 0 ||
      options.value.meters > 10000000 ||
      !Number.isInteger(options.value.seconds) ||
      options.value.seconds < 0 ||
      options.value.seconds > 86400),
)
const title = computed(
  () =>
    name.value
      .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
      .trim()
      .replace(/\.gpx$/i, '') || 'flight',
)
const legend = computed(() => {
  const o = options.value
  if (o.mode === 'raw') return '保留全部原始点，不增加估算点。'
  if (o.mode === 'even') return '按累计里程取点，可能略过部分转弯。'
  return o.meters || o.seconds ? '保留原始点，仅在稀疏段补点。' : '当前未设置点距或时间上限。'
})
let seq = 0,
  timer = 0,
  toaster = 0,
  worker: Worker | undefined
function toast(s: string) {
  flash.value = s
  clearTimeout(toaster)
  toaster = window.setTimeout(() => (flash.value = ''), 3300)
}
function saveFile(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob),
    a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.append(a)
  a.click()
  a.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 30000)
}
function resetJob() {
  busy.value = false
  loading.value = false
  exporting.value = false
}
function initWorker() {
  worker?.terminate()
  worker = new Processor()
  worker.onmessage = ({ data: r }: MessageEvent<Reply>) => {
    if (r.seq !== seq) return
    const first = loading.value
    resetJob()
    if (r.type === 'error') {
      error.value = r.message
      return
    }
    if (r.type === 'file') {
      saveFile(r.blob, r.name)
      toast('已生成 ' + r.name)
      return
    }
    if (first || !result.value) {
      rows.value = readings(r.result.original)
      cursor.value = Math.floor((rows.value.length - 1) * (demo.value ? 0.31 : 0.5))
    }
    if (!first) store('options', clean(options.value))
    result.value = r.result
  }
  worker.onerror = () => {
    resetJob()
    error.value = '处理线程启动失败，请重新加载页面。'
  }
}
function send(data: Request) {
  busy.value = true
  error.value = ''
  worker!.postMessage(data)
}
function load(index: number) {
  clearTimeout(timer)
  options.value.date = ''
  changed.value = false
  warnings.value = false
  if (invalid.value) options.value = { ...initial }
  initWorker()
  loading.value = true
  result.value = undefined
  key.value++
  active.value = index
  const file = files.value[index] || null
  demo.value = !file
  names.value = ['起点', '终点']
  name.value = file ? file.name.replace(/\.(kml|kmz)$/i, '') : 'SQ833-PVG-SIN'
  send({ type: 'load', seq: ++seq, file, options: { ...toRaw(options.value) } })
}
function choose(list: FileList | null) {
  if (!list?.length) return
  if (list.length > 40) {
    error.value = '单次最多选择 40 个文件，请分批导入。'
    return
  }
  files.value = Array.from(list)
  load(0)
}
function reset() {
  files.value = []
  load(0)
}
function drop(e: DragEvent) {
  depth = 0
  drag.value = false
  choose(e.dataTransfer?.files || null)
}
function fileChange() {
  choose(picker.value?.files || null)
  if (picker.value) picker.value.value = ''
}
watch(
  options,
  () => {
    if (loading.value) return
    clearTimeout(timer)
    ++seq
    error.value = ''
    if (invalid.value) {
      busy.value = false
      return
    }
    busy.value = true
    timer = window.setTimeout(() => send({ type: 'update', seq, options: { ...options.value } }), 90)
  },
  { deep: true, flush: 'post' },
)
function download(batch = false) {
  if (busy.value || invalid.value) return
  exporting.value = true
  const o = { ...options.value }
  if (batch) send({ seq: ++seq, type: 'batch', files: files.value, options: o })
  else send({ seq: ++seq, type: 'export', title: title.value, options: o })
}
function locate(seg: number, index: number) {
  const i = rows.value.findIndex((x) => x.segment === seg && x.idx === index)
  if (i >= 0) cursor.value = i
}
function focus(n: Notice) {
  map.value?.fit([n.from, n.to])
  let best = Infinity
  rows.value.forEach((r, i) => {
    const x = Math.abs(r.p.us - n.from.us)
    if (x < best) {
      best = x
      cursor.value = i
    }
  })
}
function savePreset() {
  const val = label.value.trim()
  if (!val || invalid.value) return
  const updated = [
    ...presets.value.filter((x) => x.name !== val),
    { name: val, config: clean(options.value) },
  ]
  if (store('presets', updated)) {
    presets.value = updated
    label.value = ''
    presetDialog.value?.close()
    toast('预设已保存至本机')
  } else toast('浏览器未允许本地存储')
}
function applyPreset(o: Options) {
  options.value = { ...clean(o), date: options.value.date }
  presetDialog.value?.close()
}
function delPreset(i: number) {
  presets.value.splice(i, 1)
  store('presets', presets.value)
}
function changeDate(e: Event) {
  options.value.date = (e.target as HTMLInputElement).value
  changed.value = !!options.value.date
}
function restoreDate() {
  options.value.date = ''
  changed.value = false
}
function exportAll() {
  settings.value?.close()
  download(true)
}
function showDemo() {
  dialog.value?.close()
  reset()
}
function theme() {
  document.documentElement.dataset.theme = dark.value ? 'dark' : 'light'
  document
    .querySelector('meta[name=theme-color]')
    ?.setAttribute('content', dark.value ? '#161718' : '#ffffff')
}
watch(dark, () => {
  theme()
  store('dark', dark.value)
})
function online() {
  isOnline.value = navigator.onLine
}
let depth = 0
function enter(e: DragEvent) {
  if (e.dataTransfer?.types.includes('Files')) {
    depth++
    drag.value = true
  }
}
function leave() {
  if (--depth <= 0) {
    depth = 0
    drag.value = false
  }
}
onMounted(() => {
  theme()
  load(0)
  window.addEventListener('online', online)
  window.addEventListener('offline', online)
  if (import.meta.env.PROD && 'serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.ready.then(() => (offline.value = true)).catch(() => {})
    navigator.serviceWorker.register('./sw.js').catch(() => {})
  }
})
onBeforeUnmount(() => {
  worker?.terminate()
  clearTimeout(timer)
  clearTimeout(toaster)
  window.removeEventListener('online', online)
  window.removeEventListener('offline', online)
})
</script>
<template>
  <div
    class="shell"
    @dragenter.prevent="enter"
    @dragover.prevent
    @dragleave="leave"
    @drop.prevent="drop"
  >
    <header class="topbar">
      <div class="brand">
        <svg viewBox="0 0 36 36" class="brand-mark" aria-hidden="true">
          <path fill="currentColor" d="M1 14.5 35 1 21.5 35 17 20 29 7 14 17Z" />
          <path stroke="currentColor" stroke-width="3" d="m2 33 11-11" />
        </svg>
        FR24
        <ArrowRight />
        GPX
      </div>
      <div class="right-head">
        <span class="privacy">
          <LockKeyhole />
          本机处理
        </span>
        <span class="offline" :title="offline ? '网页和底图可离线使用' : '本机缓存就绪后可离线使用'">
          <CloudOff v-if="!isOnline" />
          <Check v-else-if="offline" />
          <HardDrive v-else />
          {{ !isOnline ? '当前离线' : offline ? '离线就绪' : '本地运行' }}
        </span>
        <span class="separator"></span>
        <button
          class="icon"
          :aria-label="dark ? '切换浅色' : '切换深色'"
          :title="dark ? '浅色模式' : '深色模式'"
          @click="dark = !dark"
        >
          <Sun v-if="dark" />
          <Moon v-else />
        </button>
        <button class="icon" aria-label="使用说明" title="使用说明" @click="dialog?.showModal()">
          <CircleHelp />
        </button>
        <button class="mobile-open" @click="picker?.click()">
          <FileUp />
          导入
        </button>
      </div>
    </header>
    <main>
      <div class="workspace" v-if="result && rows.length">
        <MapView
          ref="map"
          :key="key"
          :original="result.original"
          :output="result.output"
          :original-count="result.base.count"
          :added-count="result.stats.added"
          :even="options.mode === 'even'"
          :cursor="rows[cursor]"
          :demo="demo"
          :dark="dark"
          @locate="locate"
          @names="(s, e) => (names = [s, e])"
        />
        <Profile
          :original="result.original"
          :rows="rows"
          :index="cursor"
          :dark="dark"
          :split="options.split"
          @scrub="(i) => (cursor = i)"
        />
      </div>
      <div v-else class="empty">
        <FileUp />
        <strong>{{ loading ? '正在解析航迹…' : '选择飞行轨迹' }}</strong>
        <span v-if="error">{{ error }}</span>
        <button v-if="!loading" class="primary" @click="picker?.click()">选择其他文件</button>
        <button class="link" @click="reset">{{ loading ? '取消' : '返回示例' }}</button>
      </div>
      <aside class="side">
        <input type="file" hidden accept=".kml,.kmz" multiple ref="picker" @change="fileChange" />
        <div class="side-body">
          <button class="open" @click="picker?.click()">
            <ArrowUpFromLine v-if="demo" />
            <FileCheck2 v-else />
            <span>
              <b>{{ demo ? '选择 KML 文件' : files[active]?.name }}</b>
              <small>{{ demo ? '或拖放到此处 · 支持 KML / KMZ' : '点击更换文件' }}</small>
            </span>
          </button>
          <div v-if="files.length > 1" class="batch">
            <label>
              当前文件
              <select
                :value="active"
                aria-label="切换文件"
                @change="load(Number(($event.target as HTMLSelectElement).value))"
              >
                <option v-for="(file, i) in files" :key="i" :value="i">
                  {{ i + 1 }}. {{ file.name }}
                </option>
              </select>
            </label>
            <button class="link" :disabled="busy || invalid" @click="settings?.showModal()">
              <FolderArchive />
              批量导出 {{ files.length }} 个文件
            </button>
          </div>
          <div v-if="result" class="summary">
            <h1
              v-if="names[0] === '起点' && names[1] === '终点'"
              class="track-title"
              :title="files[active]?.name"
            >
              {{ files[active]?.name || '飞行航迹' }}
            </h1>
            <h1 v-else>
              <span :title="names[0]">{{ names[0] }}</span>
              <ArrowRight />
              <span :title="names[1]">{{ names[1] }}</span>
            </h1>
            <div class="stats">
              <span>{{ fmt(result.base.length / 1000) }} km</span>
              <i></i>
              <span>{{ duration(result.base.duration) }}</span>
              <i></i>
              <span>{{ fmt(result.base.count) }} 个原始点</span>
            </div>
            <div class="flags" v-if="result.skipped || result.assumedUTC || result.base.notices.length">
              <button @click="warnings = !warnings">
                <ChevronDown v-if="warnings" />
                <ChevronRight v-else />
                轨迹检查 · {{ result.base.gaps }} 个长间隔，{{ result.base.speeds }} 个速度异常
              </button>
              <div v-if="warnings" class="notices">
                <span v-if="result.skipped">跳过 {{ result.skipped }} 条缺时间或坐标的记录。</span>
                <span v-if="result.assumedUTC">无时区的记录按 UTC 处理。</span>
                <span v-if="result.base.gaps">
                  {{
                    options.split
                      ? '超过 30 分钟的间隔已分段。'
                      : '超过 30 分钟的空白会连线，实际航迹未知。可在高级设置中分段。'
                  }}
                </span>
                <button v-for="(n, i) in result.base.notices" :key="i" @click="focus(n)">
                  {{ clock(n.from.us) }}　{{
                    n.kind === 'gap' ? '间隔 ' + duration(n.value) : '地速 ' + fmt(n.value) + ' km/h'
                  }}
                  <ChevronRight />
                </button>
              </div>
            </div>
          </div>
          <fieldset :disabled="loading || exporting" class="controls">
            <div class="section-title">
              <h2>轨迹处理</h2>
              <button class="link" @click="presetDialog?.showModal()">
                <SlidersHorizontal />
                {{ activePreset || '预设' }}
              </button>
            </div>
            <div class="modes" role="group" aria-label="轨迹处理">
              <button
                v-for="[id, text] in modeList"
                :key="id"
                :aria-pressed="options.mode === id"
                @click="options.mode = id"
              >
                {{ text }}
              </button>
            </div>
            <p class="hint">{{ legend }}</p>
            <label class="row" v-if="options.mode !== 'raw'">
              <span>{{ options.mode === 'fill' ? '最大点距' : '采样间距' }}</span>
              <span class="measure">
                <input
                  type="number"
                  v-model.number="options.meters"
                  min="0"
                  max="10000000"
                  step="1"
                  aria-label="点距（米）"
                />
                <span>m</span>
              </span>
            </label>
            <label class="row date-row">
              <span>
                起飞日期
                <small>UTC+8</small>
              </span>
              <span class="datewrap">
                <button
                  v-if="changed"
                  class="icon"
                  title="恢复日期"
                  aria-label="恢复日期"
                  @click.prevent="restoreDate"
                >
                  <RotateCcw />
                </button>
                <input
                  type="date"
                  :value="options.date || sourceDate"
                  min="1900-01-01"
                  max="2199-12-31"
                  @change="changeDate"
                  aria-label="起飞日期"
                />
              </span>
            </label>
            <button class="advanced" :aria-expanded="optOpen" @click="optOpen = !optOpen">
              高级设置
              <ChevronDown :class="{ flipped: optOpen }" />
            </button>
            <div v-if="optOpen" class="advanced-body">
              <template v-if="options.mode === 'fill'">
                <label class="row">
                  <span>时间补点间隔</span>
                  <span class="measure">
                    <input
                      aria-label="时间补点间隔"
                      type="number"
                      min="0"
                      max="86400"
                      v-model.number="options.seconds"
                    />
                    <span>s</span>
                  </span>
                </label>
                <p class="hint">点距或秒数填 0 可单独关闭该限制。</p>
              </template>
              <p v-if="options.mode === 'even'" class="hint">间距填 0 时自动使用每段的平均点距。</p>
              <label class="check">
                <input type="checkbox" v-model="options.split" />
                超过 30 分钟的空白分段导出
              </label>
              <label v-if="options.mode !== 'raw'" class="check">
                <input type="checkbox" v-model="options.mark" />
                用 GPX 扩展字段标记估算点
              </label>
              <label class="filename">
                文件名
                <input aria-label="导出文件名" v-model="name" maxlength="100" />
                <span>.gpx</span>
              </label>
              <button class="link" @click="applyPreset(initial)">
                <RotateCcw />
                重置采样设置
              </button>
            </div>
          </fieldset>
        </div>
        <div class="export">
          <div role="alert" class="error" v-if="error || invalid">
            {{ invalid ? '请输入有效的非负整数，点距不超过一千万米，时间不超过一天。' : error }}
          </div>
          <div class="export-info" v-else-if="result">
            <span>
              {{ demo ? '示例输出' : '预计输出' }}
              <b>{{ fmt(result.stats.count) }}</b>
              点
            </span>
            <span>
              {{ result.output.length }} 段 · {{ fmt(result.stats.added) }} 个{{
                options.mode === 'even' ? '插值点' : '补点'
              }}
            </span>
          </div>
          <button class="primary" :disabled="!result || busy || invalid || !!error" @click="download()">
            <Download />
            {{ exporting ? '正在生成…' : busy ? '计算中…' : demo ? '下载示例 GPX' : '下载 GPX' }}
          </button>
          <button v-if="error && result" class="link retry" @click="load(active)">重新读取文件</button>
        </div>
      </aside>
    </main>
    <div class="drop" v-if="drag">
      <FileUp />
      松开以导入 KML 或 KMZ
    </div>
    <div class="toast" role="status" v-if="flash">{{ flash }}</div>
    <dialog ref="presetDialog" aria-label="导出预设">
      <div class="dialog-head">
        <h2>导出预设</h2>
        <button class="icon" aria-label="关闭预设" @click="presetDialog?.close()"><X /></button>
      </div>
      <p>保存当前采样方式、间距与分段选项。文件和日期不会保存。</p>
      <div class="preset-row" v-for="(p, i) in presets" :key="p.name">
        <button class="pick" @click="applyPreset(p.config)">
          {{ p.name }}
          <Check v-if="activePreset === p.name" />
        </button>
        <button class="icon" :aria-label="'删除 ' + p.name" @click="delPreset(i)"><Trash2 /></button>
      </div>
      <form @submit.prevent="savePreset">
        <label>
          预设名称
          <input type="text" v-model="label" placeholder="例如，我的足迹 App" maxlength="28" />
        </label>
        <button class="primary" :disabled="!label.trim() || invalid">
          <Save />
          {{ presets.some((x) => x.name === label.trim()) ? '更新同名预设' : '保存当前设置' }}
        </button>
      </form>
    </dialog>
    <dialog ref="settings" aria-label="批量导出">
      <div class="dialog-head">
        <h2>批量导出</h2>
        <button class="icon" aria-label="关闭" @click="settings?.close()"><X /></button>
      </div>
      <p>
        所有
        {{ files.length }}
        个文件统一使用当前采样和分段设置，分别保留原始日期和文件名。遇到无效文件将停止并显示文件名。
      </p>
      <button class="primary" @click="exportAll">
        <FolderArchive />
        下载 ZIP
      </button>
    </dialog>
    <dialog ref="dialog" aria-label="使用说明">
      <div class="dialog-head">
        <h2>使用说明</h2>
        <button class="icon" aria-label="关闭说明" @click="dialog?.close()"><X /></button>
      </div>
      <h3>导入与导出</h3>
      <p>
        选择 Flightradar24 导出的 KML 或 KMZ，需含 Route 文件夹与带时间的
        Point。可多选批量转换。起飞日期按 UTC+8 整体平移，下载的 GPX 1.1 使用 UTC。
      </p>
      <h3>查看航线</h3>
      <p>
        圆点表示原始记录，红色菱形表示计算出的补点。点击图例可分别显示或隐藏，点选标记可查看时间和高度。标记密集时会抽样显示，放大可看更多点。图例统计全程点数，开关不影响导出。
      </p>
      <p>
        点击原始点或滑过下方曲线，查看对应时刻的高度和估算地速。全程等距模式下，原始点仅供对照，导出以采样结果为准。
      </p>
      <h3>数据与隐私</h3>
      <p>
        示例航线来自
        SQ833（上海浦东至新加坡樟宜）的飞行记录。机场名称按起降点附近的机场推测。补点只能估算路径，无法恢复未记录的转弯。请在导出前检查异常航段。
      </p>
      <p>
        文件在本机处理。浏览器仅缓存页面、Natural Earth 底图和偏好设置。{{
          offline ? '离线就绪，可以断网使用。' : '尚未完成离线缓存，请保持联网。'
        }}
      </p>
      <button class="link" @click="showDemo">
        重新载入示例航线
        <ArrowRight />
      </button>
    </dialog>
  </div>
</template>
