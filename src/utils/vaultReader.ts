/** 连续阅读使用 CSS 像素定位。未进入视区的页先用首页比例估高。 */
export interface PdfFrame {
  page: number
  top: number
  height: number
}

export const PAGE_GAP = 12

export function pdfFrames(count: number, width: number, ratios: ReadonlyMap<number, number>): PdfFrame[] {
  const fallback = ratios.get(1) ?? Math.SQRT2
  let top = PAGE_GAP
  return Array.from({ length: count }, (_, index) => {
    const page = index + 1
    const height = Math.max(1, Math.round(width * (ratios.get(page) ?? fallback)))
    const frame = { page, top, height }
    top += height + PAGE_GAP
    return frame
  })
}

/** 二分定位阅读区域，页间距归到下一页。 */
export function pageAt(frames: PdfFrame[], y: number): number {
  let lo = 0, hi = frames.length - 1
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2)
    if (frames[mid].top + frames[mid].height <= y) lo = mid + 1
    else hi = mid
  }
  return lo
}

export function visiblePages(frames: PdfFrame[], top: number, height: number): PdfFrame[] {
  if (!frames.length) return []
  // 预先绘制紧邻视口的部分，不为长文档的所有页面分配画布。
  const margin = Math.min(480, height / 2)
  return frames.slice(pageAt(frames, top - margin), pageAt(frames, top + height + margin) + 1)
}

/** 缩放、切换专注模式或发现横版页时，保持当前页内的阅读位置。 */
export function anchoredTop(before: PdfFrame[], after: PdfFrame[], top: number): number {
  if (!before.length || !after.length) return 0
  const i = pageAt(before, top)
  const from = before[i], to = after[i]
  if (!to) return 0
  const offset = top - from.top
  return to.top + (offset < 0 ? offset : offset / from.height * to.height)
}

/** 高倍缩放时限制像素分配，避免移动端超出单画布容量。 */
export function canvasScale(width: number, height: number, dpr: number): number {
  return Math.min(dpr || 1, 2, 4096 / Math.max(width, height), Math.sqrt(4_000_000 / (width * height)))
}

/** 仅在读到末端时拆分下一段，避免一次拆开大日志，也不会静默丢掉 3000 行后的内容。 */
export function textChunk(text: string, start = 0, limit = 500) {
  const lines: string[] = []
  let offset = start
  while (lines.length < limit && offset < text.length) {
    const end = text.indexOf('\n', offset)
    if (end === -1) {
      lines.push(text.slice(offset))
      offset = text.length
    } else {
      lines.push(text.slice(offset, end).replace(/\r$/, ''))
      offset = end + 1
    }
  }
  return { lines, offset }
}

/** 安全边界还包括 iframe 的空 sandbox，禁止执行嵌入内容和自动请求外部资源。 */
export const readerHead = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; font-src data:; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<style>html { overscroll-behavior:contain; }</style>`
