/**
 * 备忘录编辑器逻辑断言（纯函数层，不需要浏览器/登录）
 * 跑法：npm run test:note
 *
 * 覆盖最容易出错、又最影响手感的三件事：
 * 1. 回车自动续号（1. 2. 3. / • / 复选框），空项回车退出列表
 * 2. 工具栏在有序 ↔ 无序 ↔ 引用 ↔ 标题之间切换时不叠加标记
 * 3. Tab / Shift+Tab 的整段缩进
 */
import {
  continueList,
  indentSelection,
  markdownSummary,
  stripLinePrefix,
  toggleLinePrefix,
  wrapSelection
} from '../src/utils/markdownEdit'

let pass = 0
let fail = 0

function check(ok: boolean, label: string, detail?: string): void {
  if (ok) {
    pass++
    console.log(`  ✓ ${label}`)
  } else {
    fail++
    console.log(`  ✗ ${label}${detail ? ' —— ' + detail : ''}`)
  }
}

/** 把光标放到文本末尾，模拟「在最后一行按回车」 */
function caretAtEnd(text: string): { value: string; start: number; end: number } {
  return { value: text, start: text.length, end: text.length }
}

/** 便捷：在文本末尾按回车 */
function enterAtEnd(text: string) {
  const c = caretAtEnd(text)
  return continueList(c.value, c.start, c.end)
}

console.log('\n【1】回车自动续写列表标记')

check(enterAtEnd('1. 第一项')?.value === '1. 第一项\n2. ', '有序列表 1. → 自动续 2.', enterAtEnd('1. 第一项')?.value)
check(enterAtEnd('1. 第一项\n2. 第二项')?.value.endsWith('\n3. '), '有序列表序号递增到 3.')
check(enterAtEnd('9. 第九')?.value.endsWith('\n10. '), '两位数序号 9. → 10.')
check(enterAtEnd('- 香蕉')?.value === '- 香蕉\n- ', '无序列表 - 自动续 -', enterAtEnd('- 香蕉')?.value)
check(enterAtEnd('* 星号列表')?.value.endsWith('\n* '), '无序列表保留所用符号（*）')
check(enterAtEnd('- [ ] 待办')?.value === '- [ ] 待办\n- [ ] ', '任务列表续写为未勾选状态', enterAtEnd('- [ ] 待办')?.value)
check(enterAtEnd('1. ')?.value === '', '空列表项回车 → 清掉标记退出列表', JSON.stringify(enterAtEnd('1. ')?.value))
check(enterAtEnd('  1. 缩进项')?.value === '  1. 缩进项\n  2. ', '缩进层级被保留', JSON.stringify(enterAtEnd('  1. 缩进项')?.value))
check(enterAtEnd('普通段落') === null, '普通文字回车不拦截（返回 null 交给浏览器）')
{
  const t = '1. 有选区时不该自动续号'
  check(continueList(t, 3, t.length) === null, '存在选区时返回 null，避免误改')
}

console.log('\n【2】工具栏在标记之间切换（不叠加）')

const OL = /^\s*\d+[.)]\s+/
const UL = /^\s*[-*+]\s+(?!\[[ xX]\]\s)/
const QUOTE = /^\s*>\s?/
const HEAD = /^\s*#{1,6}\s+/

{
  // 普通文字 → 有序列表
  const t = '第一项'
  const r = toggleLinePrefix(t, 0, 0, (i) => `${i + 1}. `, OL)
  check(r.value === '1. 第一项', '正文 → 1. 第一项', r.value)
}
{
  // 多行 → 有序列表，各自编号
  const t = '甲\n乙\n丙'
  const r = toggleLinePrefix(t, 0, t.length, (i) => `${i + 1}. `, OL)
  check(r.value === '1. 甲\n2. 乙\n3. 丙', '多行一次变成 1./2./3.', r.value)
}
{
  // 已是有序列表 → 再点一次取消
  const t = '1. 甲\n2. 乙'
  const r = toggleLinePrefix(t, 0, t.length, (i) => `${i + 1}. `, OL)
  check(r.value === '甲\n乙', '再点一次取消标记', r.value)
}
{
  // 有序 → 无序：不出现「- 1. 甲」
  const t = '1. 甲\n2. 乙'
  const r = toggleLinePrefix(t, 0, t.length, () => '- ', UL)
  check(r.value === '- 甲\n- 乙', '1. → • 时先清旧标记', r.value)
}
{
  // 无序 → 标题
  const t = '- 甲'
  const r = toggleLinePrefix(t, 0, t.length, () => '## ', HEAD)
  check(r.value === '## 甲', '• → 标题不叠加', r.value)
}
{
  // 引用 → 任务列表
  const t = '> 记得交周报'
  const r = toggleLinePrefix(t, 0, t.length, () => '- [ ] ', /^\s*[-*+]\s+\[[ xX]\]\s+/)
  check(r.value === '- [ ] 记得交周报', '引用 → 任务列表不叠加', r.value)
}
{
  // 正文（还原）
  const t = '2. 第二条'
  const r = stripLinePrefix(t, 0, 0)
  check(r.value === '第二条', '「正文」清掉列表标记', r.value)
}
{
  // 只处理光标所在行，不波及邻近行
  const t = '上行\n3. 目标行\n下行'
  const caret = t.indexOf('目标')
  const r = toggleLinePrefix(t, caret, caret, () => '- ', UL)
  check(r.value === '上行\n- 目标行\n下行', '只改光标所在行', JSON.stringify(r.value))
}

console.log('\n【3】选区包裹与缩进')

{
  const t = '加粗这段'
  const r = wrapSelection(t, 0, t.length, '**', '**', '粗体文字')
  check(r.value === '**加粗这段**', '选中文字 → **加粗**', r.value)
  check(r.start === 2 && r.end === 6, '包裹后选区仍在原文字上', `${r.start}-${r.end}`)
}
{
  const t = ''
  const r = wrapSelection(t, 0, 0, '`', '`', 'code')
  check(r.value === '`code`', '空选区插入占位文字', r.value)
}
{
  const t = '1. 甲\n1. 乙'
  const r = indentSelection(t, 0, t.length, 1)
  check(r.value === '  1. 甲\n  1. 乙', 'Tab 整段缩进 2 空格', JSON.stringify(r.value))
}
{
  const t = '  1. 甲'
  const r = indentSelection(t, t.length, t.length, -1)
  check(r.value === '1. 甲', 'Shift+Tab 减少一级缩进', JSON.stringify(r.value))
}

console.log('\n【4】列表页摘要')

{
  const md = '## 会议纪要\n\n1. 讨论预算\n2. 安排人手\n\n![截图](asset:abc)\n\n`code` 与 [链接](https://a.com)'
  const s = markdownSummary(md)
  check(!s.includes('#') && !s.includes('asset:'), '摘要里不含 Markdown 记号与附件占位', s)
  check(s.includes('讨论预算') && s.includes('链接'), '保留可读正文内容', s)
}
{
  check(markdownSummary('') === '', '空内容返回空字符串')
  const long = markdownSummary('字'.repeat(300), 20)
  check(long.endsWith('…') && long.length === 21, '超长内容被截断并加省略号', long)
}

console.log(`\n===== 通过 ${pass} 项，失败 ${fail} 项 =====`)
if (fail > 0) process.exit(1)
