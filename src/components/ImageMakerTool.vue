<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Box, Brush, Camera, Check, Clock, Delete, Download, Drizzling, EditPen, Film, Grid, Lightning, MagicStick, Moon, Picture, Postcard, Sunrise, Sunny, Upload } from '@element-plus/icons-vue'
import { getRepository } from '@/data/repository'
import type { ApiConfig, ImageRecord, Tool } from '@/data/types'
import { LOCAL_STYLES, applyLocalStyle } from '@/utils/localEffects'
import { AI_STYLES, generateAiImage } from '@/utils/aiImage'
import { blobToDataUrl, downloadDataUrl, shrinkToDataUrl, uid, validateImageFile } from '@/utils/image'

const props = defineProps<{ tool: Tool }>()
const router = useRouter()

/* ---------- 状态 ---------- */
const engineTab = ref<'local' | 'ai'>('local')
const originalDataUrl = ref('')
const originalBlob = ref<Blob | null>(null)
const resultDataUrl = ref('')
const resultEngine = ref<'local' | 'ai'>('local')
const resultStyleName = ref('')
const generating = ref(false)
const showOriginal = ref(false)
const history = ref<ImageRecord[]>([])
const apiConfigs = ref<ApiConfig[]>([])
const selectedApiId = ref('')
const selectedLocalStyle = ref(LOCAL_STYLES[0]?.id ?? '')
const selectedAiStyle = ref(AI_STYLES[0]?.id ?? '')
const dragOver = ref(false)
const fileInput = ref<HTMLInputElement | null>(null)

const selectedApi = computed(() => apiConfigs.value.find((c) => c.id === selectedApiId.value) ?? null)
const hasApi = computed(() => apiConfigs.value.length > 0)

const selectedLocal = computed(() => LOCAL_STYLES.find(s => s.id === selectedLocalStyle.value))
const icons: Record<string, typeof Film> = {
  'bw-film': Film, vintage: Camera, cyberpunk: Lightning, oil: Brush,
  sketch: EditPen, cinema: Moon, fresh: Sunrise, 'ai-anime': Sunny,
  'ai-oil-painting': Postcard, 'ai-watercolor': Drizzling, 'ai-cyberpunk': Lightning,
  'ai-3d': Box, 'ai-pixel': Grid
}

// 只在本机对当前照片的缩略图试色，不写入生成历史，也不调用 AI 服务。
const samples = ref<Record<string, string>>({})
function previewStyles(event: Event) {
  const img = event.currentTarget as HTMLImageElement
  if (resultDataUrl.value || img.src !== originalDataUrl.value) return
  const side = Math.min(img.naturalWidth, img.naturalHeight)
  if (!side) return
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 84
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) return
  try {
    ctx.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, 84, 84)
    const source = ctx.getImageData(0, 0, 84, 84)
    const preview: Record<string, string> = {}
    for (const style of LOCAL_STYLES) {
      const copy = new ImageData(new Uint8ClampedArray(source.data), 84, 84)
      style.apply(copy.data, 84, 84)
      ctx.putImageData(copy, 0, 0)
      preview[style.id] = canvas.toDataURL('image/jpeg', 0.84)
    }
    samples.value = preview
  } catch {
    // 某些内置浏览器可能禁用 Canvas 读取，仍可使用风格图标。
    samples.value = {}
  }
}

/* ---------- 上传 ---------- */
function acceptFile(file: File | undefined | null): void {
  if (!file) return
  const err = validateImageFile(file)
  if (err) {
    ElMessage.warning(err)
    return
  }
  const reader = new FileReader()
  reader.onload = () => {
    samples.value = {}
    originalDataUrl.value = reader.result as string
    originalBlob.value = file
    resultDataUrl.value = ''
    showOriginal.value = false
  }
  reader.readAsDataURL(file)
}

function onDrop(e: DragEvent): void {
  dragOver.value = false
  acceptFile(e.dataTransfer?.files?.[0])
}

function onPick(e: Event): void {
  const input = e.target as HTMLInputElement
  acceptFile(input.files?.[0])
  input.value = ''
}

/* ---------- 生成 ---------- */
async function generate(): Promise<void> {
  if (!originalDataUrl.value) {
    ElMessage.warning('请先上传一张照片')
    return
  }
  generating.value = true
  showOriginal.value = false
  resultDataUrl.value = ''
  try {
    if (engineTab.value === 'local') {
      const style = LOCAL_STYLES.find((s) => s.id === selectedLocalStyle.value)
      if (!style) throw new Error('请选择一种风格')
      resultDataUrl.value = await applyLocalStyle(originalDataUrl.value, style.id)
      resultEngine.value = 'local'
      resultStyleName.value = style.name
    } else {
      if (!selectedApi.value) throw new Error('请先到「设置」添加 AI API 密钥')
      const style = AI_STYLES.find((s) => s.id === selectedAiStyle.value)
      if (!style) throw new Error('请选择一种风格')
      const blob = originalBlob.value ?? (await (await fetch(originalDataUrl.value)).blob())
      const resultBlob = await generateAiImage(blob, style.prompt, selectedApi.value)
      resultDataUrl.value = await blobToDataUrl(resultBlob)
      resultEngine.value = 'ai'
      resultStyleName.value = style.name
    }
    await saveHistory()
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : '生成失败，请重试')
  } finally {
    generating.value = false
  }
}

/* ---------- 历史 ---------- */
async function loadHistory(): Promise<void> {
  try {
    const repo = await getRepository()
    history.value = await repo.getImageHistory()
    const configs = await repo.getApiConfigs()
    apiConfigs.value = configs.filter((c) => c.api_key?.trim())
    if (!selectedApi.value) selectedApiId.value = apiConfigs.value[0]?.id || ''
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : '加载历史失败')
  }
}

async function saveHistory(): Promise<void> {
  try {
    const repo = await getRepository()
    const [origThumb, resultThumb] = await Promise.all([
      shrinkToDataUrl(originalDataUrl.value, 240, 0.62),
      shrinkToDataUrl(resultDataUrl.value, 480, 0.72)
    ])
    const record: ImageRecord = {
      id: uid(),
      style_name: resultStyleName.value,
      engine: resultEngine.value,
      original_url: origThumb,
      result_url: resultThumb,
      created_at: new Date().toISOString()
    }
    await repo.addImageRecord(record)
    await loadHistory()
  } catch {
    /* 历史保存失败不阻塞主流程 */
  }
}

async function deleteRecord(id: string): Promise<void> {
  try {
    const repo = await getRepository()
    await repo.deleteImageRecord(id)
    history.value = history.value.filter((h) => h.id !== id)
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : '删除失败')
  }
}

async function clearHistory(): Promise<void> {
  try {
    await ElMessageBox.confirm('确定清空全部生成历史吗？', '清空确认', { type: 'warning' })
  } catch {
    return
  }
  try {
    const repo = await getRepository()
    await repo.clearImageHistory()
    history.value = []
    ElMessage.success('已清空')
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : '清空失败')
  }
}

function downloadResult(): void {
  if (!resultDataUrl.value) return
  const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '')
  downloadDataUrl(resultDataUrl.value, `toolbox-${resultStyleName.value}-${stamp}.png`)
}

function downloadHistoryItem(rec: ImageRecord): void {
  downloadDataUrl(rec.result_url, `toolbox-${rec.style_name}-${rec.id.slice(0, 6)}.jpg`)
}

function timeLabel(iso: string): string {
  const d = new Date(iso)
  const p = (n: number) => n.toString().padStart(2, '0')
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

onMounted(loadHistory)
</script>

<template>
  <div class="im-tool tb-tool-layout">
    <div class="im-header"><h1 class="tb-page-title">{{ tool.name }}</h1></div>
    <div class="im-scroll">
      <div class="im-workspace">
        <section class="tb-card im-card im-stage">
          <div class="im-heading">
            <h2>{{ originalDataUrl ? '照片预览' : '添加照片' }}</h2>
            <el-button v-if="originalDataUrl" :icon="Upload" :disabled="generating" @click="fileInput?.click()">换一张</el-button>
          </div>
          <button
            v-if="!originalDataUrl" type="button" class="im-drop" :class="{ over: dragOver }"
            @click="fileInput?.click()" @dragover.prevent="dragOver = true"
            @dragleave="dragOver = false" @drop.prevent="onDrop"
          >
            <span class="im-paper" aria-hidden="true">
              <el-icon :size="40"><Picture /></el-icon>
            </span>
            <strong>{{ dragOver ? '松开即可添加' : '点击选择照片' }}</strong>
            <span class="im-drop-hint"><span class="drag-help">也可以将照片拖到这里<br /></span>JPG、PNG 或 WebP，最大 10 MB</span>
          </button>
          <div v-else class="im-preview">
            <div class="im-preview-canvas">
              <img :src="showOriginal ? originalDataUrl : (resultDataUrl || originalDataUrl)" @load="previewStyles"
                :alt="showOriginal || !resultDataUrl ? '原图' : resultStyleName + '效果预览'" />
            </div>
            <div v-if="resultDataUrl" class="im-preview-actions">
              <strong class="im-result-label">{{ resultStyleName }}</strong>
              <el-switch v-model="showOriginal" active-text="查看原图" />
              <el-button type="primary" :icon="Download" @click="downloadResult">下载大图</el-button>
            </div>
          </div>
          <input ref="fileInput" type="file" accept="image/jpeg,image/png,image/webp" hidden @change="onPick" />
        </section>

        <section class="tb-card im-card im-options">
          <div class="im-heading">
            <h2>选择风格</h2>
            <el-radio-group v-model="engineTab" :disabled="generating" aria-label="处理方式">
              <el-radio-button value="local">本地特效</el-radio-button>
              <el-radio-button value="ai">AI 生成</el-radio-button>
            </el-radio-group>
          </div>
          <div v-if="engineTab === 'ai' && !hasApi" class="im-empty">
            <el-icon :size="30"><MagicStick /></el-icon>
            <strong>配置 AI 服务后即可使用</strong>
            <p>在设置中添加图像生成服务的密钥，或直接使用本地特效。</p>
            <el-button type="primary" @click="router.push({ name: 'settings' })">前往设置</el-button>
          </div>
          <template v-else>
            <el-select v-if="engineTab === 'ai'" v-model="selectedApiId" :disabled="generating" aria-label="图像生成服务" placeholder="选择图像生成服务">
              <el-option v-for="c in apiConfigs" :key="c.id" :value="c.id" :label="`${c.name}（${c.provider}）`" />
            </el-select>
            <div class="im-styles">
              <button
                v-for="s in (engineTab === 'local' ? LOCAL_STYLES : AI_STYLES)"
                :key="s.id" class="im-style" :disabled="generating" type="button"
                :aria-pressed="(engineTab === 'local' ? selectedLocalStyle : selectedAiStyle) === s.id"
                :title="'desc' in s ? s.desc : s.name"
                @click="engineTab === 'local' ? selectedLocalStyle = s.id : selectedAiStyle = s.id"
              >
                <img v-if="samples[s.id]" class="im-sample" :src="samples[s.id]" alt="" />
                <span v-else class="im-sample" :class="s.id">
                  <el-icon :size="20"><component :is="icons[s.id] || Picture" /></el-icon>
                </span>
                <span>{{ s.name }}</span>
                <el-icon class="im-tick"><Check /></el-icon>
              </button>
            </div>
            <div class="im-generate">
              <p v-if="engineTab === 'local'">{{ selectedLocal?.desc }}。本地处理，无需密钥。</p>
              <p v-else>生成时，照片将发送给所选的 AI 服务商。</p>
              <el-button
                type="primary" size="large" :icon="MagicStick" :loading="generating"
                :disabled="!originalDataUrl" @click="generate"
              >
                {{ generating ? '生成中…' : engineTab === 'local' ? '生成效果图' : 'AI 生成风格图' }}
              </el-button>
            </div>
          </template>
        </section>
      </div>

      <section class="tb-card im-card">
        <div class="im-heading">
          <h2>生成历史</h2>
          <el-button v-if="history.length" text type="danger" :icon="Delete" @click="clearHistory">清空历史</el-button>
        </div>
        <div v-if="history.length" class="im-history">
          <article v-for="rec in history" :key="rec.id" class="im-rec">
            <div class="im-rec-imgs">
              <figure><img :src="rec.original_url" loading="lazy" alt="原图" /><figcaption>原图</figcaption></figure>
              <figure><img :src="rec.result_url" loading="lazy" alt="效果" /><figcaption>效果</figcaption></figure>
            </div>
            <div class="im-rec-meta">
              <div>
                <strong class="tb-ellipsis">{{ rec.style_name }}</strong>
                <time :datetime="rec.created_at">{{ timeLabel(rec.created_at) }}</time>
              </div>
              <button type="button" :aria-label="'下载' + rec.style_name + '图片'" title="下载" @click="downloadHistoryItem(rec)">
                <el-icon><Download /></el-icon>
              </button>
              <button type="button" class="danger" :aria-label="'删除' + rec.style_name + '记录'" title="删除" @click="deleteRecord(rec.id)">
                <el-icon><Delete /></el-icon>
              </button>
            </div>
          </article>
        </div>
        <p v-else class="im-no-history"><el-icon :size="18"><Clock /></el-icon>生成后的照片会保存在这里</p>
      </section>
    </div>
  </div>
</template>

<style scoped>
.im-header { flex-shrink: 0; }
.im-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  container-type: inline-size;
  padding: 1px 2px var(--tb-space-4);
}
.im-workspace {
  display: grid;
  grid-template-columns: minmax(0, 1fr) clamp(390px, 42%, 520px);
  gap: var(--tb-space-4);
  margin-bottom: var(--tb-space-4);
}
.im-card {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: var(--tb-space-4);
  padding: clamp(16px, 2cqi, 24px);
}
.im-heading, .im-preview-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px;
}
.im-heading { min-height: 36px; }
.im-heading h2, .im-empty strong {
  font-size: 17px;
  font-weight: 650;
}
.im-heading :deep(.el-radio-button__inner) { padding-inline: 14px; }
.im-drop, .im-preview-canvas {
  position: relative;
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--tb-bg-2);
  border-radius: var(--tb-radius-lg);
  min-height: 268px;
  overflow: hidden;
}
.im-drop {
  width: 100%;
  flex-direction: column;
  gap: var(--tb-space-2);
  padding: var(--tb-space-5);
  border: 1.5px dashed var(--tb-border);
  background-image: radial-gradient(var(--tb-border-light) 0.95px, transparent 1px);
  background-size: 16px 16px;
  cursor: pointer;
  font: inherit;
  color: var(--tb-text-1);
  transition: background-color .18s, border-color .18s;
}
.im-drop > * { pointer-events: none; }
.im-drop:hover, .im-drop.over { background-color: var(--tb-primary-bg); border-color: var(--tb-primary); }
.im-drop strong { font-size: 17px; }
.im-paper {
  position: relative;
  display: grid;
  place-items: center;
  width: 78px;
  height: 66px;
  margin-bottom: 16px;
  background: var(--tb-bg-1);
  border: 2px solid currentColor;
  border-radius: 10px;
  box-shadow: -7px 6px var(--tb-accent), -7px 6px 0 2px currentColor;
  transform: rotate(6deg);
  transition: transform .18s;
}
.im-drop:hover .im-paper, .im-drop.over .im-paper { transform: rotate(0) translateY(-4px); }
.im-drop-hint, .im-generate p, .im-empty p, .im-no-history {
  font-size: 14px;
  color: var(--tb-text-2);
  line-height: 1.7;
}
.im-preview { display: flex; flex: 1; flex-direction: column; gap: 12px; }
.im-preview-canvas img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; }
.im-result-label { font-size: 15px; }
.im-preview-actions :deep(.el-switch__label) { color: var(--tb-text-2); }
.im-empty {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  padding: 24px;
  text-align: center;
  border-radius: var(--tb-radius-lg);
  background: var(--tb-bg-2);
}
.im-empty p { max-width: 280px; }
.im-styles {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}
.im-style {
  display: flex;
  align-items: center;
  position: relative;
  gap: 10px;
  padding: 9px;
  color: var(--tb-text-1);
  font: inherit;
  font-size: 14px;
  font-weight: 550;
  border: 1px solid var(--tb-border);
  border-radius: 12px;
  background: var(--tb-bg-1);
  cursor: pointer;
  transition: background-color .16s, border-color .16s;
}
.im-style:not(:disabled):hover { border-color: var(--tb-text-2); }
.im-style:disabled { cursor: progress; }
.im-style[aria-pressed="true"] { border-color: var(--tb-primary); background: var(--tb-primary-bg); }
.im-sample {
  display: grid;
  place-items: center;
  flex: none;
  width: 38px;
  height: 38px;
  background: var(--tb-bg-2);
  border-radius: 8px;
}
.im-sample.bw-film { background: #e6e5e3; }
.im-sample.vintage, .im-sample.ai-oil-painting { background: #f9e3c9; }
.im-sample.cyberpunk, .im-sample.ai-cyberpunk { background: #ebdcff; }
.im-sample.oil, .im-sample.ai-watercolor { background: #ffe1d4; }
.im-sample.cinema, .im-sample.ai-pixel { background: #d3ebe9; }
.im-sample.fresh, .im-sample.ai-anime { background: #e3efcf; }
.im-sample.ai-3d { background: var(--tb-primary-bg); }
.im-tick { display: none; margin-left: auto; margin-right: 2px; }
.im-style[aria-pressed="true"] .im-tick { display: inline-flex; }
.im-generate { margin-top: auto; }
.im-generate :deep(.el-button) { width: 100%; min-height: 46px; margin-top: 12px; }
.im-history { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 272px), 1fr)); gap: 16px; }
.im-rec { display: grid; gap: 12px; }
.im-rec-imgs { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 3px; border-radius: 12px; overflow: hidden; }
.im-rec-imgs figure { position: relative; }
.im-rec-imgs img { display: block; width: 100%; aspect-ratio: 1; object-fit: cover; background: var(--tb-bg-2); }
.im-rec-imgs figcaption {
  position: absolute;
  bottom: 8px;
  left: 8px;
  padding: 3px 8px;
  border-radius: 6px;
  font-size: 12px;
  color: white;
  background: rgb(32 30 25 / 68%);
}
.im-rec-meta, .im-no-history {
  display: flex;
  align-items: center;
  gap: 6px;
}
.im-rec-meta > div { min-width: 0; flex: 1; }
.im-rec-meta strong { font-size: 15px; display: block; }
.im-rec-meta time { display: block; color: var(--tb-text-3); font-size: 13px; margin-top: 4px; }
.im-rec-meta button {
  display: grid;
  place-items: center;
  border: 0;
  border-radius: 9px;
  background: var(--tb-bg-2);
  color: var(--tb-text-2);
  cursor: pointer;
  width: 38px;
  height: 38px;
  font-size: 18px;
}
.im-rec-meta button:hover { color: var(--tb-primary); background: var(--tb-primary-bg); }
.im-rec-meta .danger:hover { color: var(--tb-danger); background: var(--el-color-danger-light-9); }
.im-no-history { justify-content: center; padding: 22px 0; gap: 10px; }
@container (max-width: 795px) {
  .im-workspace { grid-template-columns: minmax(0, 1fr); }
  .im-drop { min-height: 214px; }
  .im-preview-canvas { min-height: clamp(220px, 55cqi, 350px); }
  .im-styles { grid-template-columns: repeat(auto-fit, minmax(158px, 1fr)); }
  .im-options { gap: 12px; }
}
@container (max-width: 410px) {
  .im-styles { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
  .im-style { gap: 6px; padding: 8px 6px; min-height: 50px; }
  .im-sample { width: 32px; height: 32px; }
  .im-tick { margin-right: 0; font-size: 13px; }
  .im-heading :deep(.el-radio-button__inner) { padding: 9px; }
}
@container (max-width: 325px) {
  .im-tick { position: absolute; top: -4px; right: -3px; border-radius: 50%; background: var(--tb-accent); padding: 2px; width: 16px; height: 16px; }
  .im-style { font-size: 13px; }
}
@media (hover: none) { .drag-help { display: none; } }
@media (prefers-reduced-motion: reduce) { .im-paper { transition: none; } }
</style>
