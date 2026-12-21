/**
 * 宝库文件通用工具：类型识别、预览分类、体积格式化、编解码
 * 支持任意格式上传；能在线预览的格式走原生渲染，其余提供下载 / 新窗口打开
 */

/** 单文件体积上限（Supabase 免费版对象存储单文件上限为 50MB） */
export const MAX_VAULT_FILE_SIZE = 50 * 1024 * 1024

/** Supabase 免费版对象存储总量配额，仅用于界面用量提示 */
export const VAULT_QUOTA_BYTES = 1024 * 1024 * 1024

export type PreviewKind =
  | 'image'
  | 'pdf'
  | 'word'
  | 'markdown'
  | 'sheet'
  | 'text'
  | 'code'
  | 'html'
  | 'audio'
  | 'video'
  | 'archive'
  | 'unsupported'

const IMAGE_EXT = ['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'svg', 'ico', 'avif', 'heic']
const SHEET_EXT = ['xlsx', 'xls', 'csv', 'ods']
const WORD_EXT = ['docx']
const MARKDOWN_EXT = ['md', 'markdown', 'mdx']
const HTML_EXT = ['html', 'htm']
const AUDIO_EXT = ['mp3', 'wav', 'ogg', 'm4a', 'flac', 'aac', 'weba']
const VIDEO_EXT = ['mp4', 'webm', 'ogv', 'mov', 'mkv', 'avi']
const ARCHIVE_EXT = ['zip', 'rar', '7z', 'tar', 'gz', 'bz2']
const TEXT_EXT = ['txt', 'log', 'ini', 'conf', 'cfg', 'properties', 'env', 'srt', 'vtt']
const CODE_EXT = [
  'json', 'xml', 'yml', 'yaml', 'toml',
  'js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'vue',
  'py', 'java', 'c', 'cpp', 'h', 'hpp', 'cs', 'go', 'rs', 'rb', 'php', 'swift', 'kt', 'scala', 'lua', 'r', 'dart',
  'sql', 'sh', 'bash', 'zsh', 'bat', 'ps1',
  'css', 'scss', 'less', 'sass'
]

export function extOf(name: string): string {
  const m = /\.([a-z0-9]+)$/i.exec(name.trim())
  return m ? m[1].toLowerCase() : ''
}

export function baseName(name: string): string {
  return name.replace(/\.[^.]+$/, '') || name
}

/** 判断可预览类型：先看扩展名，扩展名缺失时回退到 MIME */
export function classify(name: string, mime = ''): PreviewKind {
  const ext = extOf(name)
  const m = mime.toLowerCase()
  const has = (arr: string[]) => arr.includes(ext)

  if (has(IMAGE_EXT) || (!ext && m.startsWith('image/'))) return 'image'
  if (ext === 'pdf' || m === 'application/pdf') return 'pdf'
  if (has(WORD_EXT) || m.includes('wordprocessingml')) return 'word'
  if (has(MARKDOWN_EXT)) return 'markdown'
  if (has(SHEET_EXT) || m.includes('spreadsheet') || m.includes('excel')) return 'sheet'
  if (has(HTML_EXT)) return 'html'
  if (has(AUDIO_EXT) || (!ext && m.startsWith('audio/'))) return 'audio'
  if (has(VIDEO_EXT) || (!ext && m.startsWith('video/'))) return 'video'
  if (has(ARCHIVE_EXT)) return 'archive'
  if (has(CODE_EXT)) return 'code'
  if (has(TEXT_EXT) || (!ext && m.startsWith('text/'))) return 'text'
  // 无扩展名但能当文本读的
  if (!ext && (m.includes('json') || m.includes('xml'))) return 'code'
  return 'unsupported'
}

export function isPreviewable(name: string, mime = ''): boolean {
  return classify(name, mime) !== 'unsupported'
}

/** 上传前校验（云端与本地共用同一套规则） */
export function validateVaultFile(file: File): string | null {
  if (!file.name || !file.name.trim()) return '文件名为空，无法上传'
  if (file.size === 0) return '不能上传空文件'
  if (file.size > MAX_VAULT_FILE_SIZE) {
    return `文件不能超过 ${formatBytes(MAX_VAULT_FILE_SIZE)}（当前 ${formatBytes(file.size)}）`
  }
  return null
}

export function kindLabel(kind: PreviewKind): string {
  const map: Record<PreviewKind, string> = {
    image: '图片',
    pdf: 'PDF',
    word: 'Word 文档',
    markdown: 'Markdown',
    sheet: '表格',
    text: '文本',
    code: '代码',
    html: '网页',
    audio: '音频',
    video: '视频',
    archive: '压缩包',
    unsupported: '文件'
  }
  return map[kind]
}

export function kindIcon(kind: PreviewKind): string {
  const map: Record<PreviewKind, string> = {
    image: 'Picture',
    pdf: 'Document',
    word: 'Tickets',
    markdown: 'Notebook',
    sheet: 'Grid',
    text: 'Document',
    code: 'Notebook',
    html: 'Monitor',
    audio: 'Headset',
    video: 'VideoPlay',
    archive: 'Box',
    unsupported: 'Files'
  }
  return map[kind]
}

export function formatBytes(bytes: number): string {
  if (!bytes || bytes < 0) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  const units = ['KB', 'MB', 'GB']
  let v = bytes / 1024
  let i = 0
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024
    i++
  }
  return `${v < 10 ? v.toFixed(1) : Math.round(v)} ${units[i]}`
}

export function formatTime(iso: string): string {
  try {
    const d = new Date(iso)
    const pad = (n: number) => String(n).padStart(2, '0')
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
  } catch {
    return iso
  }
}

/** 同 formatTime，但精确到秒（备忘录等需要分秒级展示的场景） */
export function formatTimeFull(iso: string): string {
  try {
    const d = new Date(iso)
    const pad = (n: number) => String(n).padStart(2, '0')
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
  } catch {
    return iso
  }
}

/** 清洗文件名：去掉路径分隔符等非法字符，保留下载安全 */
export function sanitizeFileName(name: string): string {
  return name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim() || '未命名文件'
}

/**
 * 文本解码：中文用户常见 GBK/GB18030 编码文件，UTF-8 解不出来时自动回退
 */
export async function decodeText(blob: Blob): Promise<string> {
  const buf = await blob.arrayBuffer()
  for (const enc of ['utf-8', 'gbk', 'big5']) {
    try {
      return new TextDecoder(enc, { fatal: true }).decode(buf)
    } catch {
      /* 换下一种编码 */
    }
  }
  return new TextDecoder('utf-8').decode(buf)
}

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/** 触发浏览器下载（走 Blob，保证原始文件名与内容） */
export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = sanitizeFileName(filename)
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  setTimeout(() => URL.revokeObjectURL(url), 4000)
}

export function openBlobInNewTab(blob: Blob): void {
  const url = URL.createObjectURL(blob)
  window.open(url, '_blank', 'noopener')
  setTimeout(() => URL.revokeObjectURL(url), 60000)
}
