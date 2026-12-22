<script setup lang="ts">
/**
 * 备忘录：Markdown 编辑器 + 实时预览 + 语音录音
 *
 * 设计取舍：
 * - 不用重型富文本编辑器（ProseMirror/Tiptap 动辄 300KB+，且中文输入法/移动端坑多），
 *   而是「Markdown 源码 + 双向预览」，这样 1. 2. 3. 和 • 这种列表本身就长在语法里，
 *   存进数据库也是纯文本，导出/迁移/搜索都简单。
 * - 图片/音频/视频附件不塞进正文（base64 会让一行数据膨胀到几十 MB），
 *   附件单独存入云端文件存储，正文只留 `asset:{id}` 占位，
 *   渲染前换成临时 blob URL —— 既省数据库体积，也不会因为重新加载而失效。
 * - 录音用浏览器原生 MediaRecorder，录完直接当附件上传，正文插入 <audio controls>。
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { CircleCheck, Document, Link, List, Notebook, Search } from '@element-plus/icons-vue'
import { getRepository } from '@/data/repository'
import DOMPurify from 'dompurify'
import type { Note, NoteAttachment, Tool } from '@/data/types'
import { resolveIcon } from '@/utils/iconMap'
import { renderMarkdown } from '@/utils/preview'
import {
  continueList,
  indentSelection,
  markdownSummary,
  stripLinePrefix,
  toggleLinePrefix,
  wrapSelection,
  type EditResult
} from '@/utils/markdownEdit'
import { formatTimeFull } from '@/utils/vault'

const props = defineProps<{ tool: Tool }>()

/** 延续旧备忘录的 UUID 格式，便于导入后继续编辑。 */
function newId(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0
    const v = c === 'x' ? r : (r & 0x3) | 0x8
    return v.toString(16)
  })
}

/* ==================== 列表 ==================== */

const notes = ref<Note[]>([])
const loading = ref(false)
const keyword = ref('')
const activeId = ref('')

/** 选中条目并收起移动端抽屉 */
function selectNote(n: Note): void {
  activeId.value = n.id
  drawerOpen.value = false
}

/** 移动端抽屉开关（二级侧边栏从左侧拉出/缩回） */
const drawerOpen = ref(false)

const filteredNotes = computed(() => {
  const kw = keyword.value.trim().toLowerCase()
  const list = kw
    ? notes.value.filter(
        (n) => n.title.toLowerCase().includes(kw) || n.content.toLowerCase().includes(kw)
      )
    : [...notes.value]
  list.sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1
    return a.updated_at < b.updated_at ? 1 : -1
  })
  return list
})

const current = computed(() => notes.value.find((n) => n.id === activeId.value) ?? null)

async function load(): Promise<void> {
  loading.value = true
  try {
    const repo = await getRepository()
    notes.value = await repo.getNotes()
    if (!activeId.value && notes.value.length > 0) {
      activeId.value = filteredNotes.value[0]?.id ?? notes.value[0].id
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : '加载备忘录失败'
    ElMessage.error(msg)
  } finally {
    loading.value = false
  }
}

onMounted(load)

/** 摘要：去掉 Markdown 记号后的前若干字，列表里当作预览 */
function summary(note: Note): string {
  return markdownSummary(note.content) || '空白备忘录'
}

function noteTitle(note: Note): string {
  return note.title.trim() || '无标题备忘录'
}

/* ==================== 编辑状态 ==================== */

const title = computed({
  get: () => current.value?.title ?? '',
  set: (v: string) => {
    if (!current.value || current.value.title === v) return
    current.value.title = v
    markDirty()
  }
})

const content = computed({
  get: () => current.value?.content ?? '',
  set: (v: string) => {
    if (!current.value || current.value.content === v) return
    current.value.content = v
    markDirty()
    schedulePreviewRender()
  }
})

const charCount = computed(() => content.value.length)
const saveState = ref<'idle' | 'saving' | 'saved' | 'error'>('idle')
let saveTimer: number | undefined

// 防抖保存始终绑定到实际编辑的备忘录，避免切换时误写另一条记录。
let pendingNote: Note | null = null

function markDirty(): void {
  const note = current.value
  if (!note) return
  if (pendingNote && pendingNote !== note) void saveNow(pendingNote)
  pendingNote = note
  saveState.value = 'idle'
  if (saveTimer) window.clearTimeout(saveTimer)
  saveTimer = window.setTimeout(() => { void saveNow(note) }, 900)
}

async function saveNow(note = current.value): Promise<void> {
  if (!note) return
  if (pendingNote === note) {
    if (saveTimer) window.clearTimeout(saveTimer)
    pendingNote = null
  }
  if (!notes.value.includes(note)) return
  const empty = !note.title.trim() && !note.content.trim() && note.attachments.length === 0
  if (empty) return
  if (current.value === note) saveState.value = 'saving'
  try {
    const repo = await getRepository()
    note.updated_at = new Date().toISOString()
    await repo.upsertNote(note)
    if (current.value === note && !pendingNote) saveState.value = 'saved'
  } catch (e) {
    if (current.value === note && !pendingNote) saveState.value = 'error'
    ElMessage.error(e instanceof Error ? e.message : '保存失败')
  }
}

const saveStateText = computed(() => {
  if (saveState.value === 'saving') return '保存中…'
  if (saveState.value === 'saved') return '已保存'
  if (saveState.value === 'error') return '保存失败'
  return '未保存'
})

/** 当前编辑条目的最后更新时间，精确到秒 */
const updatedText = computed(() => {
  const n = notes.value.find((x) => x.id === activeId.value)
  if (!n) return '—'
  return formatTimeFull(n.updated_at)
})

async function newNote(): Promise<void> {
  drawerOpen.value = false
  if (viewMode.value === 'preview') viewMode.value = 'edit'
  const now = new Date().toISOString()
  const note: Note = {
    id: newId(),
    title: '',
    content: '',
    pinned: false,
    attachments: [],
    created_at: now,
    updated_at: now
  }
  notes.value.unshift(note)
  activeId.value = note.id
  keyword.value = ''
  await nextTick()
  textareaRef.value?.focus()
}

async function removeNote(note: Note): Promise<void> {
  try {
    await ElMessageBox.confirm(
      `确定删除「${noteTitle(note)}」吗？其中的图片、录音等附件也会一并删除，无法恢复。`,
      '删除确认',
      { type: 'warning', confirmButtonText: '删除', cancelButtonText: '取消' }
    )
  } catch {
    return
  }
  try {
    const repo = await getRepository()
    await repo.deleteNote(note.id)
    notes.value = notes.value.filter((n) => n.id !== note.id)
    if (activeId.value === note.id) {
      activeId.value = filteredNotes.value[0]?.id ?? ''
    }
    ElMessage.success('已删除')
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : '删除失败')
  }
}

async function togglePin(note: Note): Promise<void> {
  note.pinned = !note.pinned
  // 空草稿不落库，置顶也没有意义
  if (!note.title.trim() && !note.content.trim() && note.attachments.length === 0) return
  try {
    const repo = await getRepository()
    await repo.upsertNote(note)
    ElMessage.success(note.pinned ? '已置顶' : '已取消置顶')
  } catch (e) {
    note.pinned = !note.pinned
    ElMessage.error(e instanceof Error ? e.message : '操作失败')
  }
}

/* ==================== 编辑器：选区与 Markdown 语法 ==================== */

const textareaRef = ref<HTMLTextAreaElement | null>(null)

function focusRange(start: number, end = start): void {
  const ta = textareaRef.value
  if (!ta) return
  nextTick(() => {
    ta.focus()
    ta.setSelectionRange(start, end)
  })
}

/** 当前选区（textarea 失焦后 selectionStart 仍保留，工具栏按钮可以安全调用） */
function currentRange(): { start: number; end: number } {
  const ta = textareaRef.value
  if (!ta) {
    const len = content.value.length
    return { start: len, end: len }
  }
  return { start: ta.selectionStart, end: ta.selectionEnd }
}

/** 应用一次纯函数编辑结果：写回内容并恢复选区 */
function applyEdit(edit: EditResult): void {
  content.value = edit.value
  focusRange(edit.start, edit.end)
}

/** 选区包裹：**粗体**、*斜体*、`代码`、~~删除线~~ */
function applyWrap(before: string, after: string, placeholder: string): void {
  const { start, end } = currentRange()
  applyEdit(wrapSelection(content.value, start, end, before, after, placeholder))
}

/**
 * 行级标记切换（有序列表 / 无序列表 / 任务列表 / 引用 / 标题）
 * 已在同一标记中 → 取消；否则替换成目标标记
 */
function applyBlock(make: (i: number) => string, detect: RegExp): void {
  const { start, end } = currentRange()
  applyEdit(toggleLinePrefix(content.value, start, end, make, detect))
}

const olDetect = /^\s*\d+[.)]\s+/
const ulDetect = /^\s*[-*+]\s+(?!\[[ xX]\]\s)/
const taskDetect = /^\s*[-*+]\s+\[[ xX]\]\s+/
const quoteDetect = /^\s*>\s?/
const headingDetect = /^\s*#{1,6}\s+/

function insertOrderedList(): void {
  applyBlock((i) => `${i + 1}. `, olDetect)
}
function insertBulletList(): void {
  applyBlock(() => '- ', ulDetect)
}
function insertTaskList(): void {
  applyBlock(() => '- [ ] ', taskDetect)
}
function insertQuote(): void {
  applyBlock(() => '> ', quoteDetect)
}
function insertHeading(level: 1 | 2 | 3): void {
  applyBlock(() => '#'.repeat(level) + ' ', headingDetect)
}
function insertPlain(): void {
  const { start, end } = currentRange()
  applyEdit(stripLinePrefix(content.value, start, end))
}

/** 下拉菜单的命令统一入口：数字表示标题级别，'p' 表示还原正文 */
function onHeadingCommand(cmd: number | string): void {
  if (cmd === 1 || cmd === 2 || cmd === 3) insertHeading(cmd)
  else insertPlain()
}

/** 在光标处插入片段 */
function insertSnippet(text: string): void {
  const ta = textareaRef.value
  const val = content.value
  if (!ta) {
    content.value = val + text
    return
  }
  const start = ta.selectionStart
  const end = ta.selectionEnd
  content.value = val.slice(0, start) + text + val.slice(end)
  focusRange(start + text.length)
}

function insertDivider(): void {
  insertSnippet('\n---\n\n')
}

function insertCodeBlock(): void {
  const ta = textareaRef.value
  if (!ta) return
  const start = ta.selectionStart
  const end = ta.selectionEnd
  const val = content.value
  const selected = val.slice(start, end)
  const body = selected || '在此输入代码'
  insertSnippet('\n```\n' + body + '\n```\n')
}

async function insertLink(): Promise<void> {
  let url = ''
  try {
    const res = await ElMessageBox.prompt('粘贴网址（可留空，稍后补）', '插入链接', {
      inputPlaceholder: 'https://example.com',
      confirmButtonText: '插入',
      cancelButtonText: '取消'
    })
    url = res.value.trim()
  } catch {
    return
  }
  if (!url) url = 'https://'
  if (!/^https?:\/\//i.test(url) && !url.startsWith('mailto:')) url = 'https://' + url
  const ta = textareaRef.value
  const selected = ta ? content.value.slice(ta.selectionStart, ta.selectionEnd) : ''
  applyWrap('[', `](${url})`, selected || '链接文字')
}

/** 表格模板：3 列 1 行空白，表头可直接改 */
function insertTable(): void {
  insertSnippet('\n| 列 1 | 列 2 | 列 3 |\n| --- | --- | --- |\n|  |  |  |\n\n')
}

/* ==================== 附件：图片 / 视频 / 音频 / 录音 ==================== */

type AssetKind = 'image' | 'video' | 'audio'

const assetInput = ref<HTMLInputElement | null>(null)
const pendingKind = ref<AssetKind>('image')
const assetBusy = ref(false)

function pickAsset(kind: AssetKind): void {
  if (!current.value) {
    ElMessage.warning('请先新建或选择一条备忘录')
    return
  }
  pendingKind.value = kind
  assetInput.value?.click()
}

function onAssetPick(e: Event): void {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (file) void insertAsset(file, pendingKind.value)
}

function assetSnippet(att: NoteAttachment, kind: AssetKind): string {
  if (kind === 'image') return `\n![${att.name}](asset:${att.id})\n`
  if (kind === 'video') {
    return `\n<video controls playsinline src="asset:${att.id}" style="max-width:100%;border-radius:8px"></video>\n`
  }
  return `\n<audio controls src="asset:${att.id}" style="width:100%;max-width:420px"></audio>\n`
}

async function insertAsset(file: File, kind: AssetKind): Promise<void> {
  const note = current.value
  if (!note) return
  assetBusy.value = true
  try {
    const repo = await getRepository()
    const att = await repo.uploadNoteAsset(note.id, file)
    note.attachments = [...note.attachments, att]
    const snippet = assetSnippet(att, kind)
    if (current.value === note) insertSnippet(snippet)
    else note.content += snippet
    await saveNow(note)
    ElMessage.success('附件已插入')
  } catch (e) {
    const msg = e instanceof Error ? e.message : '附件上传失败'
    ElMessage.error(msg)
  } finally {
    assetBusy.value = false
  }
}

/* ==================== 录音 ==================== */

const recording = ref(false)
const recordSeconds = ref(0)
const micBusy = ref(false)
let recorder: MediaRecorder | null = null
let recordStream: MediaStream | null = null
let recordChunks: Blob[] = []
let recordTimer: number | undefined

const recordClock = computed(() => {
  const m = Math.floor(recordSeconds.value / 60)
  const s = recordSeconds.value % 60
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
})

function releaseStream(): void {
  recordStream?.getTracks().forEach((t) => t.stop())
  recordStream = null
}

function pickAudioMime(): string {
  const list = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus']
  for (const m of list) {
    if (typeof MediaRecorder.isTypeSupported === 'function' && MediaRecorder.isTypeSupported(m)) return m
  }
  return ''
}

async function startRecord(): Promise<void> {
  if (!current.value) {
    ElMessage.warning('请先新建或选择一条备忘录')
    return
  }
  if (typeof MediaRecorder === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    ElMessage.error('当前浏览器不支持录音：请用 Chrome / Edge / Safari 14.1+（且必须是 https 页面）')
    return
  }
  micBusy.value = true
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
    recordStream = stream
    const mime = pickAudioMime()
    recorder = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream)
    recordChunks = []
    recorder.ondataavailable = (ev: BlobEvent) => {
      if (ev.data.size > 0) recordChunks.push(ev.data)
    }
    recorder.onstop = () => {
      void finishRecord()
    }
    recorder.start()
    recording.value = true
    recordSeconds.value = 0
    recordTimer = window.setInterval(() => {
      recordSeconds.value++
    }, 1000)
  } catch (e) {
    const msg = e instanceof Error ? e.message : '未知错误'
    ElMessage.error(
      /denied|NotAllowed/i.test(msg)
        ? '麦克风权限被拒绝：请在浏览器地址栏左侧的权限设置里允许麦克风，再试一次'
        : `无法录音：${msg}`
    )
    releaseStream()
  } finally {
    micBusy.value = false
  }
}

function stopRecord(): void {
  if (recordTimer) {
    window.clearInterval(recordTimer)
    recordTimer = undefined
  }
  if (recorder && recorder.state !== 'inactive') recorder.stop()
}

async function finishRecord(): Promise<void> {
  const note = current.value
  const mime = recorder?.mimeType || 'audio/webm'
  recording.value = false
  recorder = null
  releaseStream()
  if (!note || recordChunks.length === 0) {
    recordChunks = []
    return
  }
  const blob = new Blob(recordChunks, { type: mime })
  recordChunks = []
  const ext = mime.includes('mp4') ? 'm4a' : mime.includes('ogg') ? 'ogg' : 'webm'
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`
  const file = new File([blob], `录音-${stamp}.${ext}`, { type: mime })
  await insertAsset(file, 'audio')
}

function toggleRecord(): void {
  if (recording.value) stopRecord()
  else void startRecord()
}

/* ==================== 预览 ==================== */

const viewMode = ref<'edit' | 'split' | 'preview'>(
  (localStorage.getItem('note_view_mode') as 'edit' | 'split' | 'preview') || (window.matchMedia('(max-width: 768px)').matches ? 'edit' : 'split')
)

function setViewMode(mode: 'edit' | 'split' | 'preview'): void {
  viewMode.value = mode
  localStorage.setItem('note_view_mode', mode)
}

const previewHtml = ref('')
const previewLoading = ref(false)
let previewSeq = 0
let previewTimer: number | undefined
/** asset id → 临时 blob URL（同一附件只下载一次） */
const assetUrls = new Map<string, string>()

/** 预览保留 Markdown 表格、图片和录音。只给媒体标签恢复本站已下载的附件地址。 */
function sanitizeHtml(html: string): string {
  const marked = html.replace(/\bsrc=(["'])asset:([a-z0-9-]+)\1/gi, 'src="#note-asset-$2"')
  const clean = DOMPurify.sanitize(marked, {
    USE_PROFILES: { html: true },
    FORBID_TAGS: ['style', 'form', 'button', 'textarea', 'select', 'option', 'template'],
    FORBID_ATTR: ['style', 'srcset', 'autoplay', 'formaction'],
    RETURN_DOM_FRAGMENT: true
  })
  const container = document.createElement('div')
  if (!clean) return ''
  container.append(clean)
  for (const media of container.querySelectorAll('img, video, audio, source')) {
    const src = media.getAttribute('src')
    if (src?.startsWith('#note-asset-')) {
      const url = assetUrls.get(src.slice('#note-asset-'.length))
      if (url) media.setAttribute('src', url)
      else media.removeAttribute('src')
    }
  }
  return container.innerHTML
}

async function renderPreview(): Promise<void> {
  const note = current.value
  const seq = ++previewSeq
  previewLoading.value = false
  if (!note) {
    previewHtml.value = ''
    return
  }
  const md = note.content
  const ids = Array.from(new Set(Array.from(md.matchAll(/asset:([0-9a-zA-Z-]{6,})/g), (m) => m[1])))
  if (ids.length > 0) {
    previewLoading.value = true
    const repo = await getRepository()
    for (const id of ids) {
      if (assetUrls.has(id)) continue
      const att = note.attachments.find((a) => a.id === id)
      if (!att) continue
      try {
        const blob = await repo.readNoteAsset(att.path)
        if (seq !== previewSeq) return
        const url = URL.createObjectURL(new Blob([blob], { type: att.mime || blob.type }))
        assetUrls.set(id, url)
      } catch {
        /* 附件缺失时保持原文，预览里表现为破图，不阻塞其它内容 */
      }
    }
    if (seq !== previewSeq) return
    previewLoading.value = false
  }
  const html = await renderMarkdown(md, { breaks: true })
  if (seq !== previewSeq) return
  previewHtml.value = sanitizeHtml(html)
}

function schedulePreviewRender(): void {
  if (previewTimer) window.clearTimeout(previewTimer)
  previewTimer = window.setTimeout(() => {
    void renderPreview()
  }, 320)
}

/* ==================== 键盘行为 ==================== */

function onKeydown(e: KeyboardEvent): void {
  const ta = textareaRef.value
  if (!ta) return

  if (e.metaKey || e.ctrlKey) {
    const k = e.key.toLowerCase()
    if (k === 'b') {
      e.preventDefault()
      applyWrap('**', '**', '粗体文字')
      return
    }
    if (k === 'i') {
      e.preventDefault()
      applyWrap('*', '*', '斜体文字')
      return
    }
    if (k === 'k') {
      e.preventDefault()
      void insertLink()
      return
    }
    if (k === 's') {
      e.preventDefault()
      void saveNow()
      return
    }
  }

  if (e.key === 'Tab') {
    e.preventDefault()
    indentLines(e.shiftKey ? -1 : 1)
    return
  }

  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    handleListEnter(e)
  }
}

/** Enter 自动续写列表标记：1. → 2.；- → -；- [ ] → - [ ]。空项回车则退出列表 */
function handleListEnter(e: KeyboardEvent): void {
  const ta = textareaRef.value
  if (!ta) return
  const edit = continueList(content.value, ta.selectionStart, ta.selectionEnd)
  if (!edit) return
  e.preventDefault()
  applyEdit(edit)
}

/** Tab / Shift+Tab 调整整段缩进（列表层级） */
function indentLines(dir: 1 | -1): void {
  const { start, end } = currentRange()
  applyEdit(indentSelection(content.value, start, end, dir))
}

/* ==================== 监听 ==================== */

watch(activeId, () => {
  if (pendingNote && pendingNote !== current.value) void saveNow(pendingNote)
  const note = current.value
  saveState.value = note && (note.title || note.content || note.attachments.length) ? 'saved' : 'idle'
  if (previewTimer) window.clearTimeout(previewTimer)
  void renderPreview()
})

watch(
  () => props.tool.id,
  () => {
    activeId.value = ''
    void load()
  }
)

onBeforeUnmount(() => {
  if (saveTimer) window.clearTimeout(saveTimer)
  if (previewTimer) window.clearTimeout(previewTimer)
  if (recordTimer) window.clearInterval(recordTimer)
  if (recorder && recorder.state !== 'inactive') recorder.stop()
  releaseStream()
  for (const url of assetUrls.values()) URL.revokeObjectURL(url)
  assetUrls.clear()
  previewSeq++
  // 只刷新已编辑的条目。查看历史笔记后离开不应改写旧数据及时间戳。
  if (pendingNote) void saveNow(pendingNote)
})
</script>

<template>
  <div class="note-tool tb-tool-layout">
    <div class="note-header">
      <h1 class="tb-page-title">{{ tool.name }}</h1>
      <div class="note-header-ops">
        <el-button class="note-drawer-toggle" :icon="List" aria-label="搜索和查看备忘录列表" :aria-expanded="drawerOpen" @click="drawerOpen = true">
          列表
        </el-button>
        <el-button type="primary" :icon="resolveIcon('Plus')" @click="newNote">新建<span class="note-desktop">备忘录</span></el-button>
      </div>
    </div>

    <div class="note-content">
      <div v-if="drawerOpen" class="note-backdrop" @click="drawerOpen = false" />
      <section class="note-list tb-card" :class="{ open: drawerOpen }" v-loading="loading" aria-label="备忘录列表" @keydown.esc="drawerOpen = false">
        <div class="note-list-top">
          <el-input v-model="keyword" placeholder="搜索标题或内容" aria-label="搜索备忘录" clearable :prefix-icon="Search" />
          <button type="button" class="op note-close" aria-label="收起列表" @click="drawerOpen = false">
            <el-icon><component :is="resolveIcon('Close')" /></el-icon>
          </button>
        </div>
        <div class="note-count">{{ keyword.trim() ? '搜索结果' : '全部备忘录' }}<span>{{ filteredNotes.length }}</span></div>
        <div class="note-list-inner">
          <div
            v-for="n in filteredNotes" :key="n.id"
            class="note-item" :class="{ active: n.id === activeId }"
            @click="selectNote(n)"
          >
            <div class="note-item-head">
              <button type="button" class="note-item-title tb-ellipsis" :aria-current="n.id === activeId" :title="noteTitle(n)">
                {{ noteTitle(n) }}
              </button>
              <button type="button" class="op" :class="{ pinned: n.pinned }" :aria-pressed="n.pinned"
                :aria-label="n.pinned ? '取消置顶' : '置顶'" :title="n.pinned ? '取消置顶' : '置顶'" @click.stop="togglePin(n)">
                <el-icon><component :is="resolveIcon(n.pinned ? 'StarFilled' : 'Star')" /></el-icon>
              </button>
              <button type="button" class="op danger" title="删除" aria-label="删除备忘录" @click.stop="removeNote(n)">
                <el-icon><component :is="resolveIcon('Delete')" /></el-icon>
              </button>
            </div>
            <div class="note-item-summary">{{ summary(n) }}</div>
            <time class="note-item-time" :datetime="n.updated_at">{{ formatTimeFull(n.updated_at) }}</time>
          </div>
          <div v-if="!loading && !filteredNotes.length" class="note-no-results">
            <el-icon :size="21"><Search v-if="keyword.trim()" /><Document v-else /></el-icon>
            {{ keyword.trim() ? '没有匹配的备忘录' : '暂无备忘录' }}
            <el-button v-if="keyword.trim()" text @click="keyword = ''">清空搜索</el-button>
          </div>
        </div>
        <el-button class="note-new-mobile" type="primary" :icon="resolveIcon('Plus')" @click="newNote">新建备忘录</el-button>
      </section>

      <!-- 右侧编辑器 -->
      <div class="note-editor tb-card">
        <template v-if="current">
          <div class="note-editor-bar">
            <el-input
              v-model="title"
              class="note-title-input"
              placeholder="无标题备忘录" aria-label="备忘录标题"
              maxlength="80"
            />
            <span class="note-mode-group">
              <button
                v-for="m in (['edit', 'split', 'preview'] as const)"
                :key="m"
                class="mode-btn" type="button" :aria-pressed="viewMode === m"
                :class="{ active: viewMode === m }"
                @click="setViewMode(m)"
              >
                {{ m === 'edit' ? '编辑' : m === 'split' ? '分栏' : '预览' }}
              </button>
            </span>
            <el-button class="save-btn" plain :icon="resolveIcon('Check')" @click="saveNow()">
              保存
            </el-button>
          </div>

          <!-- 工具栏 -->
          <div v-show="viewMode !== 'preview' || recording || assetBusy" class="note-toolbar" role="group" aria-label="格式和附件">
            <el-dropdown trigger="click" @command="onHeadingCommand">
              <button class="tb-btn tb-btn-text" title="标题">
                H<el-icon :size="10"><component :is="resolveIcon('ArrowDown')" /></el-icon>
              </button>
              <template #dropdown>
                <el-dropdown-menu>
                  <el-dropdown-item :command="1">一级标题</el-dropdown-item>
                  <el-dropdown-item :command="2">二级标题</el-dropdown-item>
                  <el-dropdown-item :command="3">三级标题</el-dropdown-item>
                  <el-dropdown-item command="p" divided>正文</el-dropdown-item>
                </el-dropdown-menu>
              </template>
            </el-dropdown>

            <span class="tb-sep" />

            <button class="tb-btn tb-bold" title="粗体 Ctrl+B" @click="applyWrap('**', '**', '粗体文字')">B</button>
            <button class="tb-btn tb-italic" title="斜体 Ctrl+I" @click="applyWrap('*', '*', '斜体文字')">I</button>
            <button class="tb-btn tb-strike" title="删除线" @click="applyWrap('~~', '~~', '删除文字')">S</button>
            <button class="tb-btn tb-code" title="行内代码" @click="applyWrap('`', '`', 'code')">&lt;/&gt;</button>
            <button class="tb-btn tb-code" title="代码块" @click="insertCodeBlock">{ }</button>

            <span class="tb-sep" />

            <button class="tb-btn tb-btn-text" title="有序列表（1. 2. 3.）" @click="insertOrderedList">1.</button>
            <button class="tb-btn" title="无序列表（•）" @click="insertBulletList">•</button>
            <button class="tb-btn tb-btn-text" title="任务列表（复选框）" @click="insertTaskList">☑</button>
            <button class="tb-btn" title="引用" @click="insertQuote">❝</button>
            <button class="tb-btn" title="表格" @click="insertTable">▦</button>
            <button class="tb-btn" title="分割线" @click="insertDivider">—</button>
            <button class="tb-btn" title="插入链接 Ctrl+K" @click="insertLink"><el-icon :size="16"><Link /></el-icon></button>

            <span class="tb-sep" />

            <button class="tb-btn" title="插入图片" :disabled="assetBusy" @click="pickAsset('image')">
              <el-icon :size="15"><component :is="resolveIcon('Picture')" /></el-icon>
            </button>
            <button class="tb-btn" title="插入视频" :disabled="assetBusy" @click="pickAsset('video')">
              <el-icon :size="15"><component :is="resolveIcon('VideoCamera')" /></el-icon>
            </button>
            <button class="tb-btn" title="插入音频" :disabled="assetBusy" @click="pickAsset('audio')">
              <el-icon :size="15"><component :is="resolveIcon('Headset')" /></el-icon>
            </button>

            <span class="tb-sep" />

            <button
              class="tb-btn tb-record"
              :class="{ recording }"
              :title="recording ? '停止录音' : '点击开始录音'"
              :disabled="micBusy"
              @click="toggleRecord"
            >
              <el-icon :size="15">
                <component :is="resolveIcon(recording ? 'VideoPause' : 'Microphone')" />
              </el-icon>
              <span>{{ recording ? `停止 ${recordClock}` : '录音' }}</span>
            </button>

            <span v-if="assetBusy" class="tb-hint">附件上传中…</span>
          </div>

          <input ref="assetInput" type="file" hidden @change="onAssetPick" />

          <!-- 编辑 + 预览 -->
          <div class="note-body" :class="`mode-${viewMode}`">
            <textarea
              v-show="viewMode !== 'preview'"
              ref="textareaRef"
              v-model="content"
              class="note-textarea"
              spellcheck="false"
              aria-label="备忘录正文"
              placeholder="写下此刻的想法…&#10;&#10;支持 Markdown 格式"
              @keydown="onKeydown"
            />
            <div
              v-show="viewMode !== 'edit'"
              class="note-preview" role="region" aria-label="内容预览"
              :class="{ 'is-loading': previewLoading }"
              v-html="previewHtml"
            />
          </div>
          <div class="note-status">
            <span class="note-save-state" role="status" :class="{ error: saveState === 'error' }">
              <el-icon v-if="saveState === 'saved'"><CircleCheck /></el-icon>
              {{ saveStateText }}
            </span>
            <span>{{ charCount }} 字</span>
            <span class="updated tb-ellipsis" :title="updatedText">更新于 {{ updatedText }}</span>
          </div>
        </template>

        <div v-else-if="!loading" class="note-empty">
          <div class="note-paper"><el-icon :size="36"><Notebook /></el-icon></div>
          <h2>{{ notes.length ? '请选择一条备忘录' : '写下第一条备忘录' }}</h2>
          <p>支持 Markdown、图片和录音</p>
          <el-button type="primary" :icon="resolveIcon('Plus')" @click="newNote">新建备忘录</el-button>
        </div>
      </div>
    </div>

  </div>
</template>

<style scoped>
.note-tool { position: relative; }
.note-header, .note-header-ops, .note-list-top, .note-item-head, .note-status {
  display: flex;
  align-items: center;
  gap: var(--tb-space-2);
}
.note-header { justify-content: space-between; flex-shrink: 0; }
.note-header-ops :deep(.el-button + .el-button) { margin-left: 0; }
.note-content {
  flex: 1;
  min-height: 0;
  display: flex;
  gap: var(--tb-space-4);
  padding: 1px 2px 3px;
}
.note-list, .note-editor {
  display: flex;
  flex-direction: column;
  min-height: 0;
  overflow: hidden;
}
.note-list {
  width: clamp(240px, 21vw, 310px);
  flex-shrink: 0;
  gap: 12px;
  padding: 12px;
}
.note-list-top :deep(.el-input__wrapper) { min-height: 40px; }
.note-count {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 4px 4px 0;
  font-size: var(--tb-font-sm);
  color: var(--tb-text-2);
  font-weight: 550;
}
.note-count span { font-size: 13px; font-variant-numeric: tabular-nums; color: var(--tb-text-3); }
.note-list-inner { flex: 1; min-height: 0; overflow-y: auto; }
.note-item {
  margin-bottom: 5px;
  padding: 9px 12px 14px;
  border-radius: var(--tb-radius-md);
  cursor: pointer;
  transition: background-color .16s;
}
.note-item:hover { background: var(--tb-bg-2); }
.note-item.active { background: var(--tb-primary-bg); }
.note-item-head { gap: 0; margin-right: -6px; }
.note-item-title, .op {
  background: transparent;
  cursor: pointer;
  border: none;
  border-radius: 6px;
}
.note-item-title {
  flex: 1;
  min-width: 0;
  text-align: left;
  font-size: var(--tb-font-md);
  line-height: 1.65;
  font-weight: 650;
  color: var(--tb-text-1);
}
.op {
  display: grid;
  place-items: center;
  flex: none;
  width: 30px;
  height: 32px;
  color: var(--tb-text-3);
  font-size: 17px;
}
.op.pinned { color: var(--tb-warning); }
.op:hover { color: var(--tb-text-1); background: var(--tb-border-light); }
.op.danger:hover { color: var(--tb-danger); background: var(--el-color-danger-light-9); }
.note-item-summary {
  margin-top: 3px;
  font-size: var(--tb-font-sm);
  color: var(--tb-text-2);
  line-height: 1.6;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  overflow-wrap: anywhere;
}
.note-item-time {
  display: block;
  margin-top: 10px;
  font-size: var(--tb-font-xs);
  color: var(--tb-text-3);
  font-variant-numeric: tabular-nums;
}
.note-item.active .note-item-time, .note-item.active .op:not(:hover,.pinned) { color: var(--tb-text-2); }
.note-editor { flex: 1; min-width: 0; padding: 0; container-type: inline-size; }
.note-editor-bar {
  display: flex;
  align-items: center;
  gap: var(--tb-space-3);
  padding: 16px 20px;
  border-bottom: 1px solid var(--tb-border-light);
  flex-shrink: 0;
}
.note-title-input { flex: 1; min-width: 0; }
.note-title-input :deep(.el-input__wrapper) { box-shadow: none; padding: 0; border-radius: 0; }
.note-title-input :deep(.el-input__wrapper.is-focus) { box-shadow: inset 0 -2px var(--tb-accent); }
.note-title-input :deep(.el-input__inner) { color: var(--tb-text-1); font-size: 20px; font-weight: 650; }
.note-mode-group {
  display: flex;
  background: var(--tb-bg-2);
  padding: 3px;
  border-radius: var(--tb-radius-md);
  flex-shrink: 0;
}
.mode-btn {
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--tb-text-2);
  font-size: 14px;
  padding: 7px 12px;
  cursor: pointer;
  transition: background-color .16s;
}
.mode-btn:hover { background: var(--tb-border-light); }
.mode-btn.active { color: var(--tb-primary-dark); background: var(--tb-accent); font-weight: 600; }
.note-status {
  padding: 10px 18px;
  gap: 16px;
  color: var(--tb-text-3);
  font-size: var(--tb-font-xs);
  line-height: 1.5;
  border-top: 1px solid var(--tb-border-light);
  flex-shrink: 0;
}
.note-save-state { display: flex; align-items: center; gap: 5px; flex: none; }
.note-save-state .el-icon { font-size: 15px; color: var(--tb-success); }
.note-save-state.error { color: var(--tb-danger); }
.note-status .updated { margin-left: auto; }

/* 工具栏 */
.note-toolbar {
  display: flex;
  align-items: center;
  gap: 2px;
  overflow-x: auto;
  scrollbar-width: thin;
  white-space: nowrap;
  padding: var(--tb-space-2) var(--tb-space-3);
  border-bottom: 1px solid var(--tb-border-light);
  background: var(--tb-bg-2);
  flex-shrink: 0;
}

.tb-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 2px;
  flex: none;
  min-width: 32px;
  height: 32px;
  padding: 0 var(--tb-space-1);
  border: 1px solid transparent;
  border-radius: var(--tb-radius-sm);
  background: transparent;
  color: var(--tb-text-2);
  font-size: var(--tb-font-sm);
  cursor: pointer;
  transition: all 0.14s;
}

.tb-btn:hover {
  background: var(--tb-bg-1);
  border-color: var(--tb-border);
  color: var(--tb-primary);
}

.tb-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.tb-btn-text {
  font-weight: 600;
}

.tb-bold {
  font-weight: 700;
}

.tb-italic {
  font-style: italic;
}

.tb-strike {
  text-decoration: line-through;
}

.tb-code {
  font-family: 'SF Mono', Menlo, Consolas, monospace;
  font-size: var(--tb-font-xs);
}

.tb-sep {
  flex: none;
  width: 1px;
  height: 16px;
  background: var(--tb-border);
  margin: 0 var(--tb-space-1);
}

.tb-record {
  gap: var(--tb-space-1);
  padding: 0 var(--tb-space-2);
  color: var(--tb-danger);
  font-weight: 600;
}

.tb-record.recording {
  background: var(--tb-danger);
  color: #fff;
  border-color: var(--tb-danger);
  animation: tb-pulse 1.2s ease-in-out infinite;
}

@keyframes tb-pulse {
  0%,
  100% {
    opacity: 1;
  }
  50% {
    opacity: 0.62;
  }
}

.tb-hint {
  font-size: var(--tb-font-xs);
  color: var(--tb-text-3);
  margin-left: var(--tb-space-1);
}

/* 编辑区 */
.note-body {
  flex: 1;
  min-height: 0;
  display: flex;
}

.note-body.mode-edit .note-textarea,
.note-body.mode-preview .note-preview {
  flex: 1;
}

.note-body.mode-split .note-textarea,
.note-body.mode-split .note-preview {
  flex: 1;
  min-width: 0;
}

.note-body.mode-split .note-preview {
  border-left: 1px solid var(--tb-border-light);
}

.note-textarea {
  border: none;
  outline: none;
  resize: none;
  padding: 20px;
  font-family: 'SF Mono', Menlo, Consolas, 'PingFang SC', monospace;
  font-size: var(--tb-font-md);
  line-height: 1.8;
  color: var(--tb-text-1);
  background: var(--tb-bg-1);
  tab-size: 2;
}

.note-preview:empty::before {
  content: '正文预览';
  color: var(--tb-text-3);
}
.note-preview :deep(:first-child) { margin-top: 0; }
.note-preview {
  padding: 20px;
  overflow-y: auto;
  font-size: var(--tb-font-md);
  line-height: 1.78;
  color: var(--tb-text-1);
  word-break: break-word;
}

.note-preview.is-loading {
  opacity: 0.6;
}

.note-preview :deep(h1),
.note-preview :deep(h2),
.note-preview :deep(h3),
.note-preview :deep(h4) {
  margin: 1.2em 0 0.5em;
  line-height: 1.4;
  font-weight: 600;
}

.note-preview :deep(h1) {
  font-size: var(--tb-font-xxl);
  border-bottom: 1px solid var(--tb-border-light);
  padding-bottom: 0.3em;
}

.note-preview :deep(h2) {
  font-size: var(--tb-font-xl);
  border-bottom: 1px solid var(--tb-border-light);
  padding-bottom: 0.24em;
}

.note-preview :deep(h3) {
  font-size: var(--tb-font-lg);
}

.note-preview :deep(p) {
  margin: 0.7em 0;
}

.note-preview :deep(ul),
.note-preview :deep(ol) {
  margin: 0.7em 0;
  padding-left: 1.6em;
}

.note-preview :deep(li) {
  margin: 0.25em 0;
}

.note-preview :deep(li > input[type='checkbox']) {
  margin-right: 0.4em;
}

.note-preview :deep(a) {
  color: var(--tb-primary);
  text-decoration: underline;
}

.note-preview :deep(code) {
  background: var(--tb-bg-2);
  padding: 0.15em 0.4em;
  border-radius: var(--tb-radius-sm);
  font-family: 'SF Mono', Menlo, Consolas, monospace;
  font-size: 0.92em;
}

.note-preview :deep(pre) {
  background: var(--tb-bg-2);
  padding: var(--tb-space-3) var(--tb-space-4);
  border-radius: var(--tb-radius-md);
  overflow-x: auto;
  margin: 0.8em 0;
}

.note-preview :deep(pre code) {
  background: none;
  padding: 0;
}

.note-preview :deep(blockquote) {
  margin: 0.8em 0;
  padding: 0.2em 0 0.2em 1em;
  border-left: 3px solid var(--tb-accent);
  color: var(--tb-text-2);
}

.note-preview :deep(table) {
  border-collapse: collapse;
  margin: 0.8em 0;
  width: 100%;
  font-size: var(--tb-font-sm);
}

.note-preview :deep(th),
.note-preview :deep(td) {
  border: 1px solid var(--tb-border);
  padding: 6px 10px;
  text-align: left;
}

.note-preview :deep(th) {
  background: var(--tb-bg-2);
  font-weight: 600;
}

.note-preview :deep(img) {
  max-width: 100%;
  border-radius: var(--tb-radius-md);
  margin: 0.4em 0;
}

.note-preview :deep(video),
.note-preview :deep(audio) {
  max-width: 100%;
  margin: 0.4em 0;
}

.note-preview :deep(hr) {
  border: none;
  border-top: 1px solid var(--tb-border-light);
  margin: 1.4em 0;
}

.note-no-results, .note-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  text-align: center;
  color: var(--tb-text-2);
  font-size: var(--tb-font-sm);
  padding: var(--tb-space-5);
}
.note-no-results { margin-top: 12px; }
.note-empty { height: 100%; background-image: var(--tb-dots); background-size: 18px 18px; overflow-y: auto; }
.note-empty h2 { font-size: 18px; font-weight: 650; color: var(--tb-text-1); }
.note-paper {
  width: 66px;
  height: 72px;
  margin: 0 0 14px;
  display: grid;
  place-items: center;
  background: var(--tb-bg-1);
  color: var(--tb-primary);
  border: 2px solid currentColor;
  border-radius: 10px;
  transform: rotate(-6deg);
  box-shadow: 6px 6px var(--tb-accent), 6px 6px 0 2px currentColor;
}
.note-empty .el-button { margin-top: 8px; }
.note-drawer-toggle, .note-close, .note-new-mobile { display: none; }
@container (max-width: 550px) {
  .note-editor-bar { flex-wrap: wrap; gap: 10px; padding: 12px; }
  .note-title-input { flex-basis: 100%; }
  .note-title-input :deep(.el-input__inner) { font-size: 18px; }
  .note-editor-bar .save-btn { margin-left: auto; padding-inline: 10px; }
  .mode-btn { padding: 8px 10px; }
  .note-body.mode-split { flex-direction: column; }
  .note-body.mode-split .note-preview { border-left: none; border-top: 1px solid var(--tb-border-light); }
  .note-body.mode-split .note-textarea, .note-body.mode-split .note-preview { flex: 1 1 50%; min-height: 0; }
  .note-status { padding: 8px 12px; gap: 10px; white-space: nowrap; }
  .note-preview, .note-textarea { padding: 14px; }
  .note-toolbar { padding: 5px 8px; }
}
@media (max-width: 950px) {
  .note-drawer-toggle, .note-new-mobile { display: inline-flex; }
  .note-close { display: grid; width: 38px; height: 38px; }
  .note-backdrop { position: fixed; inset: 0; background: rgb(31 29 20 / 38%); z-index: 40; }
  .note-list {
    position: fixed;
    left: 0;
    top: 0;
    bottom: 0;
    z-index: 50;
    width: min(86vw, 342px);
    border-radius: 0 var(--tb-radius-lg) var(--tb-radius-lg) 0;
    padding: var(--tb-space-4);
    padding-bottom: max(16px, env(safe-area-inset-bottom));
    box-shadow: var(--tb-shadow-pop);
    transform: translateX(-105%);
    visibility: hidden;
    transition: transform .24s ease, visibility .24s;
  }
  .note-list.open { transform: translateX(0); visibility: visible; }
  .note-item-head .op { width: 36px; height: 36px; }
  .note-desktop { display: none; }
}
@media (max-width: 768px) {
  .note-header-ops :deep(.el-button) { padding-inline: 10px; }
  .note-textarea, .note-preview { font-size: 16px; }
  .tb-btn { height: 38px; min-width: 38px; font-size: 15px; }
  .note-toolbar { padding: 5px 6px; }
}
@media (max-height: 510px) {
  .note-status { display: none; }
  .note-editor-bar { padding: 5px 10px; gap: 5px; }
  .note-empty { justify-content: flex-start; }
  .note-paper { display: none; }
}
</style>
