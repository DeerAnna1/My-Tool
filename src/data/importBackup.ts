import type { ImportSource, Row, Table } from './importLegacy'

const tables: Table[] = ['tools', 'knowledge_items', 'notes', 'vault_files', 'api_configs', 'image_records']

function tableName(key: string): Table {
  const name = key.toLowerCase().replace(/^public\./, '').replace(/_rows$/, '')
  const table = tables.find(t => t === name)
  if (!table) throw new Error('无法识别备份表。请用工具箱原表名命名 JSON 文件或合并文件中的字段。')
  return table
}

function parseJSON(text: string, withKeys: boolean): unknown {
  try {
    // 在解析时移除密钥，避免将未选择的密钥留在待发送的记录中。
    return JSON.parse(text.replace(/^\uFEFF/, ''), (key, value) =>
      !withKeys && key === 'api_key' ? undefined : value
    )
  } catch {
    throw new Error('无法解析备份。请检查 JSON 文件和备忘录的附件清单。')
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function safePath(path: unknown): string {
  if (typeof path !== 'string' || /[\\%?#\u0000-\u001f]/.test(path) ||
      path.split('/').some(s => !s || s === '.' || s === '..')) {
    throw new Error('备份中存在无效的文件路径，请保留原始目录结构。')
  }
  return path
}

export async function backupSource(
  jsonFiles: File[], vaultFiles: File[], withKeys: boolean
): Promise<ImportSource> {
  if (!jsonFiles.length) throw new Error('请选择至少一个 JSON 备份文件。')
  let owner = ''
  const data = new Map<Table, Row[]>()
  const counts: Partial<Record<Table, number>> = {}
  const paths = new Set<string>()

  function addPath(path: unknown) {
    const key = safePath(path)
    if (!key.startsWith(owner + '/')) throw new Error('文件路径与备份账号不一致，请仅选择一个账号的数据。')
    paths.add(key)
  }

  function load(table: Table, rows: unknown) {
    if (data.has(table)) throw new Error(`重复选择了 ${table} 表，请只保留一份。`)
    if (!Array.isArray(rows)) throw new Error(`${table} 表应当是 JSON 数组。`)
    const ids = new Set<string>()
    const records: Row[] = []
    for (const [i, row] of rows.entries()) {
      if (!isObject(row) || typeof row.id !== 'string' || !row.id.trim()) {
        throw new Error(`${table} 表第 ${i + 1} 行缺少有效的 id。`)
      }
      if (typeof row.user_id !== 'string' || !/^[\w-]+$/.test(row.user_id)) {
        throw new Error(`${table} 表第 ${i + 1} 行缺少有效的 user_id，请重新导出并保留账号字段。`)
      }
      if (!owner) owner = row.user_id
      if (owner !== row.user_id) throw new Error('备份中有多个账号，请按 user_id 筛选后再导入。')
      if (ids.has(row.id)) throw new Error(`${table} 表第 ${i + 1} 行的 id 重复。`)
      ids.add(row.id)
      if (table === 'vault_files') addPath(row.path)
      if (table === 'notes') {
        const files = typeof row.attachments === 'string'
          ? parseJSON(row.attachments, false) : row.attachments ?? []
        if (!Array.isArray(files)) throw new Error(`备忘录第 ${i + 1} 行的附件清单格式有误。`)
        for (const file of files) addPath(file?.path)
        row.attachments = files
      }
      records.push(row as Row)
    }
    if (table === 'tools') records.sort((a, b) => Number(a.sort_order ?? 0) - Number(b.sort_order ?? 0))
    data.set(table, records)
    counts[table] = records.length
  }

  for (const file of jsonFiles) {
    if (!/\.json$/i.test(file.name)) throw new Error('请先选择 JSON 表文件，宝库目录在下方单独选择。')
    const doc = parseJSON(await file.text(), withKeys)
    if (Array.isArray(doc)) {
      load(tableName(file.name.slice(0, -5)), doc)
    } else if (isObject(doc) && Object.keys(doc).length) {
      for (const [key, rows] of Object.entries(doc)) load(tableName(key), rows)
    } else {
      throw new Error('备份应为单表行数组，或按工具箱原表名组织的 JSON 对象。')
    }
  }

  // 只映射记录中引用的完整对象路径。绝不按文件名回退匹配其他账号的同名文件。
  const objects = new Map<string, File>()
  for (const file of vaultFiles) {
    if (!file.webkitRelativePath) continue
    const path = file.webkitRelativePath.replace(/^vault\//, '')
    if (!paths.has(path)) continue
    if (objects.has(path)) throw new Error('目录中有重复的对象路径，请重新选择原始 vault 目录。')
    objects.set(path, file)
  }

  return {
    owner,
    counts,
    async *rows(table) {
      yield* data.get(table) ?? []
    },
    async blob(path) {
      const file = objects.get(safePath(path))
      if (!file) throw new Error('未找到原文件，请补齐 vault 目录并保留账号子目录后重试。')
      return file
    }
  }
}
