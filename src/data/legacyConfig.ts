// 构建时仅接受可公开的浏览器配置。不要在 VITE_ 变量中使用服务端密钥。
export const legacyConfig = {
  url: (import.meta.env.VITE_SUPABASE_URL ?? '').trim().replace(/\/+$/, ''),
  anonKey: (import.meta.env.VITE_SUPABASE_ANON_KEY ?? '').trim()
} as const

export function requireLegacyConfig() {
  if (!legacyConfig.url.startsWith('https://') || !legacyConfig.anonKey) {
    throw new Error('未配置旧项目，无法验证原账号。请使用本站账号或导入本地备份。')
  }
}
