/**
 * 云端多用户模式（Supabase）——当前唯一运行模式：
 * - Auth：邮箱注册/登录，登录态持久化，换设备登录即拿到同一份数据
 * - PostgreSQL + RLS：每行带 user_id，数据库层强制数据隔离
 * - 宝库文件本体：Supabase Storage 私有桶 vault，路径 "{user_id}/{file_id}.{ext}"，
 *   Storage 策略按目录隔离，数据库只存元数据
 * - 图片历史：压缩后的 dataURL 存 text 列（体积小、数量有上限，无需额外桶）
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import type { ApiConfig, AuthUser, ImageRecord, KnowledgeItem, Note, NoteAttachment, Tool, VaultFile } from './types'
import { DEFAULT_TOOLS, mergeDefaultTools } from './types'
import type { DataRepository, SupabaseRuntimeConfig } from './repository'
import { SCHEMA_SQL } from './schema'
import { extOf, sanitizeFileName, validateVaultFile } from '@/utils/vault'

export { SCHEMA_SQL }

export const CLOUD_IMAGE_LIMIT = 24

/** 宝库文件所在的私有桶名（与初始化脚本中的桶名保持一致） */
export const VAULT_BUCKET = 'vault'

/** 备忘录单个附件上限（图片/音频/视频都走这里；避免一份笔记把免费额度吃光） */
export const NOTE_ASSET_LIMIT = 25 * 1024 * 1024

function friendlyError(msg: string): string {
  if (/rate limit/i.test(msg)) {
    return '操作太频繁：免费版邮件发送有限流。建议到 Supabase → Authentication → Providers → Email 关闭「Confirm email」，注册即可免邮件直接登录；或稍等 1 小时再试'
  }
  if (/invalid login credentials/i.test(msg)) return '邮箱或密码错误'
  if (/user already registered|already been registered/i.test(msg)) return '该邮箱已注册，请直接登录'
  if (/password should be at least/i.test(msg)) return '密码太短：至少 6 位'
  if (/invalid format|valid email/i.test(msg)) return '邮箱格式不正确'
  if (/failed to fetch|network/i.test(msg)) return '网络连接失败：请检查网络或 Supabase 地址是否正确'
  return msg
}

function uid(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0
    const v = c === 'x' ? r : (r & 0x3) | 0x8
    return v.toString(16)
  })
}

function isUuid(v: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)
}

/** Storage 常见错误翻译（桶不存在 / 策略拦截 / 超出单文件上限） */
function storageError(msg: string): string {
  if (/bucket not found/i.test(msg)) {
    return `存储桶 ${VAULT_BUCKET} 不存在：请到 Supabase 的 SQL Editor 执行初始化脚本，或在 Storage 页面手动新建名为 ${VAULT_BUCKET} 的私有桶`
  }
  if (/row-level security|violates row-level|new row violates/i.test(msg)) {
    return `存储桶策略拦截：请确认已执行初始化脚本中的 storage 策略部分（每人只能访问自己目录下的文件）`
  }
  if (/exceeded the maximum allowed size|object too large|too large/i.test(msg)) {
    return '文件超出 Supabase 单文件上限（免费版 50MB），请压缩后再上传'
  }
  if (/mime type .* not supported|invalid mime/i.test(msg)) {
    return '该文件类型被存储桶限制，请在 Supabase → Storage → vault 桶设置中放开 MIME 限制'
  }
  return `文件存储失败：${msg}`
}

/** 桶内路径按用户分目录，便于用 Storage 策略做目录级隔离 */
function vaultPath(userId: string, fileId: string, name: string): string {
  const ext = extOf(name)
  return `${userId}/${fileId}${ext ? `.${ext}` : ''}`
}

/** 备忘录附件路径：仍在 uid 首层目录下，复用同一套 Storage 隔离策略 */
function noteAssetPath(userId: string, noteId: string, assetId: string, name: string): string {
  const ext = extOf(name)
  return `${userId}/notes/${noteId}/${assetId}${ext ? `.${ext}` : ''}`
}

/** jsonb 列取回来可能是 null / 字符串 / 数组，统一成数组 */
function normalizeAttachments(raw: unknown): NoteAttachment[] {
  if (Array.isArray(raw)) return raw as NoteAttachment[]
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw)
      return Array.isArray(parsed) ? (parsed as NoteAttachment[]) : []
    } catch {
      return []
    }
  }
  return []
}

export function createSupabaseRepository(cfg: SupabaseRuntimeConfig): DataRepository {
  const client: SupabaseClient = createClient(cfg.url, cfg.anonKey, {
    auth: { persistSession: true, autoRefreshToken: true }
  })

  async function requireUser(): Promise<AuthUser> {
    const { data } = await client.auth.getSession()
    const user = data.session?.user
    if (!user) throw new Error('登录状态已失效，请重新登录')
    return { id: user.id, email: user.email ?? '' }
  }

  function wrapError(error: { message: string } | null, action: string): void {
    if (error) {
      // 常见错误翻译
      const msg = error.message || '未知错误'
      // 缺表：PostgREST 包成 PGRST205 "Could not find the table ... in the schema cache"，
      //       直连 Postgres 才是 "relation ... does not exist"。两种写法都要识别。
      if (
        /relation .* does not exist/i.test(msg) ||
        /Could not find the table .* schema cache/i.test(msg) ||
        /PGRST205/.test(msg)
      ) {
        throw new Error(`数据表尚未初始化：请到 Supabase → SQL Editor 执行初始化脚本（宝库页可一键复制完整 SQL）（${action}）`)
      }
      if (/row-level security/i.test(msg)) {
        throw new Error(`行级安全策略拦截：请确认已在 Supabase 执行初始化脚本（${action}）`)
      }
      if (/payload too large|exceeds the maximum/i.test(msg)) {
        throw new Error(`文件过大被数据库拒绝：请上传更小的文件（${action}）`)
      }
      throw new Error(`${action}失败：${msg}`)
    }
  }

  async function persistTools(user: AuthUser, tools: Tool[]): Promise<void> {
    // 规范化 id：保留已是 uuid 的旧 id，给非 uuid 的生成新 uuid
    const rows = tools.map((t, i) => ({
      id: isUuid(t.id) ? t.id : uid(),
      user_id: user.id,
      type: t.type,
      name: t.name,
      icon: t.icon,
      sort_order: i
    }))
    // 1) 先 upsert 新列表（原子：存在则更新 sort_order，不存在则插入）
    const { error: upsertError } = await client.from('tools').upsert(rows)
    wrapError(upsertError, '保存工具顺序')
    // 2) 删除不在新列表中的旧行（RLS 保证只删自己账号下的）
    // 关键：PostgREST 的 not.in 过滤器要求值列表包在圆括号里：
    //      .not('id', 'in', '(a,b,c)')。直接传数组会拼成 "not.in.a,b,c"，
    //      解析报错 "failed to parse filter (not.in.…)"；
    //      而传空字符串又会回到 .neq('id','') 那个 uuid 400。
    const keepIds = rows.map((r) => r.id)
    if (keepIds.length > 0) {
      const { error: delError } = await client
        .from('tools')
        .delete()
        .not('id', 'in', `(${keepIds.join(',')})`)
      wrapError(delError, '清理旧工具')
    }
  }

  /** 读取某条宝库记录的桶内路径（重命名后 UI 可能持有旧对象，故按 id 兜底查一次） */
  async function fetchVaultPath(id: string): Promise<string> {
    const { data } = await client.from('vault_files').select('path').eq('id', id).maybeSingle()
    return (data as { path: string | null } | null)?.path ?? ''
  }

  return {
    mode: 'cloud',

    async init(): Promise<AuthUser | null> {
      const { data } = await client.auth.getSession()
      const user = data.session?.user
      return user ? { id: user.id, email: user.email ?? '' } : null
    },

    async signUp(email: string, password: string): Promise<AuthUser> {
      email = email.trim().toLowerCase()
      const { data, error } = await client.auth.signUp({ email, password })
      if (error) throw new Error(friendlyError(error.message))
      if (!data.session) {
        throw new Error('注册成功！请到邮箱查收确认邮件，点击后再登录（若无需确认可直接尝试登录）')
      }
      return { id: data.user!.id, email }
    },

    async signIn(email: string, password: string): Promise<AuthUser> {
      email = email.trim().toLowerCase()
      const { data, error } = await client.auth.signInWithPassword({ email, password })
      if (error) throw new Error(friendlyError(error.message === 'Invalid login credentials' ? '邮箱或密码错误' : error.message))
      return { id: data.user.id, email: data.user.email ?? '' }
    },

    async signOut(): Promise<void> {
      await client.auth.signOut()
    },

    async getTools(): Promise<Tool[]> {
      const user = await requireUser()
      const { data, error } = await client.from('tools').select('*').order('sort_order')
      wrapError(error, '读取工具列表')
      if (!data || data.length === 0) {
        const seeded = DEFAULT_TOOLS.map((t) => ({ ...t, id: uid(), user_id: user.id }))
        const { error: insertError } = await client.from('tools').insert(seeded)
        wrapError(insertError, '初始化默认工具')
        return seeded
      }
      // 补齐后续版本新增的默认工具（如「宝库」），老账号无需手动添加
      const merged = mergeDefaultTools(data as Tool[])
      if (!merged.changed) return data as Tool[]
      const list = merged.list.map((t) => ({ ...t, id: isUuid(t.id) ? t.id : uid() }))
      await persistTools(user, list)
      return list
    },

    async saveTools(tools: Tool[]): Promise<void> {
      const user = await requireUser()
      // 全量覆盖式保存（个人工具数量极小，简单可靠）
      await persistTools(user, tools)
    },

    async getKnowledgeItems(): Promise<KnowledgeItem[]> {
      await requireUser()
      const { data, error } = await client.from('knowledge_items').select('*').order('sort_order')
      wrapError(error, '读取知识库')
      return (data ?? []) as KnowledgeItem[]
    },

    async upsertKnowledgeItem(item: KnowledgeItem): Promise<void> {
      const user = await requireUser()
      const { error } = await client.from('knowledge_items').upsert({
        ...item,
        user_id: user.id,
        created_at: item.created_at || new Date().toISOString()
      })
      wrapError(error, '保存知识库条目')
    },

    async deleteKnowledgeItem(id: string): Promise<void> {
      await requireUser()
      const { error } = await client.from('knowledge_items').delete().eq('id', id)
      wrapError(error, '删除知识库条目')
    },

    async saveKnowledgeOrder(items: KnowledgeItem[]): Promise<void> {
      const user = await requireUser()
      if (items.length === 0) return
      // 单次批量 upsert：一次网络往返完成整列 sort_order 更新
      const rows = items.map((it, i) => ({
        id: it.id,
        user_id: user.id,
        tool_id: it.tool_id,
        name: it.name,
        url: it.url,
        sort_order: i,
        created_at: it.created_at || new Date().toISOString()
      }))
      const { error } = await client.from('knowledge_items').upsert(rows)
      wrapError(error, '保存知识库顺序')
    },

    /* ---------------- 备忘录（正文在数据库，附件在 Storage） ---------------- */

    async getNotes(): Promise<Note[]> {
      await requireUser()
      const { data, error } = await client
        .from('notes')
        .select('id,title,content,pinned,attachments,created_at,updated_at')
        .order('updated_at', { ascending: false })
      wrapError(error, '读取备忘录')
      return (data ?? []).map((row) => {
        const r = row as Record<string, unknown>
        return {
          id: String(r.id),
          title: String(r.title ?? ''),
          content: String(r.content ?? ''),
          pinned: Boolean(r.pinned),
          attachments: normalizeAttachments(r.attachments),
          created_at: String(r.created_at ?? ''),
          updated_at: String(r.updated_at ?? '')
        } as Note
      })
    },

    async upsertNote(note: Note): Promise<void> {
      const user = await requireUser()
      const now = new Date().toISOString()
      const { error } = await client.from('notes').upsert({
        id: isUuid(note.id) ? note.id : uid(),
        user_id: user.id,
        title: note.title,
        content: note.content,
        pinned: note.pinned,
        attachments: note.attachments,
        created_at: note.created_at || now,
        updated_at: now
      })
      wrapError(error, '保存备忘录')
    },

    async deleteNote(id: string): Promise<void> {
      await requireUser()
      // 先取附件清单，删完记录再清理文件本体，避免留下无法管理的孤儿文件
      const { data } = await client.from('notes').select('attachments').eq('id', id).maybeSingle()
      const attachments = normalizeAttachments((data as { attachments?: unknown } | null)?.attachments)
      const { error } = await client.from('notes').delete().eq('id', id)
      wrapError(error, '删除备忘录')
      const paths = attachments.map((a) => a.path).filter(Boolean)
      if (paths.length > 0) await client.storage.from(VAULT_BUCKET).remove(paths)
    },

    async uploadNoteAsset(noteId: string, file: File): Promise<NoteAttachment> {
      const user = await requireUser()
      if (!file.size) throw new Error('不能上传空文件')
      if (file.size > NOTE_ASSET_LIMIT) {
        throw new Error(`单个附件不能超过 ${Math.round(NOTE_ASSET_LIMIT / 1024 / 1024)}MB`)
      }
      const id = uid()
      const name = sanitizeFileName(file.name)
      const mime = file.type || 'application/octet-stream'
      const path = noteAssetPath(user.id, noteId, id, name)
      const { error } = await client.storage.from(VAULT_BUCKET).upload(path, file, {
        contentType: mime,
        cacheControl: '3600',
        upsert: false
      })
      if (error) throw new Error(storageError(error.message))
      return { id, name, mime, size: file.size, path }
    },

    async readNoteAsset(path: string): Promise<Blob> {
      await requireUser()
      if (!path) throw new Error('附件路径为空')
      const { data, error } = await client.storage.from(VAULT_BUCKET).download(path)
      if (error || !data) throw new Error(storageError(error?.message ?? '附件不存在'))
      return data
    },

    /* ---------------- 宝库（文件本体在 Storage，元数据在数据库） ---------------- */

    async getVaultFiles(): Promise<VaultFile[]> {
      await requireUser()
      const { data, error } = await client
        .from('vault_files')
        .select('id,name,mime,size,path,created_at')
        .order('created_at', { ascending: false })
      wrapError(error, '读取宝库')
      return (data ?? []) as VaultFile[]
    },

    async uploadVaultFile(file: File): Promise<VaultFile> {
      const user = await requireUser()
      const invalid = validateVaultFile(file)
      if (invalid) throw new Error(invalid)

      const id = uid()
      const name = sanitizeFileName(file.name)
      const mime = file.type || 'application/octet-stream'
      const path = vaultPath(user.id, id, name)

      // 1) 文件本体先入桶
      const { error: upError } = await client.storage.from(VAULT_BUCKET).upload(path, file, {
        contentType: mime,
        cacheControl: '3600',
        upsert: false
      })
      if (upError) throw new Error(storageError(upError.message))

      // 2) 再写元数据；写失败则回滚对象，避免产生无法管理的孤儿文件
      const { data, error } = await client
        .from('vault_files')
        .insert({ id, user_id: user.id, name, mime, size: file.size, storage: 'bucket', path })
        .select('id,name,mime,size,path,created_at')
        .single()
      if (error) {
        await client.storage.from(VAULT_BUCKET).remove([path])
        wrapError(error, '保存文件记录')
      }
      return data as VaultFile
    },

    async readVaultFile(file: VaultFile): Promise<Blob> {
      await requireUser()
      const path = file.path || (await fetchVaultPath(file.id))
      if (!path) throw new Error('文件记录缺少存储路径，请删除后重新上传')
      const { data, error } = await client.storage.from(VAULT_BUCKET).download(path)
      if (error || !data) throw new Error(storageError(error?.message ?? '文件不存在'))
      // 保持原始 MIME，浏览器才能用正确的内置查看器渲染
      return data.type ? data : new Blob([data], { type: file.mime || 'application/octet-stream' })
    },

    async renameVaultFile(id: string, name: string): Promise<void> {
      await requireUser()
      // 只改展示名，桶内路径保持不变，避免产生移动/重传成本
      const { error } = await client
        .from('vault_files')
        .update({ name: sanitizeFileName(name) })
        .eq('id', id)
      wrapError(error, '重命名文件')
    },

    async deleteVaultFile(id: string): Promise<void> {
      await requireUser()
      const path = await fetchVaultPath(id)
      const { error } = await client.from('vault_files').delete().eq('id', id)
      wrapError(error, '删除文件')
      if (path) await client.storage.from(VAULT_BUCKET).remove([path])
    },

    async getApiConfigs(): Promise<ApiConfig[]> {
      await requireUser()
      const { data, error } = await client.from('api_configs').select('*').order('created_at')
      wrapError(error, '读取 API 配置')
      return (data ?? []) as ApiConfig[]
    },

    async upsertApiConfig(config: ApiConfig): Promise<void> {
      const user = await requireUser()
      const { error } = await client.from('api_configs').upsert({
        ...config,
        user_id: user.id,
        created_at: config.created_at || new Date().toISOString()
      })
      wrapError(error, '保存 API 配置')
    },

    async deleteApiConfig(id: string): Promise<void> {
      await requireUser()
      const { error } = await client.from('api_configs').delete().eq('id', id)
      wrapError(error, '删除 API 配置')
    },

    async getImageHistory(): Promise<ImageRecord[]> {
      await requireUser()
      const { data, error } = await client.from('image_records').select('*').order('created_at', { ascending: false }).limit(CLOUD_IMAGE_LIMIT)
      wrapError(error, '读取图片历史')
      return (data ?? []) as ImageRecord[]
    },

    async addImageRecord(record: ImageRecord): Promise<void> {
      const user = await requireUser()
      const { error } = await client.from('image_records').insert({ ...record, user_id: user.id })
      wrapError(error, '保存图片历史')
    },

    async deleteImageRecord(id: string): Promise<void> {
      await requireUser()
      const { error } = await client.from('image_records').delete().eq('id', id)
      wrapError(error, '删除图片历史')
    },

    async clearImageHistory(): Promise<void> {
      await requireUser()
      // 必须用合法的 uuid 字面量；空字符串会被 PostgREST 以
      // "invalid input syntax for type uuid" 拒绝，导致「清空图片历史」整接口失败。
      const { error } = await client
        .from('image_records')
        .delete()
        .neq('id', '00000000-0000-0000-0000-000000000000')
      wrapError(error, '清空图片历史')
    }
  }
}
