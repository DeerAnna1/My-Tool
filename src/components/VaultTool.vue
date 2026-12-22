<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import { TopRight, FolderOpened, MoreFilled, ArrowLeft, ArrowRight, FullScreen, Close } from '@element-plus/icons-vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { getRepository } from '@/data/repository'
import type { Tool, VaultFile } from '@/data/types'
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
  MAX_VAULT_FILE_SIZE,
  type PreviewKind
} from '@/utils/vault'
import { csvToSheet, isBinarySheet, parseSheet, readText, renderMarkdown, type SheetPreview } from '@/utils/preview'
import PdfPreview from '@/components/PdfPreview.vue'
import DocxPreview from '@/components/DocxPreview.vue'
import { readerHead } from '@/utils/vaultReader'
import VaultSheetPreview from './VaultSheetPreview.vue'
import VaultZoom from './VaultZoom.vue'
import VaultTextPreview from './VaultTextPreview.vue'

const props = defineProps<{ tool: Tool }>()

/* ---------------- 列表状态 ---------------- */
const files = ref<VaultFile[]>([])
const loading = ref(false)
const keyword = ref('')
const sortOptions = [
  { label: '最新上传', value: 'time' },
  { label: '按名称', value: 'name' },
  { label: '按大小', value: 'size' }
] as const
const sortBy = ref<'time' | 'name' | 'size'>('time')
const activeId = ref('')

const COLLAPSE_KEY = 'vault_list_collapsed'
const collapsed = ref(localStorage.getItem(COLLAPSE_KEY) === '1')

/** 移动端抽屉开关（二级侧边栏从左侧拉出/缩回） */
const drawerOpen = ref(false)

const totalSize = computed(() => files.value.reduce((sum, f) => sum + (f.size || 0), 0))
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
        // 按顺序上传，便于跟踪每个文件的进度与失败原因。
        await repo.uploadVaultFile(file)
        succeeded.push(file.name)
      } catch (e) {
        const msg = e instanceof Error ? e.message : '上传失败'
        failures.push(`${file.name}：${msg}`)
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
      clearActiveFile()
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : '加载宝库失败'
    ElMessage.error(msg)
  } finally {
    loading.value = false
  }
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
const previewSheet = shallowRef<SheetPreview | null>(null)
const currentSheet = ref('')
/** PDF / Word 交给画布或 DOM 渲染组件，直接保存原始 Blob */
const previewBlob = ref<Blob | null>(null)

const reader = ref<HTMLElement>()
const focusMode = ref(false)
const imageZoom = ref(1)
const activeIndex = computed(() => filteredFiles.value.findIndex(f => f.id === activeId.value))
const previous = computed(() => activeIndex.value > 0 ? filteredFiles.value[activeIndex.value - 1] : null)
const next = computed(() => activeIndex.value >= 0 ? filteredFiles.value[activeIndex.value + 1] : null)
const listArea = ref<HTMLDivElement>()
let requestId = 0
let currentObjectUrl = ''

function exitOrCloseList() {
  if (drawerOpen.value) drawerOpen.value = false
  else focusMode.value = false
}

// 专注阅读时让 Tab 键在阅读面板内循环，退出时原按钮保持焦点。
function keepFocus(event: KeyboardEvent) {
  if (!focusMode.value || !reader.value) return
  const items = reader.value.querySelectorAll<HTMLElement>(
    'button:not(:disabled), input:not(:disabled), [tabindex="0"], iframe, video[controls], audio[controls]'
  )
  const first = items[0], last = items[items.length - 1]
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault()
    last?.focus()
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault()
    first?.focus()
  }
}

function clearActiveFile() {
  activeId.value = ''
  activeFile.value = null
  focusMode.value = false
  resetPreview()
}

function releaseObjectUrl(): void {
  if (currentObjectUrl) {
    URL.revokeObjectURL(currentObjectUrl)
    currentObjectUrl = ''
  }
}

function resetPreview(): void {
  requestId++
  previewLoading.value = false
  imageZoom.value = 1
  releaseObjectUrl()
  previewUrl.value = ''
  previewHtml.value = ''
  previewText.value = ''
  previewSheet.value = null
  currentSheet.value = ''
  previewBlob.value = null
  previewError.value = ''
}

onBeforeUnmount(resetPreview)

function makeObjectUrl(blob: Blob): string {
  releaseObjectUrl()
  currentObjectUrl = URL.createObjectURL(blob)
  return currentObjectUrl
}

function markdownDoc(body: string): string {
  return `${readerHead}<base target="_blank">
<style>
  body { margin:0 auto; max-width:76ch; overflow-wrap:anywhere; padding:clamp(14px,4vw,36px); font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;
         font-size:16px; line-height:1.75; color:#2b2924; background:#fff; }
  h1,h2,h3,h4 { line-height:1.35; margin:1.4em 0 .6em; font-weight:600; }
  body > :first-child { margin-top:0; }
  h1 { font-size:24px; border-bottom:1px solid #e9e6de; padding-bottom:.3em; }
  h2 { font-size:20px; border-bottom:1px solid #eeece6; padding-bottom:.25em; }
  h3 { font-size:17px; } h4 { font-size:15px; }
  p,ul,ol,blockquote,table { margin:.7em 0; }
  a { color:#755510; }
  code { background:#f7f6f1; padding:.15em .4em; border-radius:4px; font-size:.92em;
         font-family:"SF Mono",Menlo,Consolas,monospace; }
  pre { background:#f7f6f1; padding:14px 16px; border-radius:8px; overflow:auto; }
  pre code { background:none; padding:0; }
  blockquote { border-left:3px solid #f2bf40; margin-left:0; padding:.2em 0 .2em 1em; color:#5c5851; }
  table { border-collapse:collapse; width:100%; }
  th,td { border:1px solid #e7e4dc; padding:6px 10px; text-align:left; }
  th { background:#f7f6f1; font-weight:600; }
  img { max-width:100%; }
  hr { border:none; border-top:1px solid #e9e6de; margin:1.4em 0; }
</style></head><body>${body}</body></html>`
}

async function openFile(file: VaultFile, force = false): Promise<void> {
  const fromDrawer = drawerOpen.value
  drawerOpen.value = false
  // 再点同一份文件时保留页码和滚动位置。
  if (!force && activeId.value === file.id && !previewError.value) {
    if (fromDrawer) reader.value?.focus({ preventScroll: true })
    return
  }
  activeId.value = file.id
  activeFile.value = file
  activeKind.value = classify(file.name, file.mime)
  resetPreview()
  const id = requestId
  const kind = activeKind.value
  previewLoading.value = true
  nextTick(() => {
    if (id !== requestId) return
    if (fromDrawer) reader.value?.focus({ preventScroll: true })
    else if (!focusMode.value) listArea.value?.querySelector('.entry-item.active')?.scrollIntoView({ block: 'nearest' })
  })

  try {
    const repo = await getRepository()
    if (id !== requestId) return
    const blob = await repo.readVaultFile(file)
    if (id !== requestId) return

    if (kind === 'image') {
      previewUrl.value = makeObjectUrl(new Blob([blob], { type: file.mime || 'image/*' }))
    } else if (kind === 'pdf') {
      previewBlob.value = new Blob([blob], { type: 'application/pdf' })
    } else if (kind === 'word') {
      previewBlob.value = new Blob([blob], { type: file.mime || blob.type })
    } else if (kind === 'html') {
      const html = await readText(blob)
      if (id === requestId) previewHtml.value = readerHead + html
    } else if (kind === 'audio') {
      previewUrl.value = makeObjectUrl(new Blob([blob], { type: file.mime || 'audio/mpeg' }))
    } else if (kind === 'video') {
      previewUrl.value = makeObjectUrl(new Blob([blob], { type: file.mime || 'video/mp4' }))
    } else if (kind === 'markdown') {
      const body = await renderMarkdown(await readText(blob))
      if (id === requestId) previewHtml.value = markdownDoc(body)
    } else if (kind === 'text' || kind === 'code') {
      const text = await readText(blob)
      if (id === requestId) previewText.value = text
    } else if (kind === 'sheet') {
      const sheet = isBinarySheet(file.name) ? await parseSheet(blob) : csvToSheet(await readText(blob))
      if (id !== requestId) return
      previewBlob.value = blob
      previewSheet.value = sheet
      currentSheet.value = sheet.sheets[0] ?? ''
    }
  } catch (e) {
    if (id === requestId) previewError.value = e instanceof Error ? e.message : '文件读取失败'
  } finally {
    if (id === requestId) previewLoading.value = false
  }
}

async function switchSheet(name: string): Promise<void> {
  if (!previewBlob.value || name === currentSheet.value || previewLoading.value) return
  const id = ++requestId
  previewLoading.value = true
  try {
    const sheet = await parseSheet(previewBlob.value, name)
    if (id !== requestId) return
    previewSheet.value = sheet
    currentSheet.value = name
  } catch (e) {
    if (id === requestId) ElMessage.error(e instanceof Error ? e.message : '切换工作表失败')
  } finally {
    if (id === requestId) previewLoading.value = false
  }
}

/* ---------------- 文件操作 ---------------- */
async function withBlob(file: VaultFile, fn: (blob: Blob) => void, action: string): Promise<void> {
  try {
    const repo = await getRepository()
    const blob = activeFile.value?.id === file.id && previewBlob.value ? previewBlob.value : await repo.readVaultFile(file)
    fn(blob)
  } catch (e) {
    ElMessage.error(`${action}失败：${e instanceof Error ? e.message : '未知错误'}`)
  }
}

function download(file: VaultFile): void {
  void withBlob(file, (blob) => downloadBlob(blob, file.name), '下载')
}

function openExternal(file: VaultFile): void {
  void withBlob(file, (blob) => {
    const mime = (file.mime || blob.type).split(';')[0].trim().toLowerCase()
    const content = blob.slice(0, blob.size, mime || 'application/octet-stream')
    if (mime === 'text/html' || mime.endsWith('xml') || classify(file.name, mime) === 'html') {
      // 在新窗口中也隔离用户上传的活动内容，保持与内嵌预览相同的限制。
      const html = mime === 'text/html' || classify(file.name, mime) === 'html'
      const source = URL.createObjectURL(html ? new Blob([readerHead, content], { type: 'text/html' }) : content)
      const frame = document.createElement('iframe')
      frame.setAttribute('sandbox', '')
      frame.src = source
      frame.style.cssText = 'border:0;width:100%;height:100%;position:fixed;inset:0'
      openBlobInNewTab(new Blob(['<!doctype html><meta charset="utf-8">', frame.outerHTML], { type: 'text/html' }))
      window.setTimeout(() => URL.revokeObjectURL(source), 60000)
    } else {
      openBlobInNewTab(content)
    }
  }, '打开')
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
        if (classify(updated.name, updated.mime) !== activeKind.value) await openFile(updated, true)
        else activeFile.value = updated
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
      clearActiveFile()
    }
    await load()
    ElMessage.success('已删除')
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : '删除失败')
  }
}

</script>

<template>
  <div
    class="vault-tool tb-tool-layout"
    @keydown.esc="exitOrCloseList"
    @dragenter.prevent="onDragEnter"
    @dragover.prevent
    @dragleave.prevent="onDragLeave"
    @drop.prevent="onDrop"
  >
    <div class="panel-header">
      <h1 class="tb-page-title">{{ tool.name }}</h1>
      <div class="panel-actions">
        <el-input
          v-model="keyword"
          class="vault-search desktop-only"
          placeholder="搜索文件名"
          aria-label="搜索文件名"
          clearable
          :prefix-icon="resolveIcon('Search')"
        />
        <el-select v-model="sortBy" aria-label="文件排序" class="vault-sort desktop-only">
          <el-option v-for="order in sortOptions" :key="order.value" :label="order.label" :value="order.value" />
        </el-select>
        <el-button v-if="files.length" class="drawer-only" :icon="resolveIcon('Expand')" :aria-expanded="drawerOpen" aria-controls="vault-list" @click="drawerOpen = true">
          列表
        </el-button>
        <el-button type="primary" :icon="resolveIcon('Upload')" :loading="uploading" :disabled="uploading" @click="pickFiles">
          上传文件
        </el-button>
        <input ref="fileInput" type="file" multiple hidden @change="onPick" />
      </div>
    </div>

    <!-- 批量上传：进度 + 失败明细 -->
    <div v-if="uploading || uploadFailures.length > 0" class="vault-upload-panel" aria-live="polite">
      <div v-if="uploading" class="upload-progress">
        <span class="upload-progress-text">
          正在上传 {{ uploadDone }}/{{ uploadTotal }}（{{ uploadPercent }}%）
        </span>
        <el-progress :percentage="uploadPercent" :stroke-width="6" :show-text="false" />
      </div>
      <div v-if="uploadFailures.length > 0" class="upload-failures">
        <div class="upload-failures-head">
          <span>{{ uploadFailures.length }} 个文件未能上传</span>
          <button class="op" type="button" aria-label="关闭提示" @click="uploadFailures = []">
            <el-icon><component :is="resolveIcon('Close')" /></el-icon>
          </button>
        </div>
        <ul class="upload-failures-list">
          <li v-for="(msg, i) in uploadFailures.slice(0, 6)" :key="i" class="tb-ellipsis">{{ msg }}</li>
          <li v-if="uploadFailures.length > 6" class="upload-more">…另有 {{ uploadFailures.length - 6 }} 个</li>
        </ul>
      </div>
    </div>

    <div class="panel-content">
      <div v-if="drawerOpen" class="drawer-backdrop drawer-only" @click="drawerOpen = false" />
      <section id="vault-list" class="list-panel" aria-label="文件列表" :class="{ collapsed, open: drawerOpen }" v-loading="loading">
        <div class="list-heading">
          <h2>{{ keyword.trim() ? '搜索结果' : '全部文件' }}</h2>
          <span class="list-count">{{ filteredFiles.length }}</span>
          <button type="button" class="op desktop-only" :title="collapsed ? '展开列表' : '收起列表'" :aria-expanded="!collapsed" @click="toggleCollapse">
            <el-icon><component :is="resolveIcon(collapsed ? 'Expand' : 'Fold')" /></el-icon>
          </button>
          <button type="button" class="op drawer-only" aria-label="关闭文件列表" @click="drawerOpen = false">
            <el-icon><component :is="resolveIcon('Close')" /></el-icon>
          </button>
        </div>

        <div class="drawer-only vault-filters">
          <el-input
            v-model="keyword"
            class="vault-search"
            placeholder="搜索文件名"
            aria-label="搜索文件名"
            clearable
            :prefix-icon="resolveIcon('Search')"
          />
          <el-select v-model="sortBy" aria-label="文件排序" class="vault-sort">
            <el-option v-for="order in sortOptions" :key="order.value" :label="order.label" :value="order.value" />
          </el-select>
        </div>
        <div ref="listArea" class="entry-scroll">
          <div
            v-for="f in filteredFiles"
            :key="f.id"
            class="entry-item"
            :class="{ active: f.id === activeId }"
          >
            <button type="button" class="entry-main" :title="f.name" :aria-label="f.name" :aria-pressed="f.id === activeId" @click="openFile(f)">
              <span class="entry-icon" :data-kind="classify(f.name, f.mime)">
                <el-icon :size="19"><component :is="resolveIcon(kindIcon(classify(f.name, f.mime)))" /></el-icon>
              </span>
              <span class="entry-info">
                <span class="entry-name tb-ellipsis">{{ f.name }}</span>
                <span class="entry-meta tb-ellipsis" :title="formatTime(f.created_at)">
                  {{ formatBytes(f.size) }} · {{ formatTime(f.created_at).slice(0, 10) }}
                </span>
              </span>
            </button>
            <el-dropdown trigger="click" placement="bottom-end">
              <button type="button" class="op" :aria-label="'管理文件 ' + f.name" title="管理文件">
                <el-icon><MoreFilled /></el-icon>
              </button>
              <template #dropdown>
                <el-dropdown-menu>
                  <el-dropdown-item :icon="resolveIcon('Download')" @click="download(f)">下载</el-dropdown-item>
                  <el-dropdown-item :icon="resolveIcon('Edit')" @click="rename(f)">重命名</el-dropdown-item>
                  <el-dropdown-item :icon="resolveIcon('Delete')" class="danger" @click="remove(f)">删除</el-dropdown-item>
                </el-dropdown-menu>
              </template>
            </el-dropdown>
          </div>
          <div v-if="!loading && !filteredFiles.length" class="list-message">
            <template v-if="files.length">
              <p>没有匹配的文件</p>
              <el-button text @click="keyword = ''">清空搜索</el-button>
            </template>
            <p v-else>上传的文件会出现在这里</p>
          </div>
        </div>
        <div class="list-footer">
          <span>已用 {{ formatBytes(totalSize) }}</span>
          <span>单文件上限 {{ formatBytes(MAX_VAULT_FILE_SIZE) }}</span>
        </div>
      </section>

      <section ref="reader" class="viewer-panel" aria-label="文件预览" tabindex="-1"
        :class="{ 'focus-mode': focusMode }" :role="focusMode ? 'dialog' : 'region'"
        :aria-modal="focusMode ? true : undefined" @keydown.tab="keepFocus">
        <template v-if="activeFile">
          <div class="preview-heading">
            <div v-if="activeIndex !== -1 && filteredFiles.length > 1" class="file-nav">
              <button type="button" class="op" :disabled="!previous" aria-label="上一个文件"
                :title="previous ? '上一个文件 · ' + previous.name : '已到第一份'" @click="previous && openFile(previous)">
                <el-icon><ArrowLeft /></el-icon>
              </button>
              <button type="button" class="op" :disabled="!next" aria-label="下一个文件"
                :title="next ? '下一个文件 · ' + next.name : '已到最后一份'" @click="next && openFile(next)">
                <el-icon><ArrowRight /></el-icon>
              </button>
            </div>
            <div class="entry-info" aria-live="polite">
              <span class="preview-name tb-ellipsis" :title="activeFile.name">{{ activeFile.name }}</span>
              <span class="preview-meta tb-ellipsis">
                <template v-if="activeIndex !== -1">{{ activeIndex + 1 }}/{{ filteredFiles.length }} · </template>
                {{ kindLabel(activeKind) }} · {{ formatBytes(activeFile.size) }} · {{ formatTime(activeFile.created_at) }}
              </span>
            </div>
            <div class="panel-actions">
              <button type="button" class="op focus-toggle" :title="focusMode ? '退出专注阅读 (Esc)' : '专注阅读'"
                :aria-label="focusMode ? '退出专注阅读' : '专注阅读'" :aria-pressed="focusMode"
                @click="focusMode = !focusMode">
                <el-icon><Close v-if="focusMode" /><FullScreen v-else /></el-icon>
                <span>{{ focusMode ? '退出' : '专注阅读' }}</span>
              </button>
              <button type="button" class="op" title="下载文件" aria-label="下载文件" @click="download(activeFile)">
                <el-icon><component :is="resolveIcon('Download')" /></el-icon>
              </button>
              <button type="button" class="op" title="在新窗口打开" aria-label="在新窗口打开" @click="openExternal(activeFile)">
                <el-icon><TopRight /></el-icon>
              </button>
            </div>
          </div>
          <div class="vault-preview" v-loading="previewLoading" :key="activeId">
            <div v-if="previewError" class="preview-unsupported" role="alert">
              <p>{{ previewError }}</p>
              <el-button @click="openFile(activeFile, true)">重新加载</el-button>
            </div>
            <div v-else-if="previewLoading && !previewSheet" aria-label="正在加载文件" />
            <template v-else-if="activeKind === 'image'">
              <div class="image-bar">
                <VaultZoom v-model="imageZoom" label="适宽" />
              </div>
              <div class="preview-scroll image-scroll" role="region" aria-label="图片阅读" tabindex="0">
                <img :src="previewUrl" :alt="activeFile.name" class="preview-image" :style="{width: imageZoom * 100 + '%'}"
                  @error="previewError = '浏览器无法显示这张图片，可下载后查看。'" />
              </div>
            </template>

            <PdfPreview v-else-if="activeKind === 'pdf' && previewBlob" :blob="previewBlob" :name="activeFile?.name" />

            <DocxPreview v-else-if="activeKind === 'word' && previewBlob" :blob="previewBlob" :name="activeFile.name" />

            <iframe
              v-else-if="activeKind === 'html' || activeKind === 'markdown'"
              :srcdoc="previewHtml"
              class="preview-frame"
              :title="activeFile.name"
              sandbox=""
            />

            <template v-else-if="activeKind === 'sheet'">
              <div v-if="previewSheet && previewSheet.sheets.length > 1" class="sheet-tabs">
                <button
                  v-for="name in previewSheet.sheets"
                  :key="name"
                  class="sheet-tab"
                  :class="{ active: name === currentSheet }" :aria-pressed="name === currentSheet" type="button"
                  @click="switchSheet(name)"
                >
                  {{ name }}
                </button>
              </div>
              <VaultSheetPreview v-if="previewSheet" :key="currentSheet" :sheet="previewSheet" :name="currentSheet" />
            </template>

            <VaultTextPreview v-else-if="activeKind === 'text' || activeKind === 'code'"
              :text="previewText" :code="activeKind === 'code'" />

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
                暂不支持预览此格式，请下载后打开。
              </div>
              <div class="unsupported-actions">
                <el-button type="primary" :icon="resolveIcon('Download')" @click="download(activeFile)">
                  下载文件
                </el-button>
                <el-button plain @click="openExternal(activeFile)">在新窗口打开</el-button>
              </div>
            </div>
          </div>
        </template>

        <div v-else-if="!loading" class="empty-view">
          <div class="empty-symbol"><el-icon :size="40"><FolderOpened /></el-icon></div>
          <strong>{{ files.length ? '选择文件开始预览' : '还没有文件' }}</strong>
          <p class="desktop-only">将文件拖到这里上传，每个文件最多 {{ formatBytes(MAX_VAULT_FILE_SIZE) }}。</p>
          <p v-if="!files.length" class="drawer-only">可一次选择多个文件，每个文件最多 {{ formatBytes(MAX_VAULT_FILE_SIZE) }}。</p>
          <el-button v-if="files.length" class="drawer-only" :icon="resolveIcon('Files')" @click="drawerOpen = true">浏览文件</el-button>
          <el-button v-else :icon="resolveIcon('Upload')" type="primary" :loading="uploading" @click="pickFiles">上传文件</el-button>
        </div>
      </section>
    </div>

    <!-- 拖拽遮罩 -->
    <div v-if="dragOver" class="vault-drop-mask">
      <el-icon :size="42"><component :is="resolveIcon('UploadFilled')" /></el-icon>
      <span>松开鼠标即可上传</span>
    </div>

  </div>
</template>

<style scoped src="@/styles/itemPanels.css"></style>
<style scoped>
.vault-tool {
  position: relative;
}

.viewer-panel {
  container-type: inline-size;
}

.viewer-panel.focus-mode {
  position: fixed;
  inset: 0;
  z-index: 1800;
  border: 0;
  border-radius: 0;
  padding: env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left);
}

.file-nav {
  display: flex;
  gap: 1px;
}

.file-nav .op:disabled {
  opacity: .35;
  background: transparent;
  cursor: default;
}

.focus-toggle {
  background: var(--tb-paper);
  gap: 6px;
  padding-inline: 10px;
}

.focus-toggle span {
  font-size: 14px;
  font-weight: 550;
}

@container (max-width: 530px) {
  .focus-toggle span { display: none; }
  .preview-heading .op { padding: 0; min-width: 34px; }
  .preview-heading .panel-actions { gap: 0; }
}

.vault-filters {
  padding: 12px 12px 4px;
  align-items: center;
  gap: var(--tb-space-2);
}

.vault-search {
  width: clamp(165px, 16vw, 240px);
}

.vault-filters .vault-search {
  flex: 1;
  min-width: 0;
}

.vault-sort {
  width: 110px;
}

.vault-sort :deep(.el-select__wrapper),
.vault-search :deep(.el-input__wrapper) {
  min-height: 38px;
}

.list-footer {
  justify-content: space-between;
  flex-wrap: wrap;
  font-variant-numeric: tabular-nums;
}

.entry-icon {
  border-color: transparent;
  background: var(--tb-bg-2);
}

.entry-icon[data-kind="pdf"] {
  background: #ffe8de;
  color: #a4482c;
}

.entry-icon:is([data-kind="sheet"], [data-kind="image"]) {
  background: #e3f0e5;
  color: #376448;
}

.entry-icon:is([data-kind="audio"], [data-kind="video"], [data-kind="word"]) {
  background: #eeebfc;
  color: #624993;
}

.entry-icon[data-kind="archive"] {
  background: var(--tb-primary-bg);
  color: #74500b;
}

/* 批量上传面板 */
.vault-upload-panel {
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  gap: var(--tb-space-2);
  background: var(--tb-bg-1);
  border: 1px solid var(--tb-border);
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
  font-size: var(--tb-font-sm);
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
  font-size: var(--tb-font-sm);
  font-weight: 600;
  color: var(--tb-danger);
}

.upload-failures-list {
  margin: 0;
  padding-left: var(--tb-space-4);
  font-size: var(--tb-font-sm);
  color: var(--tb-text-2);
  line-height: 1.7;
  max-height: 132px;
  overflow-y: auto;
}

.upload-more {
  color: var(--tb-text-3);
  list-style: none;
}

.vault-preview {
  flex: 1;
  min-height: 0;
  min-width: 0;
  overflow: hidden;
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

.image-bar {
  display: flex;
  justify-content: flex-end;
  padding: 4px 10px;
  background: white;
  border-bottom: 1px solid var(--tb-border-light);
}

.image-scroll {
  background: #ecece7;
  padding: 12px;
}

.preview-image {
  display: block;
  margin: 0 auto;
  height: auto;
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
  min-width: 0;
  overflow: auto;
  overscroll-behavior: contain;
  -webkit-overflow-scrolling: touch;
  scrollbar-gutter: stable;
}

.preview-scroll:focus-visible {
  outline: 2px solid #aa670c;
  outline-offset: -2px;
}

/* 表格预览 */
.sheet-tabs {
  display: flex;
  flex: none;
  gap: var(--tb-space-1);
  padding: var(--tb-space-2) var(--tb-space-3) 0;
  border-bottom: 1px solid var(--tb-border-light);
  background: #fff;
  overflow-x: auto;
}

.sheet-tab {
  border: none;
  background: transparent;
  padding: var(--tb-space-2) var(--tb-space-3);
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
  box-shadow: inset 0 -3px 0 var(--tb-accent);
}

/* 不支持预览 */
.preview-unsupported {
  flex: 1;
  min-height: 0;
  overflow-wrap: anywhere;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--tb-space-3);
  padding: var(--tb-space-5);
  overflow: auto;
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

.unsupported-actions .el-button {
  margin-left: 0;
}

.unsupported-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: var(--tb-space-3);
  margin-top: var(--tb-space-2);
}

/* 拖拽遮罩 */
.vault-drop-mask {
  position: absolute;
  inset: 0;
  background: rgb(255 246 204 / 92%);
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
  z-index: 120;
  pointer-events: none;
}
</style>
