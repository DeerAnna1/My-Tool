<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import { getRepository } from '@/data/repository'
import type { ApiConfig, ImageRecord, Tool } from '@/data/types'
import { LOCAL_STYLES, applyLocalStyle } from '@/utils/localEffects'
import { AI_STYLES, generateAiImage } from '@/utils/aiImage'
import { blobToDataUrl, downloadDataUrl, shrinkToDataUrl, uid, validateImageFile } from '@/utils/image'
import { resolveIcon } from '@/utils/iconMap'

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
    apiConfigs.value = configs
    if (!selectedApiId.value && configs.length > 0) selectedApiId.value = configs[0].id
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
    <!-- 头部 -->
    <div class="im-header">
      <div>
        <div class="tb-page-title">🎨 {{ tool.name }}</div>
      </div>
    </div>

    <div class="im-scroll">
      <!-- 上传区 -->
      <div class="tb-card im-card">
        <div class="im-card-title">① 上传照片</div>
        <div
          v-if="!originalDataUrl"
          class="im-drop"
          :class="{ over: dragOver }"
          @click="fileInput?.click()"
          @dragover.prevent="dragOver = true"
          @dragleave="dragOver = false"
          @drop.prevent="onDrop"
        >
          <el-icon :size="42" color="var(--tb-text-3)"><component :is="resolveIcon('UploadFilled')" /></el-icon>
          <p class="im-drop-text">点击选择 或 拖拽照片到这里</p>
          <p class="im-drop-hint">支持 JPG / PNG / WebP，最大 10MB</p>
        </div>
        <div v-else class="im-preview">
          <img :src="showOriginal ? originalDataUrl : (resultDataUrl || originalDataUrl)" alt="预览" class="im-preview-img" />
          <div class="im-preview-side">
            <div class="im-file-meta">
              <template v-if="resultDataUrl">
                <el-tag :type="resultEngine === 'ai' ? 'warning' : 'success'" size="small">
                  {{ resultEngine === 'ai' ? 'AI 生成' : '本地特效' }} · {{ resultStyleName }}
                </el-tag>
                <div class="im-switch-row">
                  <el-switch v-model="showOriginal" active-text="原图" inactive-text="效果" size="small" />
                </div>
              </template>
              <el-tag v-else type="info" size="small">原图就绪，请选择风格生成</el-tag>
            </div>
            <div class="im-preview-actions">
              <el-button size="small" @click="fileInput?.click()">换一张</el-button>
              <el-button v-if="resultDataUrl" size="small" type="primary" :icon="resolveIcon('Download')" @click="downloadResult">
                下载大图
              </el-button>
            </div>
          </div>
        </div>
        <input ref="fileInput" type="file" accept="image/jpeg,image/png,image/webp" style="display: none" @change="onPick" />
      </div>

      <!-- 风格选择 -->
      <div class="tb-card im-card">
        <div class="im-card-title-row">
          <div class="im-card-title">② 选择风格</div>
          <el-radio-group v-model="engineTab" size="small">
            <el-radio-button value="local">⚡ 本地特效（免密钥）</el-radio-button>
            <el-radio-button value="ai" :disabled="false">🤖 AI 生成</el-radio-button>
          </el-radio-group>
        </div>

        <!-- 本地特效 -->
        <div v-if="engineTab === 'local'" class="im-styles">
          <div
            v-for="s in LOCAL_STYLES"
            :key="s.id"
            class="im-style"
            :class="{ active: selectedLocalStyle === s.id }"
            @click="selectedLocalStyle = s.id"
          >
            <div class="im-style-emoji">{{ s.emoji }}</div>
            <div class="im-style-name">{{ s.name }}</div>
            <div class="im-style-desc">{{ s.desc }}</div>
          </div>
        </div>

        <!-- AI 风格 -->
        <div v-else class="im-ai-wrap">
          <div v-if="!hasApi" class="im-ai-empty">
            <el-alert type="info" :closable="false" show-icon>
              <template #title>尚未配置 AI API 密钥</template>
              AI 风格需要一个图像生成 API（OpenAI / Stability / 兼容接口）。请到「设置 → API 密钥管理」添加。本地特效无需密钥，可先用起来。
            </el-alert>
            <el-button type="primary" plain size="small" class="im-ai-go" @click="router.push({ name: 'settings' })">
              前往设置
            </el-button>
          </div>
          <template v-else>
            <div class="im-api-select">
              <span class="im-api-label">使用 API：</span>
              <el-select v-model="selectedApiId" size="small" style="max-width: 320px">
                <el-option v-for="c in apiConfigs" :key="c.id" :value="c.id" :label="`${c.name}（${c.provider}）`" />
              </el-select>
            </div>
            <div class="im-styles">
              <div
                v-for="s in AI_STYLES"
                :key="s.id"
                class="im-style ai"
                :class="{ active: selectedAiStyle === s.id }"
                @click="selectedAiStyle = s.id"
              >
                <div class="im-style-emoji">{{ s.emoji }}</div>
                <div class="im-style-name">{{ s.name }}</div>
                <div class="im-style-desc">AI 重新创作</div>
              </div>
            </div>
          </template>
        </div>

        <div class="im-generate-row">
          <el-button
            type="primary"
            size="large"
            class="im-generate-btn"
            :loading="generating"
            :disabled="engineTab === 'ai' && !hasApi"
            @click="generate"
          >
            <el-icon v-if="!generating" style="margin-right: 6px"><component :is="resolveIcon('MagicStick')" /></el-icon>
            {{ generating ? '生成中…' : engineTab === 'local' ? '立即生成效果' : 'AI 生成风格图' }}
          </el-button>
        </div>
      </div>

      <!-- 历史 -->
      <div class="tb-card im-card">
        <div class="im-card-title-row">
          <div class="im-card-title">③ 生成历史</div>
          <el-button v-if="history.length" size="small" text type="danger" @click="clearHistory">清空</el-button>
        </div>
        <div v-if="history.length" class="im-history">
          <div v-for="rec in history" :key="rec.id" class="im-rec">
            <div class="im-rec-imgs">
              <img :src="rec.original_url" class="im-rec-img" title="原图" alt="原图" />
              <span class="im-rec-arrow">→</span>
              <img :src="rec.result_url" class="im-rec-img result" title="效果" alt="效果" />
            </div>
            <div class="im-rec-meta">
              <span class="im-rec-name tb-ellipsis">{{ rec.style_name }}</span>
              <span class="im-rec-time">{{ timeLabel(rec.created_at) }}</span>
            </div>
            <div class="im-rec-actions">
              <el-icon class="op" title="下载" @click="downloadHistoryItem(rec)"><component :is="resolveIcon('Download')" /></el-icon>
              <el-icon class="op danger" title="删除" @click="deleteRecord(rec.id)"><component :is="resolveIcon('Delete')" /></el-icon>
            </div>
          </div>
        </div>
        <el-empty v-else description="还没有生成记录" :image-size="70" />
      </div>
    </div>
  </div>
</template>

<style scoped>
.im-header {
  flex-shrink: 0;
}

.im-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: var(--tb-space-4);
}

.im-card {
  padding: var(--tb-space-4);
}

.im-card-title {
  font-size: var(--tb-font-lg);
  font-weight: 600;
  margin-bottom: var(--tb-space-3);
}

.im-card-title-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: var(--tb-space-3);
  gap: var(--tb-space-3);
  flex-wrap: wrap;
}

/* 上传区 */
.im-drop {
  border: 2px dashed var(--tb-border);
  border-radius: var(--tb-radius-lg);
  padding: var(--tb-space-6);
  text-align: center;
  cursor: pointer;
  transition: all 0.2s;
  background: var(--tb-bg-2);
}

.im-drop:hover,
.im-drop.over {
  border-color: var(--tb-primary-light);
  background: var(--tb-primary-bg);
}

.im-drop-text {
  margin-top: var(--tb-space-3);
  color: var(--tb-text-2);
  font-size: var(--tb-font-md);
}

.im-drop-hint {
  margin-top: var(--tb-space-1);
  color: var(--tb-text-3);
  font-size: var(--tb-font-xs);
}

.im-preview {
  display: flex;
  gap: var(--tb-space-4);
  align-items: stretch;
}

.im-preview-img {
  max-height: 380px;
  max-width: min(560px, 100%);
  border-radius: var(--tb-radius-md);
  object-fit: contain;
  background: var(--tb-bg-2);
}

.im-preview-side {
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: var(--tb-space-3);
  min-width: 160px;
}

.im-file-meta {
  display: flex;
  flex-direction: column;
  gap: var(--tb-space-2);
}

.im-switch-row {
  display: flex;
}

.im-preview-actions {
  display: flex;
  flex-direction: column;
  gap: var(--tb-space-2);
}

/* 风格网格 */
.im-styles {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(124px, 1fr));
  gap: var(--tb-space-3);
}

.im-style {
  border: 2px solid var(--tb-border-light);
  border-radius: var(--tb-radius-md);
  padding: var(--tb-space-3);
  text-align: center;
  cursor: pointer;
  transition: all 0.16s;
  background: var(--tb-bg-1);
}

.im-style:hover {
  border-color: var(--tb-primary-light);
  transform: translateY(-2px);
}

.im-style.active {
  border-color: var(--tb-primary);
  background: var(--tb-primary-bg);
  box-shadow: 0 0 0 3px var(--tb-primary-bg);
}

.im-style-emoji {
  font-size: 30px;
  line-height: 1.2;
}

.im-style-name {
  margin-top: var(--tb-space-2);
  font-weight: 600;
  font-size: var(--tb-font-md);
}

.im-style-desc {
  margin-top: var(--tb-space-1);
  font-size: var(--tb-font-xs);
  color: var(--tb-text-3);
  line-height: 1.4;
}

.im-ai-wrap {
  display: flex;
  flex-direction: column;
  gap: var(--tb-space-3);
}

.im-ai-empty {
  display: flex;
  flex-direction: column;
  gap: var(--tb-space-3);
  align-items: flex-start;
}

.im-api-select {
  display: flex;
  align-items: center;
  gap: var(--tb-space-2);
  font-size: var(--tb-font-sm);
  color: var(--tb-text-2);
}

.im-generate-row {
  margin-top: var(--tb-space-4);
  text-align: center;
}

.im-generate-btn {
  min-width: 260px;
  height: 46px;
  font-size: var(--tb-font-lg);
}

/* 历史 */
.im-history {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(230px, 1fr));
  gap: var(--tb-space-3);
}

.im-rec {
  border: 1px solid var(--tb-border-light);
  border-radius: var(--tb-radius-md);
  padding: var(--tb-space-3);
  display: flex;
  flex-direction: column;
  gap: var(--tb-space-2);
  position: relative;
}

.im-rec-imgs {
  display: flex;
  align-items: center;
  gap: var(--tb-space-2);
}

.im-rec-img {
  width: calc(50% - 10px);
  aspect-ratio: 1;
  object-fit: cover;
  border-radius: var(--tb-radius-sm);
}

.im-rec-img.result {
  border: 2px solid var(--tb-primary-bg);
}

.im-rec-arrow {
  color: var(--tb-text-3);
  font-size: var(--tb-font-md);
}

.im-rec-meta {
  display: flex;
  justify-content: space-between;
  gap: var(--tb-space-2);
  font-size: var(--tb-font-xs);
  color: var(--tb-text-3);
}

.im-rec-name {
  font-weight: 600;
  color: var(--tb-text-2);
}

.im-rec-actions {
  position: absolute;
  top: var(--tb-space-2);
  right: var(--tb-space-2);
  display: flex;
  gap: var(--tb-space-2);
  opacity: 0;
  transition: opacity 0.16s;
  background: rgba(255, 255, 255, 0.9);
  border-radius: 999px;
  padding: 2px var(--tb-space-2);
}

.im-rec:hover .im-rec-actions {
  opacity: 1;
}

.op {
  cursor: pointer;
  color: var(--tb-text-3);
  font-size: var(--tb-font-md);
}

.op:hover {
  color: var(--tb-primary);
}

.op.danger:hover {
  color: var(--tb-danger);
}

@media (max-width: 768px) {
  .im-preview {
    flex-direction: column;
  }

  .im-preview-side {
    flex-direction: row;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
  }

  .im-preview-actions {
    flex-direction: row;
  }
}
</style>
