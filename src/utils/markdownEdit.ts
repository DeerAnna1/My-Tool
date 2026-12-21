/**
 * Markdown 编辑器的纯函数层：所有操作只依赖（文本, 选区）→ 返回（新文本, 新选区）。
 *
 * 抽出来的原因：列表续号、缩进、前缀切换这些行为是「备忘录好不好用」的关键，
 * 但它们埋在 textarea 事件里就没法单元测试。抽成纯函数后可以直接喂字符串断言，
 * 也能保证不同入口（工具栏按钮 / 快捷键）走的是同一套逻辑。
 */

export interface EditResult {
  value: string
  start: number
  end: number
}

/** 行首标记：有序列表、无序列表、任务列表、引用、标题 */
export const LINE_MARK = /^(\s*)(?:[-*+]\s+(?:\[[ xX]\]\s+)?|\d+[.)]\s+|>\s?|#{1,6}\s+)/

/** 取选区覆盖到的整行范围 */
function lineRange(value: string, start: number, end: number): { lineStart: number; lineEnd: number } {
  const lineStart = value.lastIndexOf('\n', start - 1) + 1
  const nl = value.indexOf('\n', end)
  return { lineStart, lineEnd: nl === -1 ? value.length : nl }
}

/** 选区包裹：**粗体**、*斜体*、`代码`、~~删除线~~。空选区时插入占位文字并选中它 */
export function wrapSelection(
  value: string,
  start: number,
  end: number,
  before: string,
  after: string,
  placeholder = '文字'
): EditResult {
  const selected = value.slice(start, end) || placeholder
  return {
    value: value.slice(0, start) + before + selected + after + value.slice(end),
    start: start + before.length,
    end: start + before.length + selected.length
  }
}

/**
 * 行级标记切换。已全部是同一标记 → 取消；否则先清掉原有标记再套新标记，
 * 避免出现 `> 1. - 文字` 这种叠加。
 */
export function toggleLinePrefix(
  value: string,
  start: number,
  end: number,
  make: (index: number) => string,
  detect: RegExp
): EditResult {
  const { lineStart, lineEnd } = lineRange(value, start, end)
  const lines = value.slice(lineStart, lineEnd).split('\n')
  const allMatched = lines.every((l) => detect.test(l))

  const next = lines.map((line, i) => {
    if (allMatched) return line.replace(LINE_MARK, '$1')
    const stripped = line.replace(LINE_MARK, '$1')
    // 空行只留标记，不要行尾空格
    return stripped.trim() === '' ? make(i).replace(/\s+$/, '') : make(i) + stripped
  })
  const block = next.join('\n')
  const caret = lineStart + block.length
  return { value: value.slice(0, lineStart) + block + value.slice(lineEnd), start: caret, end: caret }
}

/** 清掉行首标记（还原为正文） */
export function stripLinePrefix(value: string, start: number, end: number): EditResult {
  const { lineStart, lineEnd } = lineRange(value, start, end)
  const line = value.slice(lineStart, lineEnd).replace(LINE_MARK, '$1')
  const caret = lineStart + line.length
  return { value: value.slice(0, lineStart) + line + value.slice(lineEnd), start: caret, end: caret }
}

/**
 * 回车自动续写列表标记：`1. ` → `2. `，`- ` → `- `，`- [ ] ` → `- [ ] `。
 * 若当前行只有标记没有内容，则清掉标记（退出列表）。
 * 返回 null 表示「不是列表行，交给浏览器默认插入换行」。
 */
export function continueList(value: string, start: number, end: number): EditResult | null {
  if (start !== end) return null
  const lineStart = value.lastIndexOf('\n', start - 1) + 1
  const line = value.slice(lineStart, start)

  const markerOnly = /^(\s*)(?:\d+[.)]|[-*+]|[-*+]\s+\[[ xX]\])\s*$/.exec(line)
  if (markerOnly) {
    const indent = markerOnly[1] ?? ''
    const caret = lineStart + indent.length
    return { value: value.slice(0, lineStart) + indent + value.slice(start), start: caret, end: caret }
  }

  const m = /^(\s*)(?:(\d+)([.)])\s+|([-*+])\s+(\[[ xX]\]\s+)?)/.exec(line)
  if (!m) return null

  let insert = ''
  if (m[2]) insert = `\n${m[1]}${Number(m[2]) + 1}${m[3]} `
  else if (m[5]) insert = `\n${m[1]}- [ ] `
  else if (m[4]) insert = `\n${m[1]}${m[4]} `

  const caret = start + insert.length
  return { value: value.slice(0, start) + insert + value.slice(start), start: caret, end: caret }
}

/** Tab / Shift+Tab：整段缩进或减少一级（每级 2 空格） */
export function indentSelection(value: string, start: number, end: number, dir: 1 | -1): EditResult {
  const { lineStart, lineEnd } = lineRange(value, start, end)
  const block = value
    .slice(lineStart, lineEnd)
    .split('\n')
    .map((l) => (dir === 1 ? '  ' + l : l.replace(/^ {1,2}/, '')))
    .join('\n')
  return {
    value: value.slice(0, lineStart) + block + value.slice(lineEnd),
    start: lineStart,
    end: lineStart + block.length
  }
}

/** 去掉 Markdown 记号后取纯文本摘要（列表页预览用） */
export function markdownSummary(md: string, max = 120): string {
  const text = md
    .replace(/```[\s\S]*?```/g, ' [代码块] ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' [图片] ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[#>*_`~\-|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  return text.length > max ? text.slice(0, max) + '…' : text
}
