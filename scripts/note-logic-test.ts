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

import { NoteHistory, editLines, inlineFormat, smartEnter, findMatches, replaceMatches, clipboardImage, insertAttachment, taskOffsets } from '../src/utils/noteEditor'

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

console.log('\n【5】实际编辑操作与选区')
{
  const fresh = editLines(caretAtEnd(''), 'task')
  check(fresh.value === '- [ ] ' && fresh.start === 6 && fresh.end === 6, '空段落切换任务后可直接输入')
  const indented = editLines(caretAtEnd('  - [x] 检查'), 'indent')
  check(indented.value === '    - [x] 检查' && indented.start === indented.end && indented.end === indented.value.length, '缩进保持光标而不会选中并覆盖整行')
  const current = editLines({ value: '甲\n乙\n丙', start: 0, end: 4 }, 'ordered')
  check(current.value === '1. 甲\n2. 乙\n丙' && current.end === current.value.indexOf('丙'), '选区截至下一行行首，排除该行')
  check(editLines(current, 'plain').value === '甲\n乙\n丙', '多行恢复正文')
  check(editLines(caretAtEnd('  ## 标题'), 'h3').value === '  ### 标题', '直接更换标题级别并保留缩进')
  check(editLines(caretAtEnd('  ### 标题'), 'h3').value === '  标题', '重复选择同级标题，取消标记')
  const todo = editLines(caretAtEnd('  - [ ] 核对'), 'check')
  check(todo.value === '  - [x] 核对' && editLines(todo, 'check').value === '  - [ ] 核对', '切换任务状态保留原缩进')
  const bold = inlineFormat({ value: '你好', start: 0, end: 2 }, '**', '')
  check(inlineFormat(bold, '**', '').value === '你好', '加粗快捷键再按一次取消')
  check(inlineFormat(bold, '*', '').value === '***你好***', '粗体上可继续加斜体')
  check(smartEnter(caretAtEnd('> 引用'))?.value === '> 引用\n> ', '引用行按回车继续')
  check(smartEnter(caretAtEnd('> '))?.value === '', '空引用行按回车退出')
  check(smartEnter(caretAtEnd('```py\n  - example'))?.value.endsWith('\n  '), '代码围栏内只延续缩进')
  check(smartEnter(caretAtEnd('```\n```\n- [x] 测试'))?.value.endsWith('\n- [ ] '), '结束代码块后继续待办列表')
  check(smartEnter({ value: '1. 文字', start: 3, end: 3 }) === null, '列表项首换行不删除标记和后方正文')
}

console.log('\n【6】逐步撤销、重做与笔记隔离')
{
  const history = new NoteHistory()
  const a = caretAtEnd('甲')
  const b = caretAtEnd('甲乙')
  const c = caretAtEnd('甲乙丙')
  history.record(a, b, 'insertText', 10)
  history.record(b, c, 'insertText', 90)
  check(history.move(c)?.value === a.value && !history.canUndo && history.canRedo, '相邻连续输入合并一次撤销')
  check(history.move(a, true)?.value === c.value, '重做恢复连续输入结果')
  const selection = { ...c, start: 1 }
  const action = inlineFormat(selection, '**', '')
  history.record(selection, action)
  const restored = history.move(action)
  check(restored?.start === 1 && restored.end === 3 && restored.value === c.value, '撤销格式时恢复原始选区')
  history.record(c, a)
  check(!history.canRedo, '撤销后发生新编辑，清除旧重做分支')
  history.clear()
  check(!history.canUndo && !history.canRedo, '切换笔记不携带其他笔记历史')
  history.record(a, b, 'composition')
  history.record(b, c, 'composition')
  check(history.move(c)?.value === b.value, '两次输入法提交独立撤销')
}

console.log('\n【7】正文查找和替换')
{
  const text = 'a.a. 文本 ![照片](asset:abcdef-123456) 文本'
  check(findMatches(text, '').length === 0, '空查询不匹配')
  check(findMatches(text, '.').join(',') === '1,3', '句号按字面量匹配')
  check(findMatches('aaaaa', 'aa').join(',') === '0,2', '重复匹配不重叠')
  check(findMatches(text, '123456').length === 0 && findMatches(text, '(asset').length === 0, '保留附件引用标识')
  const locations = findMatches(text, '文本')
  const replacement = replaceMatches(text, locations, '文本', '$&')
  check(replacement.value === 'a.a. $& ![照片](asset:abcdef-123456) $&', '全部替换按字面量写入特殊符号')
  check(replaceMatches(text, [locations[0]], '文本', '').value === 'a.a.  ![照片](asset:abcdef-123456) 文本', '只删除一处匹配')
  let blocked = false
  try { replaceMatches('abc', [0], 'b', 'x') } catch { blocked = true }
  check(blocked, '文本已经改变时不按过期位置替换')
  blocked = false
  try { replaceMatches('a'.repeat(5000), Array.from({ length: 5000 }, (_, i) => i), 'a', 'b'.repeat(4000)) } catch { blocked = true }
  check(blocked, '替换前拒绝过大的输出')
}

console.log('\n【8】图片粘贴与异步插入')
{
  const clip = (type: string, text?: string) => ({
    types: text ? ['Files', 'text/plain'] : ['Files'],
    getData: () => text || '',
    items: [{ kind: 'file', getAsFile: () => ({ type }) }]
  } as unknown as DataTransfer)
  check(clipboardImage(clip('image/png'))?.type === 'image/png', '纯截图交给附件上传')
  check(clipboardImage(clip('image/jpeg', '正文')) === null, '图文一起粘贴时保留默认文本行为')
  check(clipboardImage(clip('application/pdf')) === null && clipboardImage(clip('image/svg+xml')) === null, '非图片和 SVG 不触发自动上传')
  const original = { value: '甲乙', start: 1, end: 1 }
  const pasted = insertAttachment(original, original, '[图]')
  check(pasted.value === '甲[图]乙' && pasted.start === 4 && pasted.end === 4, '静止光标在原位置粘贴，光标放在图片标记后')
  const after = insertAttachment(original, { value: '甲文字乙', start: 3, end: 4 }, '[图]')
  check(after.value === '甲[图]文字乙' && after.value.slice(after.start, after.end) === '乙', '上传期间保留新输入及新选区')
  const moved = insertAttachment(original, caretAtEnd('丙丁'), '[图]')
  check(moved.value === '丙丁[图]', '起始位置已改变时在末尾追加，不覆盖新内容')
}

console.log('\n【9】预览区勾选待办')
{
  const sample = '🍂 计划\r\n- [ ] 阅读\n  * [X] 摘录\n~~~md\n- [x] 示例\n~~~\n> 2. [x] 整理'
  const pos = taskOffsets(sample, [false,true,true])
  check(pos.length === 3 && pos[0] === sample.indexOf('[ ]') + 1 && pos[1] === sample.indexOf('X') && pos[2] === sample.lastIndexOf('x'), '含表情、换行、嵌套、引用的任务正确定位并忽略代码块')
  check(!taskOffsets(sample,[true,true,true]).length, '正文与已勾选状态不一致时保持只读')
  check(!taskOffsets(sample,[false,true]).length, '正文和预览数量不一致时禁止写回')
  check(!taskOffsets('<input checked>\n- [ ] 示例', [false]).length, '手写表单不绑定待办事件')
}

console.log(`\n===== 通过 ${pass} 项，失败 ${fail} 项 =====`)
if (fail > 0) process.exit(1)
