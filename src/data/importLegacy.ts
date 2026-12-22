import { legacyConfig, requireLegacyConfig } from './legacyConfig'

export const labels = {
  tools: '工具排序', knowledge_items: '知识库', notes: '备忘录',
  vault_files: '宝库文件', api_configs: 'API 配置', image_records: '图片历史'
}
export type Table = keyof typeof labels
const tables = Object.keys(labels) as Table[]
export type Row = Record<string, unknown> & { id: string }
export interface ImportSource {
  counts: Partial<Record<Table, number>>
  owner: string
  rows(table: Table): AsyncIterable<Row>
  blob(path: string): Promise<Blob>
  dispose?(): Promise<void>
}

export interface MigrationProgress {
  current: string
  inserted: number
  skipped: number
  updated: number
  blobs: number
  errors: string[]
  totals?: Partial<Record<Table, number>>
  warning?: string
}

const noKeyColumns = 'id,user_id,provider,name,base_url,model,created_at'
const networkMessage = '无法连接原 Supabase 项目。请检查项目是否已暂停，也可以改用文件备份。'

/** 仅在用户选择原账号登录时载入 SDK。原账号和本站会话彼此独立。 */
export async function accountSource(email: string, password: string, withKeys: boolean): Promise<ImportSource> {
  requireLegacyConfig()
  const { createClient } = await import('@supabase/supabase-js')
  const client = createClient(legacyConfig.url, legacyConfig.anonKey, {
    auth: {
      persistSession: false, autoRefreshToken: false, detectSessionInUrl: false,
      storageKey: 'toolbox-import-' + crypto.randomUUID()
    },
    global: {
      fetch: (input, init) => fetch(input, {
        ...init, credentials: 'omit', cache: 'no-store', redirect: 'error',
        signal: AbortSignal.timeout(init?.method === 'POST' ? 20000 : 120000)
      })
    }
  })
  const dispose = () => client.auth.dispose()
  try {
    const { data: login, error } = await client.auth.signInWithPassword({ email: email.trim(), password })
    password = ''
    if (error || !login.user || !login.session) {
      if (error?.code === 'invalid_credentials') throw new Error('原工具箱邮箱或密码不正确。')
      if (error?.status === 429) throw new Error('登录次数过多，请稍后再试。')
      if (error?.code === 'email_not_confirmed') throw new Error('请先验证原账号的邮箱。')
      throw new Error(networkMessage)
    }
    const owner = login.user.id
    const counts: ImportSource['counts'] = {}
    // 请求一行 id 而非 HEAD，才能区分旧版缺表与连接失败。
    for (const table of tables) {
      const result = await client.from(table).select('id', { count: 'exact' }).eq('user_id', owner).limit(1)
      if (result.error) {
        if (['PGRST205', '42P01'].includes(result.error.code)) continue
        throw new Error('无法核对原库中的' + labels[table] + '数量，请检查连接和读取权限。')
      }
      if (result.count == null) throw new Error('原库没有返回' + labels[table] + '的记录数。')
      counts[table] = result.count
    }
    if (!Object.keys(counts).length) throw new Error('未找到原工具箱的数据表。')
    return {
      owner, counts, dispose,
      async *rows(table) {
        const size = table === 'image_records' ? 1 : table === 'notes' ? 20 : 100
        const columns = table === 'api_configs' && !withKeys ? noKeyColumns : '*'
        const total = counts[table] ?? 0
        for (let offset = 0; offset < total;) {
          let query = client.from(table).select(columns).eq('user_id', owner)
          if (table === 'tools') query = query.order('sort_order')
          const page = await query.order('id').range(offset, Math.min(total, offset + size) - 1)
          if (page.error) throw new Error('读取原库失败，请检查连接或重新登录。')
          if (!page.data?.length) throw new Error('原数据在导入期间发生了变化，请重新预览。')
          for (const row of page.data as unknown as Row[]) {
            if (row.user_id !== owner || !row.id) throw new Error('原记录的归属或编号无效。')
            yield row
          }
          offset += page.data.length
        }
      },
      async blob(path) {
        const result = await client.storage.from('vault').download(path)
        if (!result.data || result.error) throw new Error('无法下载原文件，请核对原宝库的文件和读取权限。')
        return result.data
      }
    }
  } catch (e) {
    await dispose()
    throw e instanceof TypeError ? new Error(networkMessage) : e
  }
}

type Status = 'inserted' | 'skipped' | 'updated'
type Result = { status: Status; size?: number }

async function write(target: string, body: BodyInit, contentType: string): Promise<Result> {
  const res = await fetch('/api/import/' + target, {
    method: typeof body === 'string' ? 'POST' : 'PUT',
    body, headers: { 'X-Toolbox': '1', 'Content-Type': contentType },
    credentials: 'same-origin', redirect: 'error', signal: AbortSignal.timeout(180000)
  })
  const data = await res.json().catch(() => null)
  if (!res.ok) {
    if (res.status === 401 || res.status === 403) throw new Error('本站会话已过期，请重新登录。')
    if (res.status === 413) throw new Error('文件或记录超出了本站的单次上传限制。')
    throw new Error(typeof data?.error === 'string' ? data.error.slice(0, 180) : '本站写入失败（HTTP ' + res.status + '）。')
  }
  if (!['inserted', 'skipped', 'updated'].includes(data?.status)) throw new Error('未能确认本站写入结果。')
  return data
}

function attachmentsOf(row: Row): Record<string, unknown>[] {
  let list = row.attachments ?? []
  if (typeof list === 'string') {
    try { list = JSON.parse(list) } catch { throw new Error('附件清单无法解析。') }
  }
  if (!Array.isArray(list) || list.some(x => !x || typeof x !== 'object')) throw new Error('附件清单格式不正确。')
  return list
}

async function copyObject(source: ImportSource, meta: Record<string, unknown>): Promise<void> {
  const path = meta.path
  if (typeof path !== 'string' || !path.startsWith(source.owner + '/') ||
      path.split('/').some(s => !s || s === '.' || s === '..') || /[\\%?#\x00-\x1f]/.test(path)) {
    throw new Error('原文件路径缺失或不属于此账号。')
  }
  const file = await source.blob(path)
  if (meta.size != null && Number(meta.size) !== file.size) throw new Error('源文件大小和记录不一致。')
  const mime = String(meta.mime || file.type || 'application/octet-stream')
  const result = await write('blob?path=' + encodeURIComponent(path), file, mime)
  if (result.size !== file.size) throw new Error('上传后的文件大小不一致，已跳过对应记录。')
}

/** 先确认附件，再写元数据。重试时跳过此前已确认的记录。 */
export async function transfer(
  source: ImportSource, withKeys: boolean, progress: MigrationProgress,
  confirmed: Set<string>, stopped: () => boolean
): Promise<void> {
  progress.errors = []
  progress.warning = ''
  for (const table of tables) {
    if (stopped()) break
    if (!source.counts[table]) continue
    let index = 0
    try {
      for await (const original of source.rows(table)) {
        if (stopped()) break
        index++
        const key = table + '/' + original.id
        if (confirmed.has(key)) continue
        const row = { ...original }
        const label = labels[table] + '（第 ' + index + ' 条）'
        progress.current = label
        try {
          if (table === 'api_configs' && !withKeys) delete row.api_key
          if (table === 'notes') row.attachments = attachmentsOf(row)
          const objects = table === 'notes' ? row.attachments as Record<string, unknown>[] : table === 'vault_files' ? [row] : []
          for (const [i, obj] of objects.entries()) {
            if (stopped()) break
            progress.current = label + ' · 文件 ' + (i + 1) + '/' + objects.length
            await copyObject(source, obj)
          }
          if (stopped()) break
          const res = await write(table, JSON.stringify(row), 'application/json')
          progress[res.status]++
          progress.blobs += objects.length
          confirmed.add(key)
        } catch (err) {
          progress.errors.push(label + ' · ' + describeError(err))
        }
      }
      if (!stopped() && index !== source.counts[table]) throw new Error('记录数有变化，请重新预览。')
    } catch (err) {
      progress.errors.push(labels[table] + ' · ' + describeError(err))
    }
  }
  progress.current = ''
  if (stopped()) {
    progress.warning = '已停止。已写入的内容会保留，可以继续导入。'
    return
  }
  try {
    const res = await fetch('/api/import/status', { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(15000) })
    if (!res.ok) throw new Error()
    progress.totals = await res.json()
  } catch {
    progress.warning = '本站暂时无法返回累计数量，已写入的记录会保留。'
  }
}

export function describeError(err: unknown): string {
  if (err instanceof DOMException && err.name === 'TimeoutError') return '请求超时，请重试。'
  return err instanceof Error && !(err instanceof TypeError) ? err.message : '请求失败，请检查网络并重试。'
}
