/**
 * 预览解析：Markdown → HTML、Excel → 二维数组
 * 两个解析库都通过动态 import 懒加载，不进首屏包，只有真正预览对应文件时才下载
 */
import { classify, decodeText, extOf } from './vault'

/* ---------------- Markdown ---------------- */

export async function renderMarkdown(text: string, options?: { breaks?: boolean }): Promise<string> {
  const { marked } = await import('marked')
  // breaks: 备忘录里单次换行更符合直觉；预览文件时保持标准 Markdown 语义
  const html = await marked.parse(text, { gfm: true, breaks: options?.breaks ?? false })
  return html
}

/* ---------------- 表格（xlsx / xls / csv / ods） ---------------- */

export interface SheetPreview {
  /** 全部工作表名 */
  sheets: string[]
  /** 当前表内容（首行通常为表头） */
  rows: string[][]
  truncated: boolean
}

export const SHEET_MAX_ROWS = 5000
export const SHEET_MAX_COLS = 60

export async function parseSheet(blob: Blob, sheetName?: string): Promise<SheetPreview> {
  const XLSX = await import('xlsx')
  const buf = await blob.arrayBuffer()
  // 仅展开选中的工作表。多取一行用于识别截断，并在转换二维数组前限制行列范围。
  const wb = XLSX.read(buf, {
    type: 'array', codepage: 936, sheets: sheetName ?? 0,
    sheetRows: SHEET_MAX_ROWS + 1, cellFormula: false, cellHTML: false
  })
  const sheets = wb.SheetNames
  const ws = wb.Sheets[sheetName ?? sheets[0]]
  if (!ws?.['!ref']) return { sheets, rows: [], truncated: Boolean(ws?.['!fullref']) }
  const bounds = XLSX.utils.decode_range(ws['!ref'])
  const full = XLSX.utils.decode_range(ws['!fullref'] || ws['!ref'])
  const truncated = full.e.r >= SHEET_MAX_ROWS || full.e.c - full.s.c >= SHEET_MAX_COLS
  const end = Math.min(bounds.e.r, SHEET_MAX_ROWS - 1)
  const lastCol = Math.min(bounds.e.c, bounds.s.c + SHEET_MAX_COLS - 1)
  const rows: string[][] = []
  for (let r = bounds.s.r; r <= end; r += 200) {
    const range = { s: { r, c: bounds.s.c }, e: { r: Math.min(r + 199, end), c: lastCol } }
    const block = XLSX.utils.sheet_to_json<string[]>(ws, {
      range, header: 1, raw: false, defval: '', blankrows: false
    })
    rows.push(...block)
  }
  return { sheets, rows, truncated }
}

/* ---------------- 文本 / 代码 ---------------- */

export async function readText(blob: Blob): Promise<string> {
  return decodeText(blob)
}

/**
 * 轻量 CSV 解析（支持引号包裹、转义双引号、逗号/分号/制表符分隔）
 * 纯文本格式无需加载体积较大的表格解析库
 */
export function csvToSheet(text: string, maxRows = SHEET_MAX_ROWS, maxCols = SHEET_MAX_COLS): SheetPreview {
  const src = text.replace(/^\uFEFF/, '')
  const firstLine = src.split(/\r?\n/, 1)[0] ?? ''
  const counts: Record<string, number> = {
    ',': (firstLine.match(/,/g) || []).length,
    ';': (firstLine.match(/;/g) || []).length,
    '\t': (firstLine.match(/\t/g) || []).length
  }
  const delim = Object.keys(counts).sort((a, b) => counts[b] - counts[a])[0] || ','

  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let inQuotes = false
  let wide = false
  function pushCell() {
    if (row.length < maxCols) row.push(cell)
    else wide = true
    cell = ''
  }

  for (let i = 0; i < src.length; i++) {
    const ch = src[i]
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"'
          i++
        } else {
          inQuotes = false
        }
      } else {
        cell += ch
      }
      continue
    }
    if (ch === '"') {
      inQuotes = true
    } else if (ch === delim) {
      pushCell()
    } else if (ch === '\n') {
      pushCell()
      rows.push(row)
      row = []
      cell = ''
      if (rows.length > maxRows) break
    } else if (ch !== '\r') {
      cell += ch
    }
  }
  if (cell !== '' || row.length > 0) {
    pushCell()
    rows.push(row)
  }

  const truncated = rows.length > maxRows || wide
  return {
    sheets: ['CSV'],
    rows: rows.slice(0, maxRows),
    truncated
  }
}

/** 简单的高亮无关代码展示：按行号排版 */
export function withLineNumbers(text: string): { n: number; line: string }[] {
  const lines = text.split(/\r?\n/)
  // 超大文本截断，避免渲染卡死
  const limited = lines.length > 3000 ? lines.slice(0, 3000) : lines
  return limited.map((line, i) => ({ n: i + 1, line }))
}

/** 判断某文件是否走文本/代码渲染路径（供 UI 决定读取方式） */
export function isTextLike(name: string, mime: string): boolean {
  const kind = classify(name, mime)
  return kind === 'text' || kind === 'code' || kind === 'markdown' || kind === 'html'
}

export function isSheetLike(name: string, mime: string): boolean {
  return classify(name, mime) === 'sheet'
}

/** csv 直接当文本读更快，xlsx/xls/ods 才需要解析库 */
export function isBinarySheet(name: string): boolean {
  const ext = extOf(name)
  return ext === 'xlsx' || ext === 'xls' || ext === 'ods'
}
