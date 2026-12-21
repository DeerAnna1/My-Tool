/**
 * 数据仓库工厂：**只有云端多用户模式**（Supabase），不存在本地分支。
 *
 * 地址与 anon key 来自构建期环境变量（.env.local 的 VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY），
 * 已编译进产物，因此任何设备、任何浏览器打开都是同一套云端账号体系：
 * 同一账号在手机上登录，能看到电脑上传的知识库、宝库文件、API 配置。
 *
 * 这样设计的目的：避免「在 A 设备配置过、B 设备回退成本地模式」这类静默不一致
 * （本地模式会把数据写进单一浏览器，换设备就看不到）。
 */
import type { ApiConfig, AuthUser, ImageRecord, KnowledgeItem, Note, NoteAttachment, Tool, VaultFile } from './types'

export interface DataRepository {
  readonly mode: 'cloud'
  init(): Promise<AuthUser | null>
  signUp(email: string, password: string): Promise<AuthUser>
  signIn(email: string, password: string): Promise<AuthUser>
  signOut(): Promise<void>

  getTools(): Promise<Tool[]>
  saveTools(tools: Tool[]): Promise<void>

  getKnowledgeItems(): Promise<KnowledgeItem[]>
  upsertKnowledgeItem(item: KnowledgeItem): Promise<void>
  deleteKnowledgeItem(id: string): Promise<void>
  /** 拖拽排序后批量保存 sort_order */
  saveKnowledgeOrder(items: KnowledgeItem[]): Promise<void>

  /* ---- 备忘录：Markdown 正文 + 附件（图片/音频/视频，存 vault 桶 notes 目录） ---- */
  getNotes(): Promise<Note[]>
  upsertNote(note: Note): Promise<void>
  deleteNote(id: string): Promise<void>
  uploadNoteAsset(noteId: string, file: File): Promise<NoteAttachment>
  readNoteAsset(path: string): Promise<Blob>

  /* ---- 宝库：任意格式文件的上传 / 列表 / 读取 / 下载 / 删除 ---- */
  getVaultFiles(): Promise<VaultFile[]>
  uploadVaultFile(file: File): Promise<VaultFile>
  /** 读取文件本体（用于预览解析 / 下载），返回原始 Blob */
  readVaultFile(file: VaultFile): Promise<Blob>
  /** 重命名（仅改元数据，不动文件本体） */
  renameVaultFile(id: string, name: string): Promise<void>
  deleteVaultFile(id: string): Promise<void>

  getApiConfigs(): Promise<ApiConfig[]>
  upsertApiConfig(config: ApiConfig): Promise<void>
  deleteApiConfig(id: string): Promise<void>

  getImageHistory(): Promise<ImageRecord[]>
  addImageRecord(record: ImageRecord): Promise<void>
  deleteImageRecord(id: string): Promise<void>
  clearImageHistory(): Promise<void>
}

export interface SupabaseRuntimeConfig {
  url: string
  anonKey: string
}

/** 读取构建期注入的云端配置（anon key 设计上是公开的，安全由 RLS + Storage 策略保证） */
export function getSupabaseConfig(): SupabaseRuntimeConfig | null {
  const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
  const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined
  if (url && anonKey && /^https?:\/\/.+/.test(url)) return { url, anonKey }
  return null
}

const NOT_CONFIGURED =
  '云端未配置：缺少 VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY。请在项目根目录的 .env.local 中填写后重新构建部署。'

let repoPromise: Promise<DataRepository> | null = null

export function getRepository(): Promise<DataRepository> {
  if (!repoPromise) {
    repoPromise = (async () => {
      const cfg = getSupabaseConfig()
      if (!cfg) throw new Error(NOT_CONFIGURED)
      const mod = await import('./supabaseRepo')
      return mod.createSupabaseRepository(cfg)
    })()
  }
  return repoPromise
}
