import { ElMessage } from 'element-plus'
import type { AuthUser } from './types'

export type EntryMode = 'login' | 'register' | 'activate' | 'recover'
export interface AccountOptions {
  setup: boolean
  linked: boolean
  registration: boolean
  email?: string
}

export function toLogin() {
  location.replace('/#/login')
  location.reload()
}

// 仅在本域其他窗口登录状态改变时刷新，消息里不传邮箱、凭据或数据。
const changes = typeof BroadcastChannel === 'function' ? new BroadcastChannel('tb-account') : null
if (changes) changes.onmessage = () => location.reload()
window.addEventListener('pageshow', event => { if (event.persisted) location.reload() })

async function call<T>(action: string, value?: Record<string, string>): Promise<T> {
  const write = value !== undefined
  let response: Response
  try {
    response = await fetch('/api/auth/' + action, {
      method: write ? 'POST' : 'GET', mode: 'same-origin', credentials: 'same-origin',
      cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(25000),
      headers: write ? { 'X-Toolbox': '1', 'Content-Type': 'application/json' } : {},
      body: write ? JSON.stringify(value) : undefined
    })
  } catch {
    throw new Error('暂时无法连接工具箱，请检查网络后重试')
  }
  const data = await response.json().catch(() => null)
  if (!response.ok || !data) throw new Error(data?.error || '暂时无法读取账号信息，请重试')
  return data
}

export const options = () => call<AccountOptions>('options')

async function proof(email: string, originalPassword: string): Promise<string> {
  const { legacyConfig, requireLegacyConfig } = await import('./legacyConfig')
  requireLegacyConfig()
  const { createClient } = await import('@supabase/supabase-js')
  const client = createClient(legacyConfig.url, legacyConfig.anonKey, {
    auth: {
      persistSession: false, autoRefreshToken: false, detectSessionInUrl: false,
      storageKey: 'activation-' + crypto.randomUUID()
    },
    global: {
      fetch: (input, init) => fetch(input, { ...init, credentials: 'omit', cache: 'no-store',
        redirect: 'error', signal: AbortSignal.timeout(15000) })
    }
  })
  try {
    const { data, error } = await client.auth.signInWithPassword({ email, password: originalPassword })
    if (error?.code === 'invalid_credentials') throw new Error('原工具箱邮箱或密码不正确')
    if (error?.status === 429) throw new Error('原账号验证次数过多，请稍后再试')
    if (!data.session || error) throw new Error('暂时无法验证原账号，请检查原 Supabase 项目是否可用')
    return data.session.access_token
  } finally {
    await client.auth.dispose()
  }
}

export async function enter(mode: Exclude<EntryMode, 'recover'>, email: string, password: string, oldPassword?: string) {
  const payload: Record<string, string> = { email, password }
  if (mode === 'activate' && oldPassword) payload.legacyToken = await proof(email, oldPassword)
  const account = await call<AuthUser>(mode, payload)
  changes?.postMessage('changed')
  return account
}

export async function signOut() {
  try {
    await call('logout', {})
    changes?.postMessage('changed')
    toLogin()
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : '退出失败，请重试')
  }
}

export async function changePassword(currentPassword: string, password: string): Promise<void> {
  await call('change-password', { currentPassword, password })
  changes?.postMessage('changed')
}

export async function createRecoveryCode(currentPassword: string): Promise<string> {
  return (await call<{code:string}>('recovery-code', { currentPassword })).code
}

export async function recover(email:string, code:string, password:string) {
  await call('recover', { email, code, password })
  changes?.postMessage('changed')
}
