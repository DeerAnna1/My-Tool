import { toLogin } from './account'
import type { DataRepository } from './repository'
import type { AuthUser, NoteAttachment, VaultFile } from './types'
import { sanitizeFileName, validateVaultFile } from '../utils/vault'

const NOTE_ASSET_LIMIT = 25 * 1024 * 1024
const BINARY = 'application/octet-stream'

function recordPath(table: string, id: string): string {
  if (!id || id === '.' || id === '..') throw new Error('记录编号无效')
  return table + '/' + encodeURIComponent(id)
}

async function request(path: string, method = 'GET', body?: unknown, signal?: AbortSignal): Promise<Response> {
  const headers = new Headers()
  if (method !== 'GET') headers.set('X-Toolbox', '1')
  let payload: BodyInit | undefined
  if (body instanceof Blob) {
    headers.set('Content-Type', body.type || BINARY)
    payload = body
  } else if (body !== undefined) {
    headers.set('Content-Type', 'application/json')
    payload = JSON.stringify(body)
  }
  let response: Response
  try {
    response = await fetch('/api/' + path, {
      method, headers, signal, body: payload, mode: 'same-origin', credentials: 'same-origin',
      cache: 'no-store', redirect: 'manual'
    })
  } catch {
    throw new Error('无法连接工具箱，请检查网络后重试')
  }
  if (response.status === 401 || response.type === 'opaqueredirect') {
    if (path === 'session') return response
    toLogin()
    throw new Error('登录已过期，请重新登录工具箱')
  }
  if (!response.ok) {
    const details = await response.json().catch(() => null)
    if (typeof details?.error === 'string' && details.error) throw new Error(details.error)
    if (response.status === 413) throw new Error('上传内容超出大小限制')
    throw new Error('工具箱请求失败（HTTP ' + response.status + '）')
  }
  return response
}

async function decode<T>(response: Response): Promise<T> {
  try {
    return await response.json()
  } catch {
    throw new Error('工具箱返回内容异常，请刷新页面后重试')
  }
}

async function read<T>(path: string): Promise<T[]> {
  const rows = await decode<T[]>(await request(path))
  if (!Array.isArray(rows)) throw new Error('未能读取数据列表，请稍后重试')
  return rows
}

async function write(path: string, body?: unknown): Promise<void> {
  const result = await decode<{ ok: boolean }>(await request(path, body === undefined ? 'DELETE' : 'PUT', body))
  if (!result?.ok) throw new Error('未能确认保存结果，请刷新页面核对')
}

function ordered<T extends { sort_order: number }>(rows: T[]): T[] {
  return rows.map((row, sort_order) => ({ ...row, sort_order }))
}

async function upload<T extends NoteAttachment>(endpoint: string, file: File): Promise<T> {
  const name = encodeURIComponent(sanitizeFileName(file.name))
  const path = endpoint + (endpoint.includes('?') ? '&' : '?') + 'name=' + name
  const info = await decode<T>(await request(path, 'POST', file))
  if (!info?.path || !info.id || info.size !== file.size) {
    throw new Error('上传结果与原文件不一致，请刷新页面核对')
  }
  return info
}

async function readBlob(path: string, file?: VaultFile): Promise<Blob> {
  if (!path || !path.trim()) throw new Error('文件缺少存储路径')
  const response = await request('blob?path=' + encodeURIComponent(path))
  const blob = await response.blob()
  if (file && file.size > 0 && file.size !== blob.size) throw new Error('文件大小不一致，请重新下载')
  const mime = file?.mime || blob.type || BINARY
  return blob.type === mime ? blob : blob.slice(0, blob.size, mime)
}

export const sitesRepository: DataRepository = {
  mode: 'cloud',

  async init() {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 15000)
    try {
      const response = await request('session', 'GET', undefined, controller.signal)
      if (!response.ok) return null
      const user = await decode<AuthUser>(response)
      if (!user?.id) throw new Error('无法获取当前账号，请重新登录')
      return user
    } catch (error) {
      if (controller.signal.aborted) throw new Error('获取账号超时，请重试')
      throw error
    } finally {
      clearTimeout(timer)
    }
  },

  getTools: () => read('tools'),
  saveTools: tools => write('tools', ordered(tools)),

  getKnowledgeItems: () => read('knowledge_items'),
  upsertKnowledgeItem: item => write(recordPath('knowledge_items', item.id), item),
  deleteKnowledgeItem: id => write(recordPath('knowledge_items', id)),
  saveKnowledgeOrder: items => write('knowledge_items/order', ordered(items)),

  getNotes: () => read('notes'),
  upsertNote: note => write(recordPath('notes', note.id), note),
  deleteNote: id => write(recordPath('notes', id)),
  async uploadNoteAsset(noteId, file) {
    if (!noteId) throw new Error('缺少备忘录编号')
    if (!file.size) throw new Error('不能上传空文件')
    if (file.size > NOTE_ASSET_LIMIT) throw new Error('单个附件不能超过 25MB')
    return upload<NoteAttachment>('attachments?note=' + encodeURIComponent(noteId), file)
  },
  readNoteAsset: path => readBlob(path),

  getVaultFiles: () => read('vault_files'),
  async uploadVaultFile(file) {
    const invalid = validateVaultFile(file)
    if (invalid) throw new Error(invalid)
    return upload<VaultFile>('vault_files', file)
  },
  readVaultFile: file => readBlob(file.path, file),
  async renameVaultFile(id, name) {
    if (!name.trim()) throw new Error('文件名不能为空')
    await write(recordPath('vault_files', id), { name: sanitizeFileName(name) })
  },
  deleteVaultFile: id => write(recordPath('vault_files', id)),

  getApiConfigs: () => read('api_configs'),
  upsertApiConfig: config => write(recordPath('api_configs', config.id), config),
  deleteApiConfig: id => write(recordPath('api_configs', id)),

  getImageHistory: () => read('image_records'),
  addImageRecord: record => write(recordPath('image_records', record.id), record),
  deleteImageRecord: id => write(recordPath('image_records', id)),
  clearImageHistory: () => write('image_records')
}
