<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { ArrowLeft, ArrowRight } from '@element-plus/icons-vue'
import type { PDFDocumentLoadingTask, PDFDocumentProxy } from 'pdfjs-dist'
import { anchoredTop, pageAt, pdfFrames, PAGE_GAP, visiblePages, type PdfFrame } from '@/utils/vaultReader'
import { downloadBlob, openBlobInNewTab } from '@/utils/vault'
import PdfPageCanvas from './PdfPageCanvas.vue'
import VaultZoom from './VaultZoom.vue'

const props = defineProps<{ blob: Blob; name?: string }>()
const viewport = ref<HTMLDivElement>()
const doc = shallowRef<PDFDocumentProxy>()
const frames = shallowRef<PdfFrame[]>([])
const ratios = new Map<number, number>()
const error = ref('')
const zoom = ref(1)
const width = ref(0)
const height = ref(0)
const top = ref(0)
const entry = ref<string | null>(null)
let task: PDFDocumentLoadingTask | undefined
let revision = 0
let observer: ResizeObserver | undefined
let pending = 0

const totalHeight = computed(() => {
  const last = frames.value[frames.value.length - 1]
  return last ? last.top + last.height + PAGE_GAP : 0
})
const visible = computed(() => visiblePages(frames.value, top.value, height.value))
const page = computed(() => {
  if (top.value > 0 && top.value + height.value >= totalHeight.value - 1) return frames.value.length
  return pageAt(frames.value, top.value + Math.min(height.value / 5, 80)) + 1
})

async function loadPdf() {
  const id = ++revision
  doc.value = undefined
  frames.value = []
  error.value = ''
  top.value = 0
  zoom.value = 1
  entry.value = null
  ratios.clear()
  const previous = task
  task = undefined
  try {
    await previous?.destroy()
    const [pdf, worker, data] = await Promise.all([
      import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url'), props.blob.arrayBuffer()
    ])
    if (revision !== id) return
    pdf.GlobalWorkerOptions.workerSrc = worker.default
    task = pdf.getDocument({ data })
    const current = await task.promise
    if (revision !== id) return
    const base = (await current.getPage(1)).getViewport({ scale: 1 })
    if (revision !== id) return
    ratios.set(1, base.height / base.width)
    doc.value = current
    layout()
  } catch (e) {
    if (revision === id) error.value = e instanceof Error ? e.message : 'PDF 解析失败'
  }
}

function layout() {
  const el = viewport.value
  if (!el || !doc.value || !el.clientWidth) return
  const nextWidth = Math.max(1, Math.round((el.clientWidth - 2 * PAGE_GAP) * zoom.value))
  const nextFrames = pdfFrames(doc.value.numPages, nextWidth, ratios)
  const nextTop = anchoredTop(frames.value, nextFrames, el.scrollTop)
  const center = el.scrollWidth ? (el.scrollLeft + el.clientWidth / 2) / el.scrollWidth : 0.5
  const nextLeft = center * (nextWidth + 2 * PAGE_GAP) - el.clientWidth / 2
  frames.value = nextFrames
  top.value = nextTop
  height.value = el.clientHeight
  width.value = nextWidth
  nextTick(() => {
    if (frames.value !== nextFrames) return
    el.scrollTo(Math.max(0, nextLeft), nextTop)
    top.value = el.scrollTop
    height.value = el.clientHeight
  })
}

function measured(n: number, ratio: number) {
  if ((ratios.get(n) ?? ratios.get(1)) === ratio) return
  ratios.set(n, ratio)
  if (pending) return
  pending = requestAnimationFrame(() => { pending = 0; layout() })
}

function jump(n: number) {
  if (!viewport.value || !frames.value.length || !Number.isFinite(n)) return
  const index = Math.max(1, Math.min(Math.round(n), frames.value.length)) - 1
  viewport.value.scrollTop = frames.value[index].top - PAGE_GAP
  top.value = viewport.value.scrollTop
}

function commitPage() {
  if (entry.value?.trim()) jump(Number(entry.value))
  entry.value = null
}

onMounted(() => {
  observer = new ResizeObserver(layout)
  if (viewport.value) observer.observe(viewport.value)
  void loadPdf()
})
watch(() => props.blob, loadPdf)
watch(zoom, layout)
onBeforeUnmount(() => {
  revision++
  observer?.disconnect()
  cancelAnimationFrame(pending)
  void task?.destroy()
})
</script>

<template>
  <div class="pdf-wrap">
    <div v-if="doc" class="pdf-bar">
      <div class="pager" role="group" aria-label="PDF 翻页">
        <button type="button" aria-label="上一页" title="上一页" :disabled="page <= 1" @click="jump(page - 1)">
          <el-icon><ArrowLeft /></el-icon>
        </button>
        <input type="text" inputmode="numeric" aria-label="跳转到页码" title="输入页码后按回车"
          :value="entry ?? page" :style="{width: Math.max(2, String(doc.numPages).length) + 'ch'}"
          @focus="($event.target as HTMLInputElement).select()"
          @input="entry = ($event.target as HTMLInputElement).value"
          @keydown.enter.prevent="($event.target as HTMLInputElement).blur()"
          @keydown.esc.stop="entry = null; ($event.target as HTMLInputElement).blur()" @blur="commitPage" />
        <span>/ {{ doc.numPages }}</span>
        <button type="button" aria-label="下一页" title="下一页" :disabled="page >= doc.numPages" @click="jump(page + 1)">
          <el-icon><ArrowRight /></el-icon>
        </button>
      </div>
      <VaultZoom v-model="zoom" label="适宽" />
    </div>
    <div ref="viewport" class="pdf-scroll" aria-label="PDF 连续阅读" role="region" tabindex="0"
      @scroll.passive="top = ($event.currentTarget as HTMLElement).scrollTop">
      <div v-if="doc" class="pdf-pages" :style="{ width: width + 'px', height: totalHeight + 'px' }">
        <PdfPageCanvas v-for="frame in visible" :key="frame.page" :doc="doc" :page="frame.page"
          :width="width" :style="{top: frame.top + 'px', height: frame.height + 'px'}" @measured="measured" />
      </div>
      <div v-else-if="error" class="pdf-error" role="alert">
        <p>PDF 加载失败，{{ error }}</p>
        <div class="pdf-error-actions">
          <el-button @click="loadPdf">重新解析</el-button>
          <el-button @click="openBlobInNewTab(blob)">在新窗口打开</el-button>
          <el-button @click="downloadBlob(blob, name || 'document.pdf')">下载文件</el-button>
        </div>
      </div>
      <div v-else class="pdf-error" role="status">正在解析 PDF…</div>
    </div>
  </div>
</template>

<style scoped>
.pdf-wrap { flex:1; min-height:0; display:flex; flex-direction:column; }
.pdf-bar { display:flex; flex-wrap:wrap; flex:none; align-items:center; justify-content:space-between;
  padding:4px 10px; gap:4px; background:white; border-bottom:1px solid var(--tb-border-light); }
.pager { display:flex; align-items:center; gap:4px; font-size:14px; font-variant-numeric:tabular-nums; white-space:nowrap; }
.pager input { box-sizing:content-box; text-align:center; font:inherit; border:1px solid var(--tb-border);
  border-radius:7px; padding:4px 7px; color:inherit; background:var(--tb-bg-2); }
.pager button { display:grid; place-items:center; background:none; border:none; font-size:16px;
  min-height:34px; min-width:30px; border-radius:8px; cursor:pointer; color:inherit; }
.pager button:hover:not(:disabled) { background:var(--tb-bg-2); }
.pager button:disabled { opacity:.35; cursor:default; }
.pdf-scroll { flex:1; min-height:0; overflow:auto; overscroll-behavior:contain; overflow-anchor:none;
  -webkit-overflow-scrolling:touch; scrollbar-gutter:stable; background:#ecece7; padding-inline:12px; }
.pdf-scroll:focus-visible { outline:2px solid #aa670c; outline-offset:-2px; }
.pdf-pages { position:relative; margin:0 auto; }
.pdf-error { margin:24px auto; text-align:center; background:white; max-width:540px; padding:20px;
  line-height:1.75; border-radius:14px; overflow-wrap:anywhere; }
.pdf-error-actions { display:flex; justify-content:center; flex-wrap:wrap; gap:6px; margin-top:12px; }
@media (pointer:coarse) {
  .pdf-bar { padding-inline:5px; }
  .pager input { font-size:16px; }
  .pager button { min-height:38px; min-width:32px; }
}
</style>
