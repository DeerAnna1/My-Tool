<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { getRepository } from '@/data/repository'
import type { Tool, VaultFile } from '@/data/types'
import { SCHEMA_SQL } from '@/data/schema'
import { resolveIcon } from '@/utils/iconMap'
import {
  classify,
  downloadBlob,
  formatBytes,
  formatTime,
  kindIcon,
  kindLabel,
  openBlobInNewTab,
  sanitizeFileName,
  validateVaultFile,
  VAULT_QUOTA_BYTES,
  type PreviewKind
} from '@/utils/vault'
import { csvToSheet, isBinarySheet, parseSheet, readText, renderMarkdown, withLineNumbers, type SheetPreview } from '@/utils/preview'
import PdfPreview from '@/components/PdfPreview.vue'
import DocxPreview from '@/components/DocxPreview.vue'

const props = defineProps<{ tool: Tool }>()

/* ---------------- 列表状态 ---------------- */
const files = ref<VaultFile[]>([])
const loading = ref(false)
const keyword = ref('')
const sortBy = ref<'time' | 'name' | 'size'>('time')
const activeId = ref('')

const COLLAPSE_KEY = 'vault_list_collapsed'
const collapsed = ref(localStorage.getItem(COLLAPSE_KEY) === '1')

/** 移动端抽屉开关（二级侧边栏从左侧拉出/缩回） */
const drawerOpen = ref(false)

const totalSize = computed(() => files.value.reduce((sum, f) => sum + (f.size || 0), 0))
const usagePercent = computed(() =>
  Math.min(100, Math.round((totalSize.value / VAULT_QUOTA_BYTES) * 100))
)

const fileInput = ref<HTMLInputElement | null>(null)
const uploading = ref(false)
const uploadTotal = ref(0)
const uploadDone = ref(0)
const uploadPercent = computed(() =>
  uploadTotal.value === 0 ? 0 : Math.round((uploadDone.value / uploadTotal.value) * 100)
)
/** 批量上传中失败的条目（含原因），供结果面板展示 */
const uploadFailures = ref<string[]>([])
const dragOver = ref(false)
let dragDepth = 0

const sqlDialog = ref(false)
const sqlText = ref(SCHEMA_SQL)

/* ---------------- 上传 ---------------- */
function pickFiles(): void {
  fileInput.value?.click()
}

function onPick(e: Event): void {
  const input = e.target as HTMLInputElement
  if (input.files?.length) void handleFiles(input.files)
  input.value = ''
}

function onDragEnter(e: DragEvent): void {
  if (!e.dataTransfer?.types?.includes('Files')) return
  dragDepth++
  dragOver.value = true
}

function onDragLeave(): void {
  dragDepth = Math.max(0, dragDepth - 1)
  if (dragDepth === 0) dragOver.value = false
}

function onDrop(e: DragEvent): void {
  dragDepth = 0
  dragOver.value = false
  const dropped = e.dataTransfer?.files
  if (dropped?.length) void handleFiles(dropped)
}

async function handleFiles(list: FileList | File[]): Promise<void> {
  const arr = Array.from(list)
  if (arr.length === 0) return
  if (uploading.value) {
    ElMessage.warning('上一批还在上传中，请稍候')
    return
  }
  uploading.value = true
  uploadTotal.value = arr.length
  uploadDone.value = 0
  uploadFailures.value = []
  const failures: string[] = []
  const succeeded: string[] = []

  try {
    const repo = await getRepository()
    for (const file of arr) {
      const invalid = validateVaultFile(file)
      if (invalid) {
        failures.push(`${file.name}：${invalid}`)
        uploadDone.value++
        continue
      }
      try {
        // 串行上传：Supabase 免费版对并发连接与请求速率有限制，
        // 并行上传大批文件更容易触发 429 / 超时，串行反而更稳且进度更真实
        await repo.uploadVaultFile(file)
        succeeded.push(file.name)
      } catch (e) {
        const msg = e instanceof Error ? e.message : '上传失败'
        failures.push(`${file.name}：${msg}`)
        if (needsSchema(msg)) sqlDialog.value = true
      }
      uploadDone.value++
    }
    await load()
  } finally {
    uploading.value = false
    uploadFailures.value = failures
  }

  if (failures.length === 0) {
    ElMessage.success(`已上传 ${succeeded.length} 个文件`)
  } else if (succeeded.length === 0) {
    ElMessage.error(`上传失败：${failures[0]}`)
  } else {
    ElMessage.warning(`成功 ${succeeded.length} 个，失败 ${failures.length} 个（详见上方提示）`)
  }
}

/* ---------------- 数据加载 ---------------- */
async function load(): Promise<void> {
  loading.value = true
  try {
    const repo = await getRepository()
    files.value = await repo.getVaultFiles()
    if (activeId.value && !files.value.some((f) => f.id === activeId.value)) {
      activeId.value = ''
      resetPreview()
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : '加载宝库失败'
    ElMessage.error(msg)
    if (needsSchema(msg)) sqlDialog.value = true
  } finally {
    loading.value = false
  }
}

/** 表或存储桶未初始化时，直接把初始化脚本弹给用户 */
function needsSchema(msg: string): boolean {
  return msg.includes('数据表尚未初始化') || msg.includes('存储桶')
}

onMounted(load)

const filteredFiles = computed(() => {
  const kw = keyword.value.trim().toLowerCase()
  const list = kw ? files.value.filter((f) => f.name.toLowerCase().includes(kw)) : [...files.value]
  if (sortBy.value === 'name') {
    list.sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN'))
  } else if (sortBy.value === 'size') {
    list.sort((a, b) => b.size - a.size)
  } else {
    list.sort((a, b) => (a.created_at < b.created_at ? 1 : -1))
  }
  return list
})

function toggleCollapse(): void {
  collapsed.value = !collapsed.value
  localStorage.setItem(COLLAPSE_KEY, collapsed.value ? '1' : '0')
}

/* ---------------- 预览 ---------------- */
const activeFile = ref<VaultFile | null>(null)
const activeKind = ref<PreviewKind>('unsupported')
const previewLoading = ref(false)
const previewError = ref('')
const previewUrl = ref('')
const previewHtml = ref('')
const previewText = ref('')
const previewSheet = ref<SheetPreview | null>(null)
const currentSheet = ref('')
/** PDF / Word 交给画布或 DOM 渲染组件，直接保存原始 Blob */
const previewBlob = ref<Blob | null>(null)

let currentObjectUrl = ''

function releaseObjectUrl(): void {
  if (currentObjectUrl) {
    URL.revokeObjectURL(currentObjectUrl)
    currentObjectUrl = ''
  }
}

function resetPreview(): void {
  releaseObjectUrl()
  previewUrl.value = ''
  previewHtml.value = ''
  previewText.value = ''
  previewSheet.value = null
  currentSheet.value = ''
  previewBlob.value = null
  previewError.value = ''
}

onBeforeUnmount(releaseObjectUrl)

function makeObjectUrl(blob: Blob): string {
  releaseObjectUrl()
  currentObjectUrl = URL.createObjectURL(blob)
  return currentObjectUrl
}

const previewLines = computed(() => withLineNumbers(previewText.value))

function markdownDoc(body: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"><base target="_blank">
<style>
  body { margin:0; padding:24px 28px; font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;
         font-size:14px; line-height:1.75; color:#1f2329; background:#fff; }
  h1,h2,h3,h4 { line-height:1.35; margin:1.4em 0 .6em; font-weight:600; }
  h1 { font-size:24px; border-bottom:1px solid #ebeef5; padding-bottom:.3em; }
  h2 { font-size:20px; border-bottom:1px solid #f2f4f7; padding-bottom:.25em; }
  h3 { font-size:17px; } h4 { font-size:15px; }
  p,ul,ol,blockquote,table { margin:.7em 0; }
  a { color:#185fa5; }
  code { background:#f5f7fa; padding:.15em .4em; border-radius:4px; font-size:.92em;
         font-family:"SF Mono",Menlo,Consolas,monospace; }
  pre { background:#f5f7fa; padding:14px 16px; border-radius:8px; overflow:auto; }
  pre code { background:none; padding:0; }
  blockquote { border-left:3px solid #d9e3ef; margin-left:0; padding:.2em 0 .2em 1em; color:#4e5769; }
  table { border-collapse:collapse; width:100%; }
  th,td { border:1px solid #e4e7ed; padding:6px 10px; text-align:left; }
  th { background:#f5f7fa; font-weight:600; }
  img { max-width:100%; }
  hr { border:none; border-top:1px solid #ebeef5; margin:1.4em 0; }
</style></head><body>${body}</body></html>`
}

async function openFile(file: VaultFile): Promise<void> {
  activeId.value = file.id
  activeFile.value = file
  activeKind.value = classify(file.name, file.mime)
  // 移动端抽屉：选中后自动收回
  drawerOpen.value = false
  resetPreview()
  previewLoading.value = true

  try {
    const repo = await getRepository()
    const blob = await repo.readVaultFile(file)
    const kind = activeKind.value

    if (kind === 'image') {
      previewUrl.value = makeObjectUrl(new Blob([blob], { type: file.mime || 'image/*' }))
    } else if (kind === 'pdf') {
      previewBlob.value = new Blob([blob], { type: 'application/pdf' })
    } else if (kind === 'word') {
      previewBlob.value = new Blob([blob], { type: file.mime || blob.type })
    } else if (kind === 'html') {
      previewUrl.value = makeObjectUrl(new Blob([blob], { type: 'text/html' }))
    } else if (kind === 'audio') {
      previewUrl.value = makeObjectUrl(new Blob([blob], { type: file.mime || 'audio/mpeg' }))
    } else if (kind === 'video') {
      previewUrl.value = makeObjectUrl(new Blob([blob], { type: file.mime || 'video/mp4' }))
    } else if (kind === 'markdown') {
      previewHtml.value = markdownDoc(await renderMarkdown(await readText(blob)))
    } else if (kind === 'text' || kind === 'code') {
      previewText.value = await readText(blob)
    } else if (kind === 'sheet') {
      previewSheet.value = isBinarySheet(file.name) ? await parseSheet(blob) : csvToSheet(await readText(blob))
      currentSheet.value = previewSheet.value.sheets[0] ?? ''
    }
  } catch (e) {
    previewError.value = e instanceof Error ? e.message : '文件读取失败'
  } finally {
    previewLoading.value = false
  }
}

async function switchSheet(name: string): Promise<void> {
  if (!activeFile.value) return
  previewLoading.value = true
  try {
    const repo = await getRepository()
    const blob = await repo.readVaultFile(activeFile.value)
    previewSheet.value = await parseSheet(blob, name)
    currentSheet.value = name
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : '切换工作表失败')
  } finally {
    previewLoading.value = false
  }
}

/* ---------------- 文件操作 ---------------- */
async function withBlob(file: VaultFile, fn: (blob: Blob) => void, action: string): Promise<void> {
  try {
    const repo = await getRepository()
    const blob = await repo.readVaultFile(file)
    fn(blob)
  } catch (e) {
    ElMessage.error(`${action}失败：${e instanceof Error ? e.message : '未知错误'}`)
  }
}

function download(file: VaultFile): void {
  void withBlob(file, (blob) => downloadBlob(blob, file.name), '下载')
}

function openExternal(file: VaultFile): void {
  void withBlob(file, (blob) => openBlobInNewTab(new Blob([blob], { type: file.mime || blob.type })), '打开')
}

async function rename(file: VaultFile): Promise<void> {
  let value: string
  try {
    const res = await ElMessageBox.prompt('输入新的文件名（保留扩展名才能正常预览）', '重命名', {
      inputValue: file.name,
      inputPattern: /\S+/,
      inputErrorMessage: '文件名不能为空',
      confirmButtonText: '保存',
      cancelButtonText: '取消'
    })
    value = res.value
  } catch {
    return
  }
  const next = sanitizeFileName(value)
  try {
    const repo = await getRepository()
    await repo.renameVaultFile(file.id, next)
    await load()
    if (activeFile.value?.id === file.id) {
      const updated = files.value.find((f) => f.id === file.id)
      if (updated) {
        activeFile.value = updated
        activeKind.value = classify(updated.name, updated.mime)
      }
    }
    ElMessage.success('已重命名')
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : '重命名失败')
  }
}

async function remove(file: VaultFile): Promise<void> {
  try {
    await ElMessageBox.confirm(`确定删除「${file.name}」吗？删除后无法恢复。`, '删除确认', {
      type: 'warning',
      confirmButtonText: '删除',
      cancelButtonText: '取消'
    })
  } catch {
    return
  }
  try {
    const repo = await getRepository()
    await repo.deleteVaultFile(file.id)
    if (activeFile.value?.id === file.id) {
      activeFile.value = null
      activeId.value = ''
      resetPreview()
    }
    await load()
    ElMessage.success('已删除')
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : '删除失败')
  }
}

async function copySql(): Promise<void> {
  try {
    await navigator.clipboard.writeText(sqlText.value)
    ElMessage.success('SQL 已复制，请到 Supabase → SQL Editor 执行')
  } catch {
    const ta = document.getElementById('vault-schema-sql') as HTMLTextAreaElement | null
    ta?.select()
    document.execCommand('copy')
    ElMessage.success('SQL 已复制')
  }
}
</script>

<template>
  <div
    class="vault-tool tb-tool-layout"
    @dragenter.prevent="onDragEnter"
    @dragover.prevent
    @dragleave.prevent="onDragLeave"
    @drop.prevent="onDrop"
  >
    <div class="vault-header">
      <div>
        <div class="tb-page-title">🗄️ {{ tool.name }}</div>
      </div>
      <div class="vault-header-actions">
        <el-input
          v-model="keyword"
          class="vault-header-search"
          placeholder="搜索文件名"
          clearable
          size="small"
          :prefix-icon="resolveIcon('Search')"
        />
        <el-select v-model="sortBy" size="small" class="vault-sort-select">
          <el-option label="最新上传" value="time" />
          <el-option label="按名称" value="name" />
          <el-option label="按大小" value="size" />
        </el-select>
        <el-button class="vault-drawer-toggle" :icon="resolveIcon('Expand')" @click="drawerOpen = true">
          列表
        </el-button>
        <span v-if="uploading" class="upload-status">上传中 {{ uploadDone }}/{{ uploadTotal }}</span>
        <el-button
          type="primary"
          :icon="resolveIcon('Upload')"
          :loading="uploading"
          :disabled="uploading"
          @click="pickFiles"
        >
          上传文件
        </el-button>
        <input ref="fileInput" type="file" multiple hidden @change="onPick" />
      </div>
    </div>

    <!-- 批量上传：进度 + 失败明细 -->
    <div v-if="uploading || uploadFailures.length > 0" class="vault-upload-panel">
      <div v-if="uploading" class="upload-progress">
        <span class="upload-progress-text">
          正在上传 {{ uploadDone }}/{{ uploadTotal }}（{{ uploadPercent }}%）
        </span>
        <el-progress :percentage="uploadPercent" :stroke-width="6" :show-text="false" />
      </div>
      <div v-if="uploadFailures.length > 0" class="upload-failures">
        <div class="upload-failures-head">
          <span>{{ uploadFailures.length }} 个文件未能上传</span>
          <el-icon class="op" title="关闭" @click="uploadFailures = []">
            <component :is="resolveIcon('Close')" />
          </el-icon>
        </div>
        <ul class="upload-failures-list">
          <li v-for="(msg, i) in uploadFailures.slice(0, 6)" :key="i" class="tb-ellipsis">{{ msg }}</li>
          <li v-if="uploadFailures.length > 6" class="upload-more">…另有 {{ uploadFailures.length - 6 }} 个</li>
        </ul>
      </div>
    </div>

    <div class="vault-content">
      <!-- 移动端抽屉遮罩 -->
      <div v-if="drawerOpen" class="vault-backdrop" @click="drawerOpen = false" />
      <!-- 左侧文件列表 -->
      <div class="vault-list" :class="{ collapsed, open: drawerOpen }" v-loading="loading">
        <button v-if="collapsed" class="vault-collapse-btn" @click="toggleCollapse">
          <el-icon :size="14"><component :is="resolveIcon('Expand')" /></el-icon>
        </button>
        <div v-else class="vault-list-top">
          <button class="vault-collapse-btn" @click="toggleCollapse">
            <el-icon :size="14"><component :is="resolveIcon('Fold')" /></el-icon>
            <span>收起列表</span>
          </button>
          <span class="vault-count">{{ filteredFiles.length }} 个文件</span>
        </div>

        <el-input
          v-if="!collapsed"
          v-model="keyword"
          class="vault-drawer-search"
          placeholder="搜索文件名"
          clearable
          size="small"
          :prefix-icon="resolveIcon('Search')"
        />

        <div
          v-for="f in filteredFiles"
          :key="f.id"
          class="vault-item"
          :class="{ active: f.id === activeId, mini: collapsed }"
          @click="openFile(f)"
        >
          <el-tooltip :content="f.name" placement="right" :disabled="!collapsed">
            <div class="vault-item-icon">
              <el-icon :size="18"><component :is="resolveIcon(kindIcon(classify(f.name, f.mime)))" /></el-icon>
            </div>
          </el-tooltip>
          <template v-if="!collapsed">
            <div class="vault-item-info">
              <div class="vault-item-name tb-ellipsis">{{ f.name }}</div>
              <div class="vault-item-meta tb-ellipsis">
                {{ formatBytes(f.size) }} · {{ formatTime(f.created_at) }}
              </div>
            </div>
            <div class="vault-item-actions" @click.stop>
              <el-icon class="op" title="下载" @click="download(f)">
                <component :is="resolveIcon('Download')" />
              </el-icon>
              <el-icon class="op" title="重命名" @click="rename(f)">
                <component :is="resolveIcon('Edit')" />
              </el-icon>
              <el-icon class="op danger" title="删除" @click="remove(f)">
                <component :is="resolveIcon('Delete')" />
              </el-icon>
            </div>
          </template>
        </div>

        <el-empty
          v-if="!loading && files.length === 0"
          description="还没有文件，点击右上角上传，或直接把文件拖进来"
          :image-size="72"
        />
        <el-empty
          v-else-if="!loading && filteredFiles.length === 0"
          description="没有匹配的文件"
          :image-size="72"
        />

        <div v-if="!collapsed && files.length > 0" class="vault-usage">
          <div class="vault-usage-text">
            共占用 {{ formatBytes(totalSize) }}
            <span class="vault-usage-hint">云端存储配额 1GB</span>
          </div>
          <el-progress
            :percentage="usagePercent"
            :show-text="false"
            :stroke-width="4"
            class="vault-usage-bar"
          />
        </div>
      </div>

      <!-- 右侧预览区 -->
      <div class="vault-viewer">
        <template v-if="activeFile">
          <div class="vault-viewer-bar">
            <el-icon :size="16"><component :is="resolveIcon(kindIcon(activeKind))" /></el-icon>
            <span class="vault-viewer-name tb-ellipsis">{{ activeFile.name }}</span>
            <span class="vault-viewer-meta tb-ellipsis">
              {{ kindLabel(activeKind) }} · {{ formatBytes(activeFile.size) }} · {{ formatTime(activeFile.created_at) }}
            </span>
            <span class="vault-bar-actions">
              <el-tooltip content="下载">
                <el-icon class="op" @click="download(activeFile)">
                  <component :is="resolveIcon('Download')" />
                </el-icon>
              </el-tooltip>
              <el-tooltip content="在新窗口打开">
                <el-icon class="op" @click="openExternal(activeFile)">
                  <component :is="resolveIcon('FullScreen')" />
                </el-icon>
              </el-tooltip>
            </span>
          </div>

          <div class="vault-preview" v-loading="previewLoading">
            <div v-if="activeKind === 'image'" class="preview-center">
              <img v-if="previewUrl" :src="previewUrl" alt="" class="preview-image" />
            </div>

            <PdfPreview v-else-if="activeKind === 'pdf' && previewBlob" :blob="previewBlob" :name="activeFile?.name" />

            <DocxPreview v-else-if="activeKind === 'word' && previewBlob" :blob="previewBlob" />

            <iframe
              v-else-if="activeKind === 'html'"
              :key="previewUrl"
              :src="previewUrl"
              class="preview-frame"
              sandbox=""
            />

            <iframe
              v-else-if="activeKind === 'markdown'"
              :key="previewHtml"
              :srcdoc="previewHtml"
              class="preview-frame"
              sandbox=""
            />

            <div v-else-if="activeKind === 'sheet'" class="preview-scroll">
              <div v-if="previewSheet && previewSheet.sheets.length > 1" class="sheet-tabs">
                <button
                  v-for="name in previewSheet.sheets"
                  :key="name"
                  class="sheet-tab"
                  :class="{ active: name === currentSheet }"
                  @click="switchSheet(name)"
                >
                  {{ name }}
                </button>
              </div>
              <table v-if="previewSheet && previewSheet.rows.length" class="sheet-table">
                <tbody>
                  <tr v-for="(row, ri) in previewSheet.rows" :key="ri">
                    <td v-for="(cell, ci) in row" :key="ci" :class="{ 'sheet-head': ri === 0 }">
                      {{ cell }}
                    </td>
                  </tr>
                </tbody>
              </table>
              <el-empty v-else description="表格内容为空" :image-size="72" />
              <div v-if="previewSheet?.truncated" class="preview-tip">
                内容较大，仅展示前 500 行 / 60 列
              </div>
            </div>

            <div
              v-else-if="activeKind === 'text' || activeKind === 'code'"
              class="preview-scroll preview-code-wrap"
            >
              <pre class="preview-code"><span
                v-for="l in previewLines"
                :key="l.n"
                class="code-line"
              ><span class="code-no">{{ l.n }}</span><span class="code-text">{{ l.line }}</span>
</span></pre>
            </div>

            <div v-else-if="activeKind === 'audio'" class="preview-center">
              <audio :src="previewUrl" controls class="preview-audio" />
            </div>

            <div v-else-if="activeKind === 'video'" class="preview-center">
              <video :src="previewUrl" controls class="preview-video" />
            </div>

            <div v-else class="preview-unsupported">
              <el-icon :size="54" color="var(--tb-text-3)">
                <component :is="resolveIcon(kindIcon(activeKind))" />
              </el-icon>
              <div class="unsupported-name tb-ellipsis">{{ activeFile.name }}</div>
              <div class="unsupported-sub">
                该格式暂不支持在线预览，可下载后用本地应用打开
              </div>
              <div class="unsupported-actions">
                <el-button type="primary" :icon="resolveIcon('Download')" @click="download(activeFile)">
                  下载文件
                </el-button>
                <el-button plain @click="openExternal(activeFile)">在新窗口打开</el-button>
              </div>
            </div>

            <div v-if="previewError" class="preview-error">{{ previewError }}</div>
          </div>
        </template>

        <el-empty
          v-else
          description="从左侧选择文件查看，也可以把文件直接拖到这个区域上传"
          class="vault-empty"
        />
      </div>
    </div>

    <!-- 拖拽遮罩 -->
    <div v-if="dragOver" class="vault-drop-mask">
      <el-icon :size="42"><component :is="resolveIcon('UploadFilled')" /></el-icon>
      <span>松开鼠标即可上传</span>
    </div>

    <!-- 未初始化数据表 / 存储桶时的引导 -->
    <el-dialog v-model="sqlDialog" title="需要先在 Supabase 初始化一次" width="680px">
      <p class="sql-tip">
        宝库需要两样东西：一张 <code>vault_files</code> 表（存文件信息）＋ 一个名为
        <code>vault</code> 的私有存储桶（存文件本体）。请复制下面的脚本，到
        <b>Supabase → SQL Editor</b> 执行一次（可重复执行，不会报错）：
      </p>
      <textarea id="vault-schema-sql" class="sql-box" :value="sqlText" readonly rows="14" />
      <p class="sql-tip sql-tip-sub">
        如果脚本执行后上传仍提示存储桶不存在，就到 <b>Storage → New bucket</b>，
        名称填 <code>vault</code>，保持 <b>Private</b> 不要勾选 public，保存即可。
      </p>
      <template #footer>
        <el-button @click="sqlDialog = false">稍后再说</el-button>
        <el-button type="primary" @click="copySql">复制 SQL</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.vault-tool {
  position: relative;
}

.vault-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--tb-space-3);
  flex-shrink: 0;
}

.vault-header-actions {
  display: flex;
  align-items: center;
  gap: var(--tb-space-3);
  flex-shrink: 0;
}

.upload-status {
  font-size: var(--tb-font-xs);
  color: var(--tb-text-3);
}

/* 批量上传面板 */
.vault-upload-panel {
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  gap: var(--tb-space-2);
  background: var(--tb-bg-1);
  border-radius: var(--tb-radius-lg);
  box-shadow: var(--tb-shadow-card);
  padding: var(--tb-space-3) var(--tb-space-4);
}

.upload-progress {
  display: flex;
  flex-direction: column;
  gap: var(--tb-space-1);
}

.upload-progress-text {
  font-size: var(--tb-font-xs);
  color: var(--tb-text-2);
}

.upload-failures {
  display: flex;
  flex-direction: column;
  gap: var(--tb-space-1);
}

.upload-failures-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: var(--tb-font-xs);
  font-weight: 600;
  color: var(--tb-danger);
}

.upload-failures-list {
  margin: 0;
  padding-left: var(--tb-space-4);
  font-size: var(--tb-font-xs);
  color: var(--tb-text-2);
  line-height: 1.7;
  max-height: 132px;
  overflow-y: auto;
}

.upload-more {
  color: var(--tb-text-3);
  list-style: none;
}

.vault-content {
  flex: 1;
  min-height: 0;
  display: flex;
  gap: var(--tb-space-4);
}

/* ---------- 左侧列表 ---------- */
.vault-list {
  width: 288px;
  flex-shrink: 0;
  background: var(--tb-bg-1);
  border-radius: var(--tb-radius-lg);
  box-shadow: var(--tb-shadow-card);
  padding: var(--tb-space-3);
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: var(--tb-space-2);
}

.vault-list.collapsed {
  width: 64px;
  padding: var(--tb-space-2);
}

.vault-collapse-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: var(--tb-space-1);
  border: 1px dashed var(--tb-border);
  background: transparent;
  color: var(--tb-text-3);
  border-radius: var(--tb-radius-md);
  padding: var(--tb-space-1) 0;
  font-size: var(--tb-font-xs);
  cursor: pointer;
  flex-shrink: 0;
  transition: all 0.16s;
}

.vault-collapse-btn:hover {
  color: var(--tb-primary);
  border-color: var(--tb-primary-light);
  background: var(--tb-primary-bg);
}

/* 列表顶行：收起按钮 + 文件数同一行 */
.vault-list-top {
  display: flex;
  align-items: center;
  gap: var(--tb-space-2);
}

.vault-list-top .vault-collapse-btn {
  flex: 1;
}

/* 列表内搜索：仅移动端抽屉显示（桌面端搜索在页头） */
.vault-drawer-search {
  display: none;
}

/* 页头搜索框宽度（桌面端） */
.vault-header-search {
  width: 150px;
}

.vault-count {
  font-size: var(--tb-font-xs);
  color: var(--tb-text-3);
  white-space: nowrap;
}

.vault-sort-select {
  width: 106px;
}

.vault-item {
  display: flex;
  align-items: center;
  gap: var(--tb-space-3);
  padding: var(--tb-space-2) var(--tb-space-3);
  border-radius: var(--tb-radius-md);
  cursor: pointer;
  border: 1px solid transparent;
  transition: all 0.16s;
}

.vault-item:hover {
  background: var(--tb-bg-2);
}

.vault-item.active {
  background: var(--tb-primary-bg);
  border-color: var(--tb-primary-light);
}

.vault-item.mini {
  justify-content: center;
  padding: var(--tb-space-2) 0;
}

.vault-item-icon {
  width: 34px;
  height: 34px;
  border-radius: var(--tb-radius-md);
  background: var(--tb-bg-2);
  color: var(--tb-primary);
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.vault-item-info {
  flex: 1;
  min-width: 0;
}

.vault-item-name {
  font-size: var(--tb-font-md);
  font-weight: 500;
  color: var(--tb-text-1);
}

.vault-item-meta {
  font-size: var(--tb-font-xs);
  color: var(--tb-text-3);
  margin-top: 2px;
}

.vault-item-actions {
  display: flex;
  gap: var(--tb-space-2);
  opacity: 0;
  transition: opacity 0.16s;
}

.vault-item:hover .vault-item-actions,
.vault-item.active .vault-item-actions {
  opacity: 1;
}

.op {
  cursor: pointer;
  color: var(--tb-text-3);
  font-size: var(--tb-font-lg);
}

.op:hover {
  color: var(--tb-primary);
}

.op.danger:hover {
  color: var(--tb-danger);
}

.vault-usage {
  margin-top: auto;
  padding-top: var(--tb-space-2);
  border-top: 1px solid var(--tb-border-light);
  display: flex;
  flex-direction: column;
  gap: var(--tb-space-1);
}

.vault-usage-text {
  font-size: var(--tb-font-xs);
  color: var(--tb-text-3);
  display: flex;
  justify-content: space-between;
  gap: var(--tb-space-2);
}

.vault-usage-hint {
  color: var(--tb-text-3);
}

/* ---------- 右侧预览 ---------- */
.vault-viewer {
  flex: 1;
  min-width: 0;
  background: var(--tb-bg-1);
  border-radius: var(--tb-radius-lg);
  box-shadow: var(--tb-shadow-card);
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.vault-viewer-bar {
  display: flex;
  align-items: center;
  gap: var(--tb-space-3);
  padding: var(--tb-space-2) var(--tb-space-4);
  border-bottom: 1px solid var(--tb-border-light);
  flex-shrink: 0;
}

.vault-viewer-name {
  font-weight: 600;
  font-size: var(--tb-font-md);
  max-width: 38%;
  flex-shrink: 0;
}

.vault-viewer-meta {
  flex: 1;
  font-size: var(--tb-font-xs);
  color: var(--tb-text-3);
}

.vault-bar-actions {
  display: flex;
  gap: var(--tb-space-3);
  flex-shrink: 0;
}

.vault-preview {
  flex: 1;
  min-height: 0;
  position: relative;
  display: flex;
  flex-direction: column;
  background: var(--tb-bg-2);
}

.preview-center {
  flex: 1;
  min-height: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: var(--tb-space-4);
  overflow: auto;
}

.preview-image {
  max-width: 100%;
  max-height: 100%;
  object-fit: contain;
  border-radius: var(--tb-radius-md);
  box-shadow: var(--tb-shadow-card);
}

.preview-frame {
  flex: 1;
  min-height: 0;
  width: 100%;
  border: none;
  background: #fff;
}

.preview-audio {
  width: min(520px, 100%);
}

.preview-video {
  max-width: 100%;
  max-height: 100%;
  border-radius: var(--tb-radius-md);
  background: #000;
}

.preview-scroll {
  flex: 1;
  min-height: 0;
  overflow: auto;
  background: #fff;
}

.preview-code-wrap {
  padding: 0;
}

.preview-code {
  margin: 0;
  padding: var(--tb-space-3) 0;
  font-family: 'SF Mono', Menlo, Consolas, monospace;
  font-size: var(--tb-font-sm);
  line-height: 1.65;
  white-space: pre;
}

.code-line {
  display: flex;
  align-items: flex-start;
}

.code-no {
  width: 52px;
  flex-shrink: 0;
  text-align: right;
  padding-right: var(--tb-space-3);
  color: var(--tb-text-3);
  user-select: none;
}

.code-text {
  flex: 1;
  white-space: pre-wrap;
  word-break: break-word;
  color: var(--tb-text-1);
}

/* 表格预览 */
.sheet-tabs {
  display: flex;
  gap: var(--tb-space-1);
  padding: var(--tb-space-2) var(--tb-space-3) 0;
  border-bottom: 1px solid var(--tb-border-light);
  position: sticky;
  top: 0;
  background: #fff;
  z-index: 1;
  overflow-x: auto;
}

.sheet-tab {
  border: none;
  background: transparent;
  padding: var(--tb-space-1) var(--tb-space-3);
  font-size: var(--tb-font-sm);
  color: var(--tb-text-2);
  cursor: pointer;
  border-radius: var(--tb-radius-sm) var(--tb-radius-sm) 0 0;
  white-space: nowrap;
}

.sheet-tab:hover {
  background: var(--tb-primary-bg);
  color: var(--tb-primary);
}

.sheet-tab.active {
  color: var(--tb-primary);
  font-weight: 600;
  box-shadow: inset 0 -2px 0 var(--tb-primary);
}

.sheet-table {
  border-collapse: collapse;
  font-size: var(--tb-font-sm);
  width: max-content;
  min-width: 100%;
}

.sheet-table td {
  border: 1px solid var(--tb-border-light);
  padding: 6px 10px;
  color: var(--tb-text-1);
  white-space: nowrap;
  max-width: 380px;
  overflow: hidden;
  text-overflow: ellipsis;
}

.sheet-table td.sheet-head {
  background: var(--tb-bg-2);
  font-weight: 600;
  position: sticky;
  top: 0;
}

.preview-tip {
  padding: var(--tb-space-2) var(--tb-space-3);
  font-size: var(--tb-font-xs);
  color: var(--tb-text-3);
  background: var(--tb-bg-2);
}

/* 不支持预览 */
.preview-unsupported {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--tb-space-3);
  padding: var(--tb-space-5);
  text-align: center;
}

.unsupported-name {
  font-size: var(--tb-font-lg);
  font-weight: 600;
  color: var(--tb-text-1);
  max-width: 90%;
}

.unsupported-sub {
  font-size: var(--tb-font-sm);
  color: var(--tb-text-3);
}

.unsupported-actions {
  display: flex;
  gap: var(--tb-space-3);
  margin-top: var(--tb-space-2);
}

.preview-error {
  position: absolute;
  left: 50%;
  bottom: var(--tb-space-4);
  transform: translateX(-50%);
  background: var(--tb-danger);
  color: #fff;
  font-size: var(--tb-font-xs);
  padding: var(--tb-space-2) var(--tb-space-4);
  border-radius: 999px;
  max-width: 90%;
}

.vault-empty {
  height: 100%;
}

/* 拖拽遮罩 */
.vault-drop-mask {
  position: absolute;
  inset: 0;
  background: rgba(24, 95, 165, 0.08);
  border: 2px dashed var(--tb-primary);
  border-radius: var(--tb-radius-lg);
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--tb-space-2);
  color: var(--tb-primary);
  font-size: var(--tb-font-lg);
  font-weight: 600;
  z-index: 20;
  pointer-events: none;
}

/* SQL 引导对话框 */
.sql-tip {
  margin: 0 0 var(--tb-space-3);
  font-size: var(--tb-font-sm);
  color: var(--tb-text-2);
  line-height: 1.7;
}

.sql-tip-sub {
  margin: var(--tb-space-3) 0 0;
  font-size: var(--tb-font-xs);
  color: var(--tb-text-3);
}

.sql-tip code {
  background: var(--tb-bg-2);
  padding: 1px 4px;
  border-radius: 4px;
  font-family: 'SF Mono', Menlo, Consolas, monospace;
}

.sql-box {
  width: 100%;
  font-family: 'SF Mono', Menlo, Consolas, monospace;
  font-size: var(--tb-font-xs);
  background: var(--tb-bg-2);
  border: 1px solid var(--tb-border);
  border-radius: var(--tb-radius-md);
  padding: var(--tb-space-3);
  color: var(--tb-text-2);
  resize: vertical;
  line-height: 1.6;
}

/* ---------- 移动端 ---------- */
/* 桌面端隐藏抽屉按钮（遮罩用 v-if 控制渲染） */
.vault-drawer-toggle {
  display: none;
}

@media (max-width: 768px) {
  .vault-content {
    flex-direction: column;
  }

  .vault-drawer-toggle {
    display: inline-flex;
  }

  .vault-backdrop {
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.4);
    z-index: 40;
  }

  .vault-list,
  .vault-list.collapsed {
    position: fixed;
    left: 0;
    top: 0;
    bottom: 0;
    z-index: 50;
    width: min(78vw, 320px);
    flex-direction: column;
    align-items: stretch;
    overflow-y: auto;
    overflow-x: hidden;
    flex-shrink: 0;
    padding: var(--tb-space-3);
    gap: var(--tb-space-2);
    background: var(--tb-bg-1);
    box-shadow: var(--tb-shadow-lg, 0 8px 32px rgba(0, 0, 0, 0.18));
    transform: translateX(-105%);
    transition: transform 0.24s ease;
  }

  .vault-list.open,
  .vault-list.collapsed.open {
    transform: translateX(0);
  }

  /* 移动端：搜索/排序/上传保留在页头（标题下方一行），不再只藏进抽屉 */
  .vault-header-actions {
    width: 100%;
    gap: var(--tb-space-2);
  }

  .vault-header-actions .vault-header-search {
    flex: 1 1 auto;
    min-width: 0;
  }

  .vault-header-actions :deep(.el-select),
  .vault-header-actions :deep(.el-button) {
    flex-shrink: 0;
  }

  .vault-drawer-search {
    display: flex;
  }

  .vault-list-top,
  .vault-usage,
  .vault-collapse-btn {
    display: none;
  }

  .vault-list :deep(.el-input) {
    width: auto;
    flex-shrink: 0;
  }

  .vault-item,
  .vault-item.mini {
    flex-shrink: 0;
    padding: var(--tb-space-3);
    gap: var(--tb-space-2);
  }

  .vault-item-info {
    max-width: none;
  }

  .vault-item-actions {
    display: none;
  }

  .vault-viewer {
    min-height: 420px;
  }

  .vault-header {
    flex-direction: column;
  }
}
</style>
