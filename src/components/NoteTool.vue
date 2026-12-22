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
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch, reactive } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { CircleCheck, Document, Link, List, Notebook, Search, FullScreen, ScaleToOriginal, MoreFilled, RefreshLeft, RefreshRight, Plus, ArrowDown, QuestionFilled } from '@element-plus/icons-vue'
import { getRepository } from '@/data/repository'
import DOMPurify from 'dompurify'
import type { Note, NoteAttachment, Tool } from '@/data/types'
import { resolveIcon } from '@/utils/iconMap'
import { renderMarkdown } from '@/utils/preview'
import { markdownSummary, wrapSelection, type EditResult } from '@/utils/markdownEdit'
import { editLines, inlineFormat, smartEnter, NoteHistory, clipboardImage, insertAttachment, taskOffsets, type LineAction } from '@/utils/noteEditor'
import NoteFind from './NoteFind.vue'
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
    const before = beforeInput ?? snapshot()
    history.record(before, { value: v, ...currentRange() }, inputType)
    beforeInput = undefined
    inputType = ''
    writeText(v)
  }
})

const charCount = computed(() => content.value.length)
type SaveState = 'idle' | 'saving' | 'saved' | 'error'
const status = reactive(new Map<string, SaveState>())
const saveState = computed(() => status.get(activeId.value) ?? 'saved')
const inflight = new Map<string, Promise<boolean>>()
const deleting = reactive(new Set<string>())
const drafts = new Set<string>()
let saveTimer: number | undefined
let pendingNote: Note | null = null

function markDirty(): void {
  const note = current.value
  if (!note || deleting.has(note.id)) return
  if (pendingNote && pendingNote !== note) void saveNow(pendingNote)
  pendingNote = note
  status.set(note.id, 'idle')
  window.clearTimeout(saveTimer)
  saveTimer = window.setTimeout(() => { void saveNow(note) }, 900)
}

// Send snapshots in edit order per note, even when an earlier upload is slow.
async function saveNow(note = current.value): Promise<boolean> {
  if (!note || !notes.value.includes(note) || deleting.has(note.id)) return false
  if (pendingNote === note) {
    window.clearTimeout(saveTimer)
    pendingNote = null
  }
  const { id } = note
  const previous = inflight.get(id)
  if (drafts.has(id) && !previous && !note.title.trim() && !note.content.trim() && !note.attachments.length) return false
  const row = { ...note, updated_at: new Date().toISOString() }
  status.set(id, 'saving')
  const write = (async () => {
    if (previous) await previous
    try {
      const repo = await getRepository()
      await repo.upsertNote(row)
      drafts.delete(id)
      note.updated_at = row.updated_at
      return true
    } catch (e) {
      ElMessage.error(e instanceof Error ? e.message : '保存失败')
      return false
    }
  })()
  inflight.set(id, write)
  const saved = await write
  if (inflight.get(id) === write) {
    inflight.delete(id)
    if (pendingNote !== note) status.set(id, saved ? 'saved' : 'error')
  }
  return saved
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
  drafts.add(note.id)
  status.set(note.id, 'idle')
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
    deleting.add(note.id)
    if (pendingNote === note) {
      window.clearTimeout(saveTimer)
      pendingNote = null
    }
    await inflight.get(note.id)
    if (!drafts.has(note.id)) {
      const repo = await getRepository()
      await repo.deleteNote(note.id)
    }
    status.delete(note.id)
    drafts.delete(note.id)
    notes.value = notes.value.filter((n) => n.id !== note.id)
    if (activeId.value === note.id) {
      activeId.value = filteredNotes.value[0]?.id ?? ''
    }
    ElMessage.success('已删除')
  } catch (e) {
    status.set(note.id, 'error')
    ElMessage.error(e instanceof Error ? e.message : '删除失败')
  } finally { deleting.delete(note.id) }
}

async function togglePin(note: Note): Promise<void> {
  note.pinned = !note.pinned
  // 空草稿不落库，置顶也没有意义
  if (!note.title.trim() && !note.content.trim() && note.attachments.length === 0) return
  try {
    if (!await saveNow(note)) throw new Error('置顶操作失败')
    ElMessage.success(note.pinned ? '已置顶' : '已取消置顶')
  } catch (e) {
    note.pinned = !note.pinned
    ElMessage.error(e instanceof Error ? e.message : '操作失败')
  }
}

/* ==================== 编辑器：选区与 Markdown 语法 ==================== */

const textareaRef = ref<HTMLTextAreaElement | null>(null)
const previewRef = ref<HTMLDivElement | null>(null)
const editor = ref<HTMLDivElement | null>(null)
const history = reactive(new NoteHistory())
const focusMode = ref(false)
const showFind = ref(false)
const finder = ref<InstanceType<typeof NoteFind>>()
const initialQuery = ref('')
const initialPos = ref(0)
let beforeInput: EditResult | undefined
let inputType = ''
let composing: Promise<void> | undefined
let endComposition: (() => void) | undefined

function finishComposition() {
  endComposition?.()
  endComposition = undefined
  composing = undefined
}

function beginInput(e: InputEvent | CompositionEvent) {
  if (e instanceof InputEvent && e.isComposing) return
  if (e.type === 'compositionstart' && !composing) {
    composing = new Promise(resolve => { endComposition = resolve })
  }
  const type = e instanceof InputEvent ? e.inputType : 'composition'
  if (type === 'historyUndo' || type === 'historyRedo') {
    if (e.cancelable) {
      e.preventDefault()
      moveHistory(type === 'historyRedo')
    }
    return
  }
  beforeInput = snapshot()
  inputType = type
}

function currentRange() {
  const ta = textareaRef.value
  return { start: ta?.selectionStart ?? content.value.length, end: ta?.selectionEnd ?? content.value.length }
}

function snapshot(): EditResult {
  return { value: content.value, ...currentRange() }
}

function focusRange(start: number, end = start, reveal = false): void {
  const note = current.value
  nextTick(() => {
    const ta = textareaRef.value
    if (!ta || current.value !== note || viewMode.value === 'preview') return
    ta.focus({ preventScroll: true })
    ta.setSelectionRange(start, end)
    if (!reveal || ta.scrollHeight <= ta.clientHeight) return
    // A mirror measures wrapped lines too, including long Chinese paragraphs.
    const mirror = document.createElement('div')
    const style = getComputedStyle(ta)
    Object.assign(mirror.style, {
      position: 'fixed', visibility: 'hidden', pointerEvents: 'none', whiteSpace: 'pre-wrap',
      top: '0', left: '0', overflowWrap: 'break-word', width: ta.clientWidth + 'px',
      fontFamily: style.fontFamily, fontSize: style.fontSize, lineHeight: style.lineHeight,
      padding: style.padding, tabSize: style.tabSize, boxSizing: 'border-box'
    })
    mirror.textContent = ta.value.slice(0, start) + '\u200b'
    document.body.appendChild(mirror)
    const top = mirror.clientHeight - parseFloat(style.paddingBottom) - parseFloat(style.lineHeight)
    mirror.remove()
    if (top < ta.scrollTop || top + parseFloat(style.lineHeight) * 2 > ta.scrollTop + ta.clientHeight) {
      ta.scrollTop = Math.max(0, top - ta.clientHeight * 0.4)
    }
  })
}

function writeText(v: string) {
  if (!current.value || current.value.content === v) return
  current.value.content = v
  markDirty()
  schedulePreviewRender()
}

function applyEdit(edit: EditResult, reveal = true): void {
  history.record(snapshot(), edit)
  beforeInput = undefined
  writeText(edit.value)
  focusRange(edit.start, edit.end, reveal)
}

function moveHistory(redo = false) {
  const state = history.move(snapshot(), redo)
  if (!state) return
  beforeInput = undefined
  writeText(state.value)
  focusRange(state.start, state.end, true)
}

function decorate(marker: string, label: string) {
  applyEdit(inlineFormat(snapshot(), marker, label))
}
function formatLines(action: LineAction) {
  applyEdit(editLines(snapshot(), action))
}

function insertSnippet(text: string): void {
  const { start, end, value } = snapshot()
  const pos = start + text.length
  applyEdit({ value: value.slice(0, start) + text + value.slice(end), start: pos, end: pos })
}

function insertCodeBlock() {
  const { value, start, end } = snapshot()
  applyEdit(wrapSelection(value, start, end, '\n```\n', '\n```\n', '在此输入代码'))
}

function openFind() {
  if (showFind.value) {
    finder.value?.focus()
    return
  }
  const { start, end, value } = snapshot()
  const selected = value.slice(start, end)
  initialPos.value = start
  initialQuery.value = selected.length <= 512 && !selected.includes('\n') ? selected : ''
  if (viewMode.value === 'preview') viewMode.value = 'edit'
  showFind.value = true
}

function closeFind() {
  showFind.value = false
  textareaRef.value?.focus({ preventScroll: true })
}

function toggleFocus() {
  focusMode.value = !focusMode.value
  nextTick(() => {
    const el = viewMode.value === 'preview' ? previewRef.value : textareaRef.value
    el?.focus({ preventScroll: true })
  })
}

const shortcuts = [
  ['撤销 / 重做', 'Z / Shift + Z'], ['保存', 'S'], ['查找替换', 'F'], ['下一处 / 上一处', 'G / Shift + G'],
  ['粗体 / 斜体', 'B / I'], ['链接', 'K'], ['勾选待办', 'Enter'], ['有序 / 无序列表', 'Shift + 7 / 8']
]
const shortcutHelp = ref(false)
const mod = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl'

async function insertLink(): Promise<void> {
  const note = current.value
  const { value, start, end } = snapshot()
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
  if (current.value !== note || content.value !== value) return
  applyEdit(wrapSelection(value, start, end, '[', `](${url})`, '链接文字'))
}

/** 表格模板：3 列 1 行空白，表头可直接改 */
function insertTable(): void {
  insertSnippet('\n| 列 1 | 列 2 | 列 3 |\n| --- | --- | --- |\n|  |  |  |\n\n')
}

/* ==================== 附件：图片 / 视频 / 音频 / 录音 ==================== */

type AssetKind = 'image' | 'video' | 'audio'

const assetInput = ref<HTMLInputElement | null>(null)
let pickedFor: { note: Note; origin: EditResult; kind: AssetKind } | undefined
const uploadCount = ref(0)
const assetBusy = computed(() => uploadCount.value > 0)

function pasteImage(e: ClipboardEvent) {
  const file = clipboardImage(e.clipboardData)
  if (!file || !current.value || e.defaultPrevented) return
  e.preventDefault()
  void insertAsset(file, 'image', current.value, snapshot())
}

function pickAsset(kind: AssetKind): void {
  if (!current.value) {
    ElMessage.warning('请先新建或选择一条备忘录')
    return
  }
  if (!assetInput.value) return
  pickedFor = { note: current.value, origin: snapshot(), kind }
  assetInput.value.accept = kind + '/*'
  assetInput.value.click()
}

function onAssetPick(e: Event): void {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  const target = pickedFor
  pickedFor = undefined
  if (file && target) void insertAsset(file, target.kind, target.note, target.origin)
}

function assetSnippet(att: NoteAttachment, kind: AssetKind): string {
  if (kind === 'image') return `\n![${att.name.replace(/[\[\]<>\\\r\n]/g, '_')}](asset:${att.id})\n`
  if (kind === 'video') {
    return `\n<video controls playsinline src="asset:${att.id}" style="max-width:100%;border-radius:8px"></video>\n`
  }
  return `\n<audio controls src="asset:${att.id}" style="width:100%;max-width:420px"></audio>\n`
}

async function insertAsset(file: File, kind: AssetKind, note: Note, origin: EditResult): Promise<void> {
  if (!notes.value.includes(note) || deleting.has(note.id)) return
  uploadCount.value++
  try {
    const repo = await getRepository()
    const att = await repo.uploadNoteAsset(note.id, file)
    // Let the IME commit its pending text before restoring a caret or changing the body.
    if (current.value === note && composing) await composing
    if (!notes.value.includes(note) || deleting.has(note.id)) return
    const snippet = assetSnippet(att, kind)
    const active = current.value === note && !disposed
    const before = active ? snapshot() : { ...origin, value: note.content }
    const edit = insertAttachment(origin, before, snippet)
    note.attachments = [...note.attachments, att]
    if (active) {
      if (document.activeElement === textareaRef.value) applyEdit(edit)
      else {
        history.record(before, edit)
        writeText(edit.value)
        await nextTick()
        if (current.value === note) textareaRef.value?.setSelectionRange(edit.start, edit.end)
      }
    } else note.content = edit.value
    if (await saveNow(note)) ElMessage.success(active ? '附件已插入' : '附件已保存到原备忘录')
  } catch (e) {
    const msg = e instanceof Error ? e.message : '附件上传失败'
    ElMessage.error(msg)
  } finally {
    uploadCount.value--
  }
}

/* ==================== 录音 ==================== */

let disposed = false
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
  const target = current.value
  const origin = snapshot()
  if (!target) {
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
    if (disposed || !notes.value.includes(target)) {
      stream.getTracks().forEach(t => t.stop())
      return
    }
    recordStream = stream
    const mime = pickAudioMime()
    recorder = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream)
    recordChunks = []
    recorder.ondataavailable = (ev: BlobEvent) => {
      if (ev.data.size > 0) recordChunks.push(ev.data)
    }
    recorder.onstop = () => {
      void finishRecord(target, origin)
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

async function finishRecord(note: Note, origin: EditResult): Promise<void> {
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
  if (notes.value.includes(note)) await insertAsset(file, 'audio', note, origin)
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
  if (mode === 'preview') showFind.value = false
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
function sanitizeHtml(html: string, md: string): string {
  const marked = html.replace(/\bsrc=(["'])asset:([a-z0-9-]+)\1/gi, 'src="#note-asset-$2"')
  const clean = DOMPurify.sanitize(marked, {
    USE_PROFILES: { html: true },
    FORBID_TAGS: ['style', 'form', 'button', 'textarea', 'select', 'option', 'template'],
    FORBID_ATTR: ['style', 'srcset', 'autoplay', 'formaction', 'data-task-offset'],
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
  const boxes = Array.from(container.querySelectorAll<HTMLInputElement>('li input[type="checkbox"][disabled]'))
  const offsets = taskOffsets(md, boxes.map(box => box.checked))
  offsets.forEach((offset, i) => {
    const box = boxes[i]
    box.disabled = false
    box.dataset.taskOffset = String(offset)
    const label = box.parentElement?.textContent?.trim().split('\n')[0].slice(0, 60)
    box.setAttribute('aria-label', label || '待办 ' + (i + 1))
    box.title = '勾选或取消待办'
    box.closest('li')?.classList.add('check-item')
  })
  return container.innerHTML
}

let previewSource = ''
function togglePreviewTask(event: Event) {
  const box = event.target
  if (!(box instanceof HTMLInputElement) || box.type !== 'checkbox' || !box.dataset.taskOffset) return
  const i = Number(box.dataset.taskOffset)
  const before = snapshot()
  // 预览异步刷新。正文已经改变时不能沿用旧位置。
  if (!current.value || composing || before.value !== previewSource || !/^[ xX]$/.test(before.value[i] ?? '')) {
    box.checked = !box.checked
    return
  }
  const value = before.value.slice(0, i) + (box.checked ? 'x' : ' ') + before.value.slice(i + 1)
  history.record(before, { ...before, value })
  beforeInput = undefined
  previewSource = value
  writeText(value)
  nextTick(() => textareaRef.value?.setSelectionRange(before.start, before.end))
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
  if (md !== current.value?.content) return
  const focused = document.activeElement
  const offset = focused instanceof HTMLInputElement && previewRef.value?.contains(focused) ? focused.dataset.taskOffset : null
  previewSource = md
  const rendered = sanitizeHtml(html, md)
  if (previewHtml.value === rendered) {
    // 勾选后立即撤销的两次修改可能合并成一次渲染，此时只需校正浏览器本地状态。
    previewRef.value?.querySelectorAll<HTMLInputElement>('input[data-task-offset]').forEach(box => {
      box.checked = md[Number(box.dataset.taskOffset)]?.toLowerCase() === 'x'
    })
  }
  previewHtml.value = rendered
  if (offset) nextTick(() => {
    if (document.activeElement === document.body && seq === previewSeq) {
      previewRef.value?.querySelector<HTMLInputElement>('input[data-task-offset="' + offset + '"]')?.focus({ preventScroll: true })
    }
  })
}

function schedulePreviewRender(): void {
  if (previewTimer) window.clearTimeout(previewTimer)
  previewTimer = window.setTimeout(() => {
    void renderPreview()
  }, 320)
}

/* ==================== 键盘行为 ==================== */

function editorKeydown(e: KeyboardEvent) {
  if (e.isComposing || e.keyCode === 229 || e.defaultPrevented) return
  if (e.key === 'Escape') {
    if (showFind.value) closeFind()
    else if (focusMode.value) toggleFocus()
    else if (e.target === textareaRef.value) editor.value?.focus()
    return
  }
  if (!(e.metaKey || e.ctrlKey) || e.altKey) return
  switch (e.key.toLowerCase()) {
    case 's': e.preventDefault(); void saveNow(); break
    case 'f': e.preventDefault(); openFind(); break
    case 'g':
      if (showFind.value) {
        e.preventDefault()
        finder.value?.jump(e.shiftKey ? -1 : 1)
      }
  }
}

let nativeEnter = false
function onKeydown(e: KeyboardEvent) {
  nativeEnter = e.key === 'Enter'
  if (e.isComposing || e.keyCode === 229 || e.altKey) return
  if (e.metaKey || e.ctrlKey) {
    switch (e.key.toLowerCase()) {
      case 'z': e.preventDefault(); moveHistory(e.shiftKey); return
      case 'y': e.preventDefault(); moveHistory(true); return
      case 'b': e.preventDefault(); decorate('**', '粗体文字'); return
      case 'i': e.preventDefault(); decorate('*', '斜体文字'); return
      case 'k': e.preventDefault(); void insertLink(); return
      case 'enter': e.preventDefault(); formatLines('check'); return
    }
    if (e.shiftKey && (e.code === 'Digit7' || e.code === 'Digit8')) {
      e.preventDefault()
      formatLines(e.code === 'Digit7' ? 'ordered' : 'bullet')
    }
    return
  }
  if (e.key === 'Tab') {
    e.preventDefault()
    formatLines(e.shiftKey ? 'outdent' : 'indent')
  }
  if (e.key === 'Enter' && !e.shiftKey) {
    const edit = smartEnter(snapshot())
    if (edit) {
      e.preventDefault()
      applyEdit(edit)
    }
  }
}

// Some mobile keyboards send only beforeinput instead of a usable Enter keydown.
function onBeforeInput(e: InputEvent) {
  const keyboardHandled = nativeEnter
  nativeEnter = false
  if (!keyboardHandled && !e.isComposing && e.cancelable && ['insertParagraph', 'insertLineBreak'].includes(e.inputType)) {
    const edit = smartEnter(snapshot())
    if (edit) {
      e.preventDefault()
      applyEdit(edit)
      return
    }
  }
  beginInput(e)
}

/* ==================== 监听 ==================== */

watch(activeId, () => {
  if (pendingNote && pendingNote !== current.value) void saveNow(pendingNote)
  finishComposition()
  history.clear()
  beforeInput = undefined
  inputType = ''
  showFind.value = false
  if (!current.value) focusMode.value = false
  previewHtml.value = ''
  if (previewRef.value) previewRef.value.scrollTop = 0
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
  disposed = true
  finishComposition()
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
    <div class="note-header" :inert="focusMode">
      <h1 class="tb-page-title">{{ tool.name }}</h1>
      <div class="note-header-ops">
        <el-button class="note-drawer-toggle" :icon="List" aria-label="搜索和查看备忘录列表" :aria-expanded="drawerOpen" @click="drawerOpen = true">
          列表
        </el-button>
        <el-button type="primary" :icon="resolveIcon('Plus')" :disabled="loading" @click="newNote">新建<span class="note-desktop">备忘录</span></el-button>
      </div>
    </div>

    <div class="note-content">
      <div v-if="drawerOpen" class="note-backdrop" @click="drawerOpen = false" />
      <section class="note-list tb-card" :inert="focusMode" :class="{ open: drawerOpen }" v-loading="loading" aria-label="备忘录列表" @keydown.esc="drawerOpen = false">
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
        <el-button class="note-new-mobile" type="primary" :icon="resolveIcon('Plus')" :disabled="loading" @click="newNote">新建备忘录</el-button>
      </section>

      <!-- 右侧编辑器 -->
      <div ref="editor" class="note-editor tb-card" :class="{ 'is-focused': focusMode }"
        tabindex="-1" @keydown="editorKeydown" :inert="deleting.has(activeId)">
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
            <div class="note-tools">
              <button class="tb-btn" :aria-pressed="showFind" aria-label="查找替换" :title="'查找替换 ' + mod + '+F'" @click="showFind ? closeFind() : openFind()">
                <el-icon><Search /></el-icon>
              </button>
              <button class="tb-btn" :aria-pressed="focusMode" :aria-label="focusMode ? '退出专注' : '专注模式'" :title="focusMode ? '退出专注 (Esc)' : '专注模式'" @click="toggleFocus">
                <el-icon><ScaleToOriginal v-if="focusMode"/><FullScreen v-else/></el-icon>
              </button>
            </div>
            <el-button class="save-btn" plain :icon="resolveIcon('Check')" @click="saveNow()" :disabled="saveState === 'saving'">
              保存
            </el-button>
          </div>

          <NoteFind v-if="showFind" ref="finder" :text="content" :selected="initialQuery" :caret="initialPos"
            @close="closeFind" @select="(a,b) => focusRange(a,b,true)" @replace="applyEdit" />

          <div v-show="viewMode !== 'preview' || recording || assetBusy" class="note-toolbar" role="group" aria-label="格式和附件">
            <button class="tb-btn" :disabled="!history.canUndo" :title="'撤销 ' + mod + '+Z'" aria-label="撤销" @click="moveHistory()">
              <el-icon><RefreshLeft /></el-icon>
            </button>
            <button class="tb-btn" :disabled="!history.canRedo" :title="'重做 ' + mod + '+Shift+Z'" aria-label="重做" @click="moveHistory(true)">
              <el-icon><RefreshRight /></el-icon>
            </button>
            <span class="tb-sep" />
            <el-dropdown trigger="click" max-height="60vh" @command="formatLines">
              <button class="tb-btn tb-btn-text" title="段落样式" aria-label="段落样式">
                H<el-icon :size="10"><ArrowDown /></el-icon>
              </button>
              <template #dropdown>
                <el-dropdown-menu>
                  <el-dropdown-item command="plain">正文</el-dropdown-item>
                  <el-dropdown-item command="h1">一级标题</el-dropdown-item>
                  <el-dropdown-item command="h2">二级标题</el-dropdown-item>
                  <el-dropdown-item command="h3">三级标题</el-dropdown-item>
                  <el-dropdown-item command="quote" divided>引用</el-dropdown-item>
                  <el-dropdown-item command="ordered">有序列表</el-dropdown-item>
                  <el-dropdown-item command="bullet">无序列表</el-dropdown-item>
                  <el-dropdown-item command="task">任务列表</el-dropdown-item>
                  <el-dropdown-item command="indent" divided>增加缩进</el-dropdown-item>
                  <el-dropdown-item command="outdent">减少缩进</el-dropdown-item>
                </el-dropdown-menu>
              </template>
            </el-dropdown>
            <button class="tb-btn tb-bold" aria-label="粗体" :title="'粗体 ' + mod + '+B'" @click="decorate('**', '粗体文字')">B</button>
            <button class="tb-btn tb-italic wide" aria-label="斜体" :title="'斜体 ' + mod + '+I'" @click="decorate('*', '斜体文字')">I</button>
            <button class="tb-btn tb-strike wide" title="删除线" aria-label="删除线" @click="decorate('~~', '删除文字')">S</button>
            <button class="tb-btn tb-code wide" title="行内代码" aria-label="行内代码" @click="decorate('`', 'code')">&lt;/&gt;</button>
            <span class="tb-sep wide" />
            <button class="tb-btn tb-btn-text wide" title="有序列表" aria-label="有序列表" @click="formatLines('ordered')">1.</button>
            <button class="tb-btn wide" title="无序列表" aria-label="无序列表" @click="formatLines('bullet')"><el-icon><List /></el-icon></button>
            <button class="tb-btn tb-task" title="任务列表" aria-label="任务列表" @click="formatLines('task')">☑</button>
            <button class="tb-btn wide" :title="'插入链接 ' + mod + '+K'" aria-label="插入链接" @click="insertLink"><el-icon><Link /></el-icon></button>
            <span class="tb-sep" />
            <el-dropdown trigger="click" max-height="60vh">
              <button class="tb-btn tb-btn-text" aria-label="插入内容" title="插入内容"><el-icon><Plus /></el-icon>插入</button>
              <template #dropdown>
                <el-dropdown-menu>
                  <el-dropdown-item :disabled="assetBusy" @click="pickAsset('image')">图片</el-dropdown-item>
                  <el-dropdown-item :disabled="assetBusy" @click="pickAsset('video')">视频</el-dropdown-item>
                  <el-dropdown-item :disabled="assetBusy" @click="pickAsset('audio')">音频</el-dropdown-item>
                  <el-dropdown-item :disabled="micBusy" @click="toggleRecord">{{ recording ? '停止录音' : '开始录音' }}</el-dropdown-item>
                  <el-dropdown-item divided @click="insertLink">链接</el-dropdown-item>
                  <el-dropdown-item @click="insertTable">表格</el-dropdown-item>
                  <el-dropdown-item @click="insertCodeBlock">代码块</el-dropdown-item>
                  <el-dropdown-item @click="insertSnippet('\n---\n\n')">分割线</el-dropdown-item>
                </el-dropdown-menu>
              </template>
            </el-dropdown>
            <el-dropdown trigger="click" max-height="60vh">
              <button class="tb-btn" title="更多编辑工具" aria-label="更多编辑工具"><el-icon><MoreFilled /></el-icon></button>
              <template #dropdown>
                <el-dropdown-menu>
                  <el-dropdown-item @click="formatLines('check')">切换待办状态</el-dropdown-item>
                  <el-dropdown-item @click="decorate('*', '斜体文字')">斜体</el-dropdown-item>
                  <el-dropdown-item @click="decorate('~~', '删除文字')">删除线</el-dropdown-item>
                  <el-dropdown-item @click="decorate('`', 'code')">行内代码</el-dropdown-item>
                  <el-dropdown-item divided :icon="QuestionFilled" @click="shortcutHelp = true">快捷键</el-dropdown-item>
                </el-dropdown-menu>
              </template>
            </el-dropdown>
            <button v-if="recording" class="tb-btn tb-record recording" title="停止录音" @click="toggleRecord">
              <el-icon><component :is="resolveIcon('VideoPause')" /></el-icon>停止 {{ recordClock }}
            </button>
            <span v-if="assetBusy" class="tb-hint">附件上传中…</span>
          </div>

          <el-dialog v-model="shortcutHelp" append-to-body width="410px" title="编辑快捷键">
            <div class="shortcut-row" v-for="[label, keys] in shortcuts" :key="label">
              <span>{{ label }}</span><kbd>{{ keys.split(' / ').map(k => mod + ' + ' + k).join(' / ') }}</kbd>
            </div>
            <div class="shortcut-row"><span>增加 / 减少缩进</span><kbd>Tab / Shift + Tab</kbd></div>
            <div class="shortcut-row"><span>关闭查找或退出专注</span><kbd>Esc</kbd></div>
            <div class="shortcut-row"><span>粘贴截图</span><kbd>{{ mod }} + V</kbd></div>
            <p class="shortcut-note">正文中粘贴纯图片会上传至当前备忘录，单张上限 25 MB。带文字时按文本粘贴。</p>
            <p class="shortcut-note">在预览区点击待办框可直接更新正文。列表内回车继续，空项回车退出。Shift + Enter 仅换行。正文中按 Esc 后可用 Tab 切换控件。</p>
          </el-dialog>

          <input ref="assetInput" type="file" hidden @change="onAssetPick" />

          <!-- 编辑 + 预览 -->
          <div class="note-body" :class="`mode-${viewMode}`">
            <textarea
              v-show="viewMode !== 'preview'"
              ref="textareaRef" :key="activeId"
              @beforeinput="onBeforeInput" @compositionstart="beginInput" @paste="pasteImage"
              @compositionend="finishComposition" @blur="finishComposition"
              v-model="content"
              class="note-textarea"
              spellcheck="false"
              aria-label="备忘录正文"
              placeholder="写下此刻的想法…&#10;&#10;支持 Markdown 格式"
              @keydown="onKeydown" @keyup="nativeEnter = false"
            />
            <div
              v-show="viewMode !== 'edit'"
              ref="previewRef" class="note-preview" role="region" tabindex="0" aria-label="内容预览"
              :class="{ 'is-loading': previewLoading }"
              @change="togglePreviewTask" v-html="previewHtml"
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
          <el-button type="primary" :icon="resolveIcon('Plus')" :disabled="loading" @click="newNote">新建备忘录</el-button>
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
  font-size: 16px;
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
  font-size: 16px;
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

.note-preview :deep(li.check-item) { list-style:none; }
.note-preview :deep(input[data-task-offset]) {
  width: 18px; height: 18px; vertical-align: middle; accent-color: #835604;
  margin: 3px 6px 4px -1.5em; cursor: pointer;
}
.note-preview :deep(input[data-task-offset]:focus-visible) { outline:2px solid #aa670c; outline-offset:2px; }
.note-preview :deep(li.check-item:has(> input:checked)) { color:var(--tb-text-3); }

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
  .note-editor-bar .save-btn { margin-left: 0; padding-inline: 10px; }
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
.note-editor.is-focused {
  position: fixed;
  inset: 0;
  z-index: 115;
  border: none;
  border-radius: 0;
  padding: env(safe-area-inset-top) max(0px, (100% - 1350px)/2) env(safe-area-inset-bottom);
}
.note-editor.is-focused :is(.mode-edit .note-textarea, .mode-preview .note-preview) {
  padding-inline: max(20px, (100% - 840px)/2);
}
.note-tools { display:flex; margin-left:auto; }
.note-tools .tb-btn, .note-toolbar .el-icon { font-size: 17px; }
.note-tools [aria-pressed=true] { background:var(--tb-primary-bg); color:var(--tb-text-1); }
.note-toolbar :deep(.el-dropdown) { flex-shrink:0; }
.tb-task { font-size:17px; }
.note-toolbar .tb-record { position:sticky; right:0; }
.note-textarea, .note-preview { overscroll-behavior:contain; min-height:0; overflow:auto; }
.note-textarea:focus-visible { box-shadow:inset 0 2px var(--tb-accent); }
.shortcut-row { display:flex; gap:10px; align-items:center; justify-content:space-between; margin-block:9px; }
.shortcut-row kbd { border:1px solid var(--tb-border-light); border-radius:5px; background:var(--tb-bg-2); padding:3px 6px; font-size:13px; }
.shortcut-note { margin-top:16px; }
@container (max-width: 655px) {
  .note-toolbar .wide { display:none; }
  .note-toolbar { justify-content:space-between; }
}
@container (max-width: 410px) {
  .note-editor-bar { gap:6px; padding:8px; }
  .note-toolbar .tb-sep { display:none; }
  .note-toolbar .tb-btn { min-width:34px; }
  .mode-btn { padding-inline:7px; }
}
@container (max-width: 330px) {
  .note-tools .tb-btn { min-width:30px; }
  .mode-btn { padding-inline:5px; }
  .note-editor-bar .save-btn { padding-inline:6px; }
  .note-toolbar .tb-btn { min-width:30px; }
  .note-toolbar { gap:1px; }
}
@media (max-height: 540px) {
  .find + .note-toolbar:not(:has(.recording)) { display:none; }
  .note-editor:has(.find) .note-editor-bar { display:none; }
}
</style>
