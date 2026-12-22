import { continueList, LINE_MARK, wrapSelection, type EditResult } from './markdownEdit'

/** In-memory history for one note body. The selection before each action is restored on undo. */
export class NoteHistory {
  private past: EditResult[] = []
  private future: EditResult[] = []
  private lastType = ''
  private lastPos = -1
  private lastTime = 0

  get canUndo() { return this.past.length > 0 }
  get canRedo() { return this.future.length > 0 }

  clear() {
    this.past.length = this.future.length = 0
    this.lastType = ''
  }

  private push(stack: EditResult[], state: EditResult) {
    stack.push(state)
    // Keep at least one undo even for an unusually large document.
    let chars = 0
    for (let i = stack.length - 1; i >= 0; i--) {
      chars += stack[i].value.length
      if (i < stack.length - 1 && (chars > 4_000_000 || stack.length - i > 100)) {
        stack.splice(0, i + 1)
        break
      }
    }
  }

  record(before: EditResult, after: EditResult, type = '', now = Date.now()) {
    if (before.value === after.value) return
    const consecutive = ['insertText', 'deleteContentBackward', 'deleteContentForward'].includes(type)
      && type === this.lastType && now - this.lastTime < 750
      && before.start === before.end && before.start === this.lastPos
    if (!consecutive) this.push(this.past, before)
    this.lastPos = after.end
    this.lastTime = now
    this.lastType = type
    this.future.length = 0
  }

  move(current: EditResult, redo = false) {
    const state = (redo ? this.future : this.past).pop()
    if (state) this.push(redo ? this.past : this.future, current)
    this.lastType = ''
    return state
  }
}

/** Toggle inline decoration while keeping the same text selected. */
export function inlineFormat(doc: EditResult, marker: string, placeholder: string): EditResult {
  const { value, start, end } = doc
  const size = marker.length
  if (start >= size && value.slice(start - size, start) === marker && value.slice(end, end + size) === marker
      && (marker !== '*' || value[start - 2] !== '*' || value[end + 1] !== '*'
        || (value[start - 3] === '*' && value[end + 2] === '*'))) {
    return { value: value.slice(0, start - size) + value.slice(start, end) + value.slice(end + size),
      start: start - size, end: end - size }
  }
  return wrapSelection(value, start, end, marker, marker, placeholder)
}

export type LineAction = 'indent' | 'outdent' | 'ordered' | 'bullet' | 'task' | 'check' | 'quote' | 'h1' | 'h2' | 'h3' | 'plain'

const prefixes = {
  ordered: (i: number) => (i + 1) + '. ', bullet: () => '- ', task: () => '- [ ] ',
  quote: () => '> ', h1: () => '# ', h2: () => '## ', h3: () => '### ', plain: () => ''
}

const task = /^[-*+] \[([ xX])\] /

/** Change only the selected lines. A selection ending at column zero excludes the next line. */
export function editLines(doc: EditResult, action: LineAction): EditResult {
  const { value, start, end } = doc
  const left = start ? value.lastIndexOf('\n', start - 1) + 1 : 0
  const trailing = end > start && value[end - 1] === '\n'
  const nextLine = value.indexOf('\n', trailing ? end - 1 : end)
  const right = nextLine === -1 ? value.length : nextLine
  const rows = value.slice(left, right).split('\n').map(line => {
    const indent = /^[ \t]*/.exec(line)![0]
    const rest = line.slice(indent.length)
    const mark = LINE_MARK.exec(rest)?.[0] ?? ''
    return { line, indent, rest, mark, body: rest.slice(mark.length) }
  })
  const strip = rows.every(({ mark }) => {
    if (action === 'ordered') return /^\d+[.)]/.test(mark)
    if (action === 'bullet') return /^[-*+]\s+$/.test(mark)
    if (action === 'task') return task.test(mark)
    if (action === 'quote') return mark.startsWith('>')
    if (action === 'plain') return true
    if (action === 'h1' || action === 'h2' || action === 'h3') return mark.trim() === prefixes[action]().trim()
    return false
  })
  const lines = rows.map(({ line, indent, rest, body }, i) => {
    if (action === 'indent') return '  ' + line
    if (action === 'outdent') return line.replace(/^(?: {1,2}|\t)/, '')
    if (action === 'check') {
      const match = task.exec(rest)
      return indent + (match ? rest.replace(task, match[1] === ' ' ? '- [x] ' : '- [ ] ') : '- [ ] ' + body)
    }
    return indent + (strip ? '' : prefixes[action](i)) + body
  })
  const block = lines.join('\n')
  const result = value.slice(0, left) + block + value.slice(right)
  if (start !== end) return { value: result, start: left, end: left + block.length + Number(trailing) }
  const pos = Math.min(left + block.length, Math.max(left, start + block.length - (right - left)))
  return { value: result, start: pos, end: pos }
}

/** Keep code indentation without treating code as a Markdown list. */
export function smartEnter(doc: EditResult): EditResult | null {
  const { value, start, end } = doc
  if (start !== end || start === 0) return null
  const head = value.slice(0, start)
  const line = head.slice(head.lastIndexOf('\n') + 1)
  let fence = ''
  for (const m of head.matchAll(/^ {0,3}(\x60{3,}|~{3,})([^\n]*)/gm)) {
    if (!fence) fence = m[1]
    else if (m[1][0] === fence[0] && m[1].length >= fence.length && !m[2].trim()) fence = ''
  }
  let prefix = /^[ \t]*/.exec(line)![0]
  if (!fence) {
    if (value[start] && value[start] !== '\n' && /^(?:\s*)(?:\d+[.)]|[-*+](?:\s+\[[ xX]\])?)\s*$/.test(line)) return null
    const list = continueList(value, start, end)
    if (list) return list
    const quote = /^([ \t]*>+[ \t]?)(.*)$/.exec(line)
    if (quote) {
      if (!quote[2].trim() && (!value[start] || value[start] === '\n')) {
        const pos = start - line.length
        return { value: head.slice(0, pos) + value.slice(end), start: pos, end: pos }
      }
      prefix = quote[1]
    }
  }
  if (!prefix) return null
  const pos = start + prefix.length + 1
  return { value: head + '\n' + prefix + value.slice(end), start: pos, end: pos }
}

export const MAX_MATCHES = 50_000

/** Literal, non-overlapping search. Exclude attachment identifiers from replacement. */
export function findMatches(value: string, needle: string): number[] {
  const positions: number[] = []
  if (!needle) return positions
  const assets = /asset:[a-z0-9-]{6,}/gi
  let asset = assets.exec(value)
  let pos = 0
  while ((pos = value.indexOf(needle, pos)) !== -1) {
    while (asset && assets.lastIndex <= pos) asset = assets.exec(value)
    if (asset && pos + needle.length > asset.index) {
      pos = assets.lastIndex
      continue
    }
    positions.push(pos)
    if (positions.length > MAX_MATCHES) break
    pos += needle.length
  }
  return positions
}

export function replaceMatches(value: string, positions: number[], needle: string, replacement: string): EditResult {
  if (!needle || !positions.length || positions.length > MAX_MATCHES) throw new Error('请先缩小查找范围')
  if (value.length + (replacement.length - needle.length) * positions.length > 16_000_000) {
    throw new Error('替换后正文过长，请缩小查找范围')
  }
  const pieces: string[] = []
  let from = 0
  for (const pos of positions) {
    if (pos < from || !value.startsWith(needle, pos)) throw new Error('正文已更改，请重新查找')
    pieces.push(value.slice(from, pos), replacement)
    from = pos + needle.length
  }
  pieces.push(value.slice(from))
  const start = positions[0]
  return { value: pieces.join(''), start, end: start + replacement.length }
}

/** Mixed clipboard entries (e.g. copied web text + image) should keep normal paste behavior. */
export function clipboardImage(data: DataTransfer | null): File | null {
  if (!data || Array.from(data.types).some(type => type.startsWith('text/')) || data.getData('text/plain')) return null
  const files = Array.from(data.items)
  if (files.length !== 1 || files[0].kind !== 'file') return null
  const image = files[0].getAsFile()
  return image && /^image\/(?:png|jpeg|webp|gif)$/i.test(image.type) ? image : null
}

/** Use the original caret if its prefix is intact. Never overwrite intervening edits or a new selection. */
export function insertAttachment(original: EditResult, latest: EditResult, snippet: string): EditResult {
  const { value, start, end } = latest
  const same = original.value === value && original.start === start && original.end === end
  if (same) {
    const caret = start + snippet.length
    return { value: value.slice(0, start) + snippet + value.slice(end), start: caret, end: caret }
  }
  const pos = value.startsWith(original.value.slice(0, original.end)) ? original.end : value.length
  const shift = (p: number) => p < pos ? p : p + snippet.length
  return { value: value.slice(0, pos) + snippet + value.slice(pos), start: shift(start), end: shift(end) }
}

/** 只把能和预览一一对应的 Markdown 任务关联到正文。代码示例和手写表单不参与。 */
export function taskOffsets(source: string, checked: boolean[]): number[] {
  if (!checked.length || /<input\b/i.test(source)) return []
  const offsets: number[] = []
  let fence = ''
  for (const match of source.matchAll(/^(?:[ \t]*>[ \t]?)*[ \t]*(?:(\x60{3,}|~{3,})([^\n]*)|(?:[-*+]|\d{1,9}[.)])[ \t]+\[([ xX])\](?=[ \t]))/gm)) {
    if (match[1]) {
      if (!fence) fence = match[1]
      else if (match[1][0] === fence[0] && match[1].length >= fence.length && !match[2].trim()) fence = ''
      continue
    }
    if (fence) continue
    if (checked[offsets.length] !== (match[3] !== ' ')) return []
    offsets.push(match.index! + match[0].length - 2)
  }
  return checked.length === offsets.length ? offsets : []
}
