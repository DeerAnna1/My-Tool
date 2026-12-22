import { sitesRepository } from './sitesRepo'
import type { ApiConfig, AuthUser, ImageRecord, KnowledgeItem, Note, NoteAttachment, Tool, VaultFile } from './types'

export interface DataRepository {
  readonly mode: 'cloud'
  init(): Promise<AuthUser | null>

  getTools(): Promise<Tool[]>
  saveTools(tools: Tool[]): Promise<void>

  getKnowledgeItems(): Promise<KnowledgeItem[]>
  upsertKnowledgeItem(item: KnowledgeItem): Promise<void>
  deleteKnowledgeItem(id: string): Promise<void>
  /** 拖拽排序后批量保存 sort_order */
  saveKnowledgeOrder(items: KnowledgeItem[]): Promise<void>

  /* ---- 备忘录：Markdown 正文 + 附件（图片/音频/视频） ---- */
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

// 账号身份由本站服务端校验，不在浏览器保存凭据或用户数据副本。
export async function getRepository(): Promise<DataRepository> {
  return sitesRepository
}
