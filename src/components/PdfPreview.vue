<script setup lang="ts">
/**
 * PDF 预览：用 pdf.js 渲染成 canvas
 * 为什么不用 iframe 直接塞 PDF：Chrome(安卓) / 部分移动浏览器不会内嵌渲染 PDF，会直接触发下载；
 * pdf.js 渲染成画布可在任意设备、任意浏览器内翻页查看。
 * 解析库与 worker 均按需懒加载，不打开 PDF 就不会下载这几百 KB。
 */
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { resolveIcon } from '@/utils/iconMap'

const props = defineProps<{ blob: Blob; name?: string }>()

const wrapRef = ref<HTMLDivElement | null>(null)
const canvasRef = ref<HTMLCanvasElement | null>(null)
const loading = ref(true)
const error = ref('')
const page = ref(1)
const pageCount = ref(0)
const scale = ref(1)
const rendering = ref(false)

/* pdfjs 的对象类型很深，这里只用到少量 API，用最小接口约束 */
interface PdfRenderTask {
  promise: Promise<void>
  cancel(): void
}
interface PdfPage {
  getViewport(params: { scale: number }): { width: number; height: number }
  render(params: { canvas: HTMLCanvasElement; viewport: unknown; transform?: number[] }): PdfRenderTask
}
interface PdfDoc {
  numPages: number
  getPage(n: number): Promise<PdfPage>
  destroy(): Promise<void>
}
let doc: PdfDoc | null = null
let renderTask: PdfRenderTask | null = null

const MIN_SCALE = 0.3
const MAX_SCALE = 4

async function loadPdf(): Promise<void> {
  loading.value = true
  error.value = ''
  pageCount.value = 0
  page.value = 1
  try {
    const pdfjs = await import('pdfjs-dist')
    const workerUrl = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default
    pdfjs.GlobalWorkerOptions.workerSrc = workerUrl

    const data = await props.blob.arrayBuffer()
    doc = (await pdfjs.getDocument({ data }).promise) as unknown as PdfDoc
    pageCount.value = doc.numPages
    await fitWidth()
  } catch (e) {
    error.value = e instanceof Error ? e.message : 'PDF 解析失败'
  } finally {
    loading.value = false
  }
}

/** 按容器宽度自适应缩放，保证手机上不用横向拖动 */
async function fitWidth(): Promise<void> {
  if (!doc) return
  try {
    const p = await doc.getPage(page.value)
    const base = p.getViewport({ scale: 1 })
    const avail = (wrapRef.value?.clientWidth ?? 800) - 32
    const next = avail / base.width
    scale.value = Math.min(MAX_SCALE, Math.max(MIN_SCALE, Number(next.toFixed(3))))
  } catch {
    scale.value = 1
  }
  await renderPage()
}

async function renderPage(): Promise<void> {
  if (!doc || !canvasRef.value) return
  rendering.value = true
  try {
    renderTask?.cancel()
    renderTask = null
    const p = await doc.getPage(page.value)
    const viewport = p.getViewport({ scale: scale.value })
    const canvas = canvasRef.value
    // pdf.js 不会替我们设置画布尺寸，高分辨率屏用 dpr 放大物理像素保证清晰
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    canvas.width = Math.floor(viewport.width * dpr)
    canvas.height = Math.floor(viewport.height * dpr)
    canvas.style.width = `${Math.floor(viewport.width)}px`
    canvas.style.height = `${Math.floor(viewport.height)}px`
    const task = p.render({
      canvas,
      viewport,
      transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined
    })
    renderTask = task
    await task.promise
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    // 快速翻页会主动取消上一次渲染，这类中断不算错误
    if (!/cancel/i.test(msg)) error.value = msg
  } finally {
    rendering.value = false
  }
}

async function go(delta: number): Promise<void> {
  const next = page.value + delta
  if (next < 1 || next > pageCount.value) return
  page.value = next
  await renderPage()
  wrapRef.value?.scrollTo({ top: 0 })
}

async function zoom(delta: number): Promise<void> {
  const next = Math.min(MAX_SCALE, Math.max(MIN_SCALE, Number((scale.value + delta).toFixed(2))))
  if (next === scale.value) return
  scale.value = next
  await renderPage()
}

async function resetFit(): Promise<void> {
  await fitWidth()
}

/* ---------- 解析失败时的兜底面板（pdfjs 比浏览器原生 PDF 渲染更严格，
   一些有效但格式古怪的 PDF 走不到这步；新窗口/再解析两条都试一下更保险） ---------- */
let fallbackUrl = ''

function ensureFallbackUrl(): string {
  if (fallbackUrl) return fallbackUrl
  // 注意：不要重用 props.blob 的引用去 toLowerCase 之类的「通用」克隆，
  // Blob 本身一旦 URL.revokeObjectURL 就会被回收，所以这里只在需要时新建。
  const blob = new Blob([props.blob], { type: 'application/pdf' })
  fallbackUrl = URL.createObjectURL(blob)
  return fallbackUrl
}

function openInNewTab(): void {
  const url = ensureFallbackUrl()
  window.open(url, '_blank', 'noopener')
}

function downloadFile(): void {
  const url = ensureFallbackUrl()
  const a = document.createElement('a')
  a.href = url
  a.download = props.name || 'document.pdf'
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
}

function retry(): void {
  void loadPdf()
}

onBeforeUnmount(() => {
  if (fallbackUrl) {
    URL.revokeObjectURL(fallbackUrl)
    fallbackUrl = ''
  }
})

watch(() => props.blob, () => void loadPdf())

onMounted(() => {
  void loadPdf()
})

onBeforeUnmount(() => {
  renderTask?.cancel()
  void doc?.destroy()
  doc = null
})
</script>

<template>
  <div class="pdf-wrap">
    <div class="pdf-bar">
      <el-button-group>
        <el-button size="small" :disabled="page <= 1" @click="go(-1)">
          <el-icon><component :is="resolveIcon('ArrowLeft')" /></el-icon>
        </el-button>
        <el-button size="small" :disabled="page >= pageCount" @click="go(1)">
          <el-icon><component :is="resolveIcon('ArrowRight')" /></el-icon>
        </el-button>
      </el-button-group>
      <span class="pdf-page">{{ page }} / {{ pageCount || '—' }}</span>
      <el-button-group>
        <el-button size="small" @click="zoom(-0.2)">
          <el-icon><component :is="resolveIcon('ZoomOut')" /></el-icon>
        </el-button>
        <el-button size="small" @click="zoom(0.2)">
          <el-icon><component :is="resolveIcon('ZoomIn')" /></el-icon>
        </el-button>
        <el-button size="small" @click="resetFit">适应宽度</el-button>
      </el-button-group>
      <span class="pdf-scale">{{ Math.round(scale * 100) }}%</span>
      <span v-if="rendering" class="pdf-rendering">渲染中…</span>
    </div>

    <div ref="wrapRef" class="pdf-scroll" v-loading="loading">
      <canvas ref="canvasRef" class="pdf-canvas" />
      <div v-if="error" class="pdf-error">
        <p>PDF 渲染失败：{{ error }}</p>
        <p class="pdf-error-sub">
          这个文件可能不是标准 PDF，或者 pdf.js 比浏览器原生查看器更严格。可以换下面三种方式再试一次
        </p>
        <div class="pdf-error-actions">
          <el-button :icon="resolveIcon('Refresh')" @click="retry">重新解析</el-button>
          <el-button :icon="resolveIcon('FullScreen')" @click="openInNewTab">在新窗口打开</el-button>
          <el-button :icon="resolveIcon('Download')" @click="downloadFile">下载文件</el-button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.pdf-wrap {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.pdf-bar {
  display: flex;
  align-items: center;
  gap: var(--tb-space-2);
  padding: var(--tb-space-2) var(--tb-space-3);
  border-bottom: 1px solid var(--tb-border-light);
  background: var(--tb-bg-1);
  flex-shrink: 0;
  flex-wrap: wrap;
}

.pdf-page,
.pdf-scale {
  font-size: var(--tb-font-xs);
  color: var(--tb-text-2);
  white-space: nowrap;
}

.pdf-rendering {
  font-size: var(--tb-font-xs);
  color: var(--tb-text-3);
}

.pdf-scroll {
  flex: 1;
  min-height: 0;
  overflow: auto;
  background: #6b7280;
  padding: var(--tb-space-4);
  display: flex;
  justify-content: center;
}

.pdf-canvas {
  background: #fff;
  box-shadow: 0 2px 12px rgba(0, 0, 0, 0.25);
  height: fit-content;
}

.pdf-error {
  align-self: center;
  margin: auto;
  background: var(--tb-bg-1);
  border-radius: var(--tb-radius-md);
  padding: var(--tb-space-4) var(--tb-space-5);
  text-align: center;
  color: var(--tb-text-1);
  font-size: var(--tb-font-sm);
}

.pdf-error-sub {
  margin-top: var(--tb-space-2);
  color: var(--tb-text-3);
  font-size: var(--tb-font-xs);
}

.pdf-error-actions {
  margin-top: var(--tb-space-4);
  display: flex;
  gap: var(--tb-space-2);
  justify-content: center;
  flex-wrap: wrap;
}
</style>
