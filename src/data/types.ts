/* 数据模型：字段命名与数据库(snake_case)保持一致，避免转换层 */

export type ToolType = 'knowledge_base' | 'note' | 'vault' | 'image_maker'

export interface Tool {
  id: string
  type: ToolType
  name: string
  icon: string
  sort_order: number
}

export interface KnowledgeItem {
  id: string
  tool_id: string
  name: string
  url: string
  sort_order: number
  created_at: string
}

export type ApiProvider = 'openai' | 'stability' | 'custom'

export interface ApiConfig {
  id: string
  provider: ApiProvider
  name: string
  api_key: string
  base_url: string
  model: string
  created_at: string
}

export interface ImageRecord {
  id: string
  style_name: string
  engine: 'local' | 'ai'
  original_url: string
  result_url: string
  created_at: string
}

export interface AuthUser {
  id: string
  email: string
}

/**
 * 宝库文件：支持任意格式（图片 / Excel / PDF / Markdown / 音视频 / 压缩包…）
 * - 文件本体：Supabase Storage 私有桶 vault，路径 "{user_id}/{file_id}.{ext}"
 * - 数据库只存元数据；列表查询不碰文件本体，因此列表加载与文件大小无关
 * - 同一账号在任意设备登录，看到的都是同一份文件
 */
export interface VaultFile {
  id: string
  name: string
  mime: string
  size: number
  /** Storage 桶内路径（读取/删除文件本体时使用） */
  path: string
  created_at: string
}

/**
 * 备忘录附件：文件本体同样存 Storage 私有桶 vault，
 * 路径 "{user_id}/notes/{note_id}/{asset_id}.{ext}"（目录首层仍是 uid，复用既有隔离策略）
 * 正文里用自定义协议 asset:{id} 引用，渲染前替换成临时 blob URL。
 */
export interface NoteAttachment {
  id: string
  name: string
  mime: string
  size: number
  path: string
}

export interface Note {
  id: string
  title: string
  /** Markdown 正文 */
  content: string
  pinned: boolean
  attachments: NoteAttachment[]
  created_at: string
  updated_at: string
}

/** 规范工具顺序：新增工具按此顺序插到「前一个已存在工具」后面 */
export const DEFAULT_TOOLS: Tool[] = [
  { id: 'tool-knowledge-base', type: 'knowledge_base', name: '知识库', icon: 'Collection', sort_order: 0 },
  { id: 'tool-note', type: 'note', name: '备忘录', icon: 'Notebook', sort_order: 1 },
  { id: 'tool-vault', type: 'vault', name: '宝库', icon: 'FolderOpened', sort_order: 2 },
  { id: 'tool-image-maker', type: 'image_maker', name: '图片制作', icon: 'Picture', sort_order: 3 }
]

/**
 * 补齐缺失的默认工具（老账号升级后也能拿到新增的「宝库」）
 * 插入规则：紧跟规范顺序中**前一个已存在**的工具（保证「宝库」始终在「知识库」下面，
 * 即使用户此前已自定义过工具顺序也不跑偏）；前面没有则退到后一个已存在工具之前。
 */
export function mergeDefaultTools(tools: Tool[]): { list: Tool[]; changed: boolean } {
  // 先按 type 去重（保留排序靠前的第一条）：
  // 早期 persistTools 的「先删后插」bug 可能给同一类型留下多行，
  // 表现为侧边栏出现两个「备忘录」，这里读的时候顺手清掉。
  const seen = new Set<string>()
  const deduped = tools.filter((t) => {
    if (seen.has(t.type)) return false
    seen.add(t.type)
    return true
  })
  const dedupedChanged = deduped.length !== tools.length

  const existingTypes = new Set(deduped.map((t) => t.type))
  const missing = DEFAULT_TOOLS.filter((d) => !existingTypes.has(d.type))
  if (missing.length === 0) {
    return dedupedChanged
      ? { list: deduped.map((t, i) => ({ ...t, sort_order: i })), changed: true }
      : { list: tools, changed: false }
  }

  const list = [...deduped]
  for (const d of missing) {
    const ci = DEFAULT_TOOLS.findIndex((x) => x.type === d.type)

    let insertAt = -1
    // 1) 插到规范顺序中前一个已存在工具之后
    for (let i = ci - 1; i >= 0; i--) {
      const idx = list.findIndex((t) => t.type === DEFAULT_TOOLS[i].type)
      if (idx >= 0) {
        insertAt = idx + 1
        break
      }
    }
    // 2) 前无参照时，插到后一个已存在工具之前
    if (insertAt < 0) {
      for (let i = ci + 1; i < DEFAULT_TOOLS.length; i++) {
        const idx = list.findIndex((t) => t.type === DEFAULT_TOOLS[i].type)
        if (idx >= 0) {
          insertAt = idx
          break
        }
      }
    }
    // 3) 都没有则追加到末尾
    if (insertAt < 0) insertAt = list.length

    list.splice(insertAt, 0, { ...d })
    existingTypes.add(d.type)
  }
  return { list: list.map((t, i) => ({ ...t, sort_order: i })), changed: true }
}
