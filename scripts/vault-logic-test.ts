/** 宝库与工具顺序的纯逻辑回归测试（esbuild 打包后在 node 中真实运行） */
import { createRequire } from 'node:module'
import { classify, validateVaultFile, sanitizeFileName, kindLabel, kindIcon, MAX_VAULT_FILE_SIZE, VAULT_QUOTA_BYTES, formatBytes } from '../src/utils/vault'
import { anchoredTop, canvasScale, pageAt, pdfFrames, textChunk, visiblePages, PAGE_GAP } from '../src/utils/vaultReader'
import { csvToSheet, parseSheet } from '../src/utils/preview'
import { mergeDefaultTools, DEFAULT_TOOLS, type Tool } from '../src/data/types'

let pass = 0
let fail = 0
function check(cond: boolean, name: string, extra = ''): void {
  if (cond) {
    pass++
    console.log(`  ✓ ${name}`)
  } else {
    fail++
    console.log(`  ✗ ${name}${extra ? ` —— ${extra}` : ''}`)
  }
}

console.log('\n【1】文件类型识别')
const cases: [string, string][] = [
  ['照片.JPG', 'image'],
  ['海报.webp', 'image'],
  ['报告.pdf', 'pdf'],
  ['方案.docx', 'word'],
  ['README.md', 'markdown'],
  ['销售数据.xlsx', 'sheet'],
  ['导出.csv', 'sheet'],
  ['app.ts', 'code'],
  ['配置.json', 'code'],
  ['笔记.txt', 'text'],
  ['页面.html', 'html'],
  ['录音.m4a', 'audio'],
  ['录屏.mp4', 'video'],
  ['资料.zip', 'archive'],
  ['安装包.exe', 'unsupported'],
  ['没有扩展名', 'unsupported'],
  ['老文档.doc', 'unsupported']
]
for (const [name, expect] of cases) {
  const got = classify(name)
  check(got === expect, `${name} → ${expect}`, `实际 ${got}`)
}
check(classify('无扩展名图片', 'image/png') === 'image', '无扩展名但 MIME 是图片 → image')
check(classify('无扩展名PDF', 'application/pdf') === 'pdf', '无扩展名但 MIME 是 PDF → pdf')

console.log('\n【2】上传校验（含负面用例）')
check(validateVaultFile(new File(['x'], '  ')) !== null, '空文件名被拒绝')
check(validateVaultFile(new File([], '空.txt')) !== null, '0 字节文件被拒绝')
check(validateVaultFile(new File([new Uint8Array(MAX_VAULT_FILE_SIZE + 1)], '大.zip'))?.includes('50') === true, '超上限文件被拒绝且提示 50MB')
check(validateVaultFile(new File([new Uint8Array(1024)], '正常.txt')) === null, '正常小文件通过')

console.log('\n【3】文件名清洗')
check(sanitizeFileName('我的/报告:v2.pdf') === '我的_报告_v2.pdf', '路径与冒号被替换')
check(sanitizeFileName('   ') === '未命名文件', '空名兜底为「未命名文件」')

console.log('\n【4】CSV 解析（引号、逗号、转义）')
const sheet = csvToSheet('名称,备注,数量\n"含,逗号的名称",正常,3\n第二行,"含""引号""",5\n')
check(sheet.rows.length === 3, '解析出 3 行', `实际 ${sheet.rows.length}`)
check(sheet.rows[1][0] === '含,逗号的名称', '引号内的逗号不当分隔符')
check(sheet.rows[2][1] === '含"引号"', '连续双引号转义为一个引号')

console.log('\n【5】默认工具与顺序（备忘录、宝库都必须在知识库下面）')
const names = (list: Tool[]) => list.map((t) => t.name).join(' → ')
check(
  DEFAULT_TOOLS.map((t) => t.name).join(',') === '知识库,备忘录,宝库,图片制作',
  '规范顺序为 知识库→备忘录→宝库→图片制作'
)

const r1 = mergeDefaultTools([{ id: 'a', type: 'image_maker', name: '图片制作', icon: 'Picture', sort_order: 0 }])
check(names(r1.list) === '知识库 → 备忘录 → 宝库 → 图片制作', '仅有图片制作时，补齐后备忘录/宝库紧跟知识库', names(r1.list))
check(r1.changed === true, '检测到缺工具并标记 changed')

// 老账号（只有知识库/宝库/图片制作）升级后：备忘录应插在知识库之后，宝库位置不动
const legacy = mergeDefaultTools([
  { id: 'k', type: 'knowledge_base', name: '知识库', icon: 'Collection', sort_order: 0 },
  { id: 'v', type: 'vault', name: '宝库', icon: 'FolderOpened', sort_order: 1 },
  { id: 'i', type: 'image_maker', name: '图片制作', icon: 'Picture', sort_order: 2 }
])
check(
  names(legacy.list) === '知识库 → 备忘录 → 宝库 → 图片制作',
  '老账号升级后备忘录插到知识库下面、原顺序不乱',
  names(legacy.list)
)

const r2 = mergeDefaultTools([
  { id: 'x', type: 'image_maker', name: '图片制作', icon: 'Picture', sort_order: 0 },
  { id: 'y', type: 'knowledge_base', name: '知识库', icon: 'Collection', sort_order: 1 }
])
check(names(r2.list) === '图片制作 → 知识库 → 备忘录 → 宝库', '用户自定义过顺序时，备忘录/宝库插在知识库之后', names(r2.list))

const r3 = mergeDefaultTools(DEFAULT_TOOLS.map((t) => ({ ...t })))
check(r3.changed === false, '四个工具齐全时不改动')

console.log('\n【6】容量与展示常量')
check(MAX_VAULT_FILE_SIZE === 50 * 1024 * 1024, '单文件上限 50MB')
check(VAULT_QUOTA_BYTES === 1024 * 1024 * 1024, '配额提示 1GB')
check(formatBytes(MAX_VAULT_FILE_SIZE) === '50 MB', '50MB 格式化展示正确', formatBytes(MAX_VAULT_FILE_SIZE))
check(kindLabel('word') === 'Word 文档' && kindIcon('word').length > 0, 'Word 类型的标签与图标已定义')


console.log('\n【7】连续阅读与视区定位')
const portrait = new Map([[1, 1.5]])
const pages = pdfFrames(1000, 400, portrait)
check(pages[1].top === 600 + 2 * PAGE_GAP && pages[999].page === 1000, '长 PDF 保留全部页高与分隔')
check(pageAt(pages, pages[149].top + 10) === 149, '滚动后定位所在页')
check(pageAt(pages, -1) === 0 && pageAt(pages, 1e9) === 999, '滚动边界限制在首尾页')
const visible = visiblePages(pages, pages[500].top, 700)
check(visible.length <= 4 && visible.some(p => p.page === 501) && visible.some(p => p.page === 502), '只绘制当前视口及相邻页')
const resized = pdfFrames(1000, 800, portrait)
check(anchoredTop(pages, resized, pages[29].top + 300) === resized[29].top + 600, '放大时保持阅读到的页和页内位置')
const mixed = pdfFrames(1000, 400, new Map([[1, 1.5], [2, .75]]))
check(anchoredTop(pages, mixed, pages[2].top + 80) === mixed[2].top + 80, '识别横版页后校正后续页的滚动位置')
check(anchoredTop(pages, resized, 0) === 0, '适宽时保留首屏留白')
const dpr = canvasScale(5000, 8000, 3)
check(5000 * 8000 * dpr * dpr <= 4_000_001 && 8000 * dpr <= 4096, '超大页面限制像素开销')
check(canvasScale(300, 450, 2) === 2, '普通页保留高清屏分辨率')

console.log('\n【8】长文本分段')
const lines = Array.from({ length: 3421 }, (_, i) => i === 99 ? '' : '示例 ' + i)
const content = lines.join('\r\n')
const first = textChunk(content)
check(first.lines.length === 500 && first.lines[99] === '' && first.lines[499] === lines[499], '分段保留空行并兼容 Windows 换行')
let pos = first.offset
const result = [...first.lines]
while (pos < content.length) {
  const block = textChunk(content, pos)
  result.push(...block.lines)
  pos = block.offset
}
check(result.join('\r\n') === content, '超过 3000 行的文本可继续阅读至末行')
check(textChunk('').lines.length === 0 && textChunk('结尾\n').lines[0] === '结尾', '空文件与尾部换行处理')


console.log('\n【9】长工作表与列限制')
const longCSV = Array.from({ length: 5001 }, (_, i) => (i + 1) + ',条目 ' + (i + 1)).join('\n')
const longRows = csvToSheet(longCSV)
check(longRows.rows[500][1] === '条目 501' && longRows.rows[4999][0] === '5000', 'CSV 超过 500 行可继续滚动至第 5000 行')
check(longRows.truncated && longRows.rows.length === 5000, '第 5001 行触发明确的预览限制')
const wideRows = csvToSheet(Array.from({ length: 61 }, (_, i) => '列' + i).join(','))
check(wideRows.truncated && wideRows.rows[0].length === 60, '过宽 CSV 只保留前 60 列')
// esbuild 以 ESM 打包测试，xlsx 的 Node 入口仍通过 require 加载 stream。
globalThis.require = createRequire(import.meta.url)
const XLSX = await import('xlsx')
const book = XLSX.utils.book_new()
XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['第一个表']]), '一')
XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(Array.from({length:5001}, (_, i) => ['记录' + (i + 1)])), '二')
const data = new Blob([XLSX.write(book, {type:'array',bookType:'xlsx'})])
const initial = await parseSheet(data)
const second = await parseSheet(data, '二')
check(initial.rows[0][0] === '第一个表' && initial.sheets.length === 2, '首次读取保留完整工作表列表')
check(second.rows[500][0] === '记录501' && second.rows[4999][0] === '记录5000' && second.truncated, '复用工作簿切换至长表，跨分段正确保留后续数据')

console.log(`\n===== 通过 ${pass} 项，失败 ${fail} 项 =====`)
if (fail > 0) process.exit(1)
