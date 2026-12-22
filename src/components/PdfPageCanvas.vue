<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { PDFDocumentProxy, PDFPageProxy, RenderTask } from 'pdfjs-dist'
import { canvasScale } from '@/utils/vaultReader'

const props = defineProps<{ doc: PDFDocumentProxy; page: number; width: number }>()
const emit = defineEmits<{ measured: [page: number, ratio: number] }>()
const surface = ref<HTMLDivElement>()
const error = ref(false)
const ready = ref(false)
let pdfPage: PDFPageProxy | undefined
let task: RenderTask | undefined
let revision = 0

async function draw() {
  const id = ++revision
  task?.cancel()
  task = undefined
  error.value = false
  try {
    const current = pdfPage ?? await props.doc.getPage(props.page)
    if (revision !== id) return
    pdfPage = current
    const base = current.getViewport({ scale: 1 })
    if (!base.height || !base.width) throw new Error('无效页面')
    emit('measured', props.page, base.height / base.width)
    const viewport = current.getViewport({ scale: props.width / base.width })
    const factor = canvasScale(viewport.width, viewport.height, window.devicePixelRatio)
    // 先在独立画布上绘制，缩放时保留旧图，避免同一 canvas 被多个任务同时占用。
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.floor(viewport.width * factor))
    canvas.height = Math.max(1, Math.floor(viewport.height * factor))
    task = current.render({ canvas, viewport, transform: [factor, 0, 0, factor, 0, 0] })
    await task.promise
    if (revision !== id || !surface.value) return
    releaseCanvas()
    surface.value.replaceChildren(canvas)
    ready.value = true
  } catch {
    if (revision === id) error.value = true
  } finally {
    if (revision === id) task = undefined
  }
}

function releaseCanvas() {
  const canvas = surface.value?.querySelector('canvas')
  if (canvas) canvas.width = canvas.height = 0
}

onMounted(draw)
watch(() => props.width, draw)
onBeforeUnmount(() => {
  revision++
  task?.cancel()
  pdfPage?.cleanup()
  releaseCanvas()
})
</script>

<template>
  <div class="paper" role="region" :aria-label="'第 ' + page + ' 页'">
    <div ref="surface" class="surface" />
    <div v-if="error" class="message">
      第 {{ page }} 页渲染失败
      <el-button size="small" @click="draw">重试</el-button>
    </div>
    <div v-else-if="!ready" class="message">正在加载第 {{ page }} 页…</div>
  </div>
</template>

<style scoped>
.paper { position:absolute; left:0; width:100%; background:#fff; box-shadow:0 2px 6px #372d181a; }
.surface, .surface :deep(canvas) { width:100%; height:100%; display:block; }
.message { position:absolute; inset:0; display:flex; flex-wrap:wrap; align-items:center; justify-content:center;
  gap:10px; font-size:14px; color:var(--tb-text-2); }
</style>
