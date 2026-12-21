/**
 * 网站图标（favicon）多源回退
 *
 * 只用单一图标服务的问题：国内网络下 Google / 境外服务经常超时，
 * 结果是列表里大片「首字方块」，看起来像没做图标。
 * 这里按「成功率从高到低」排队，逐个尝试，第一个加载成功即停：
 *
 *   1. 站点自己的 /favicon.ico        —— 不依赖任何第三方
 *   2. DuckDuckGo 图标服务            —— 国内可达，命中率高
 *   3. favicon.im                     —— 会主动抓取并放大
 *   4. Google s2                      —— 兜底
 *
 * 成功（或全部失败）的源序号按域名记到 localStorage，下次直接命中，
 * 避免每次打开列表都重放一串失败请求。
 */

const CACHE_KEY = 'tb_favicon_src_v1'

type SourceCache = Record<string, number>

function readCache(): SourceCache {
  try {
    const raw = localStorage.getItem(CACHE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as unknown
    return parsed && typeof parsed === 'object' ? (parsed as SourceCache) : {}
  } catch {
    return {}
  }
}

function writeCache(cache: SourceCache): void {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(cache))
  } catch {
    /* 隐私模式下 localStorage 可能不可写，忽略即可 */
  }
}

function hostOf(url: string): string {
  try {
    const h = new URL(url).hostname
    return h.includes('.') ? h : ''
  } catch {
    return ''
  }
}

/** 该网址候选的图标地址列表（按优先级排列），无法解析则返回空数组 */
export function faviconCandidates(url: string): string[] {
  const host = hostOf(url)
  if (!host) return []
  return [
    // 统一用 https：https 页面加载 http 图标会被浏览器按混合内容拦掉
    `https://${host}/favicon.ico`,
    `https://icons.duckduckgo.com/ip3/${host}.ico`,
    `https://favicon.im/${host}?larger=true`,
    `https://www.google.com/s2/favicons?domain=${host}&sz=64`
  ]
}

/** 上次成功（或确认全部失败）的源序号；未记录过从 0 开始 */
export function preferredFaviconIndex(url: string): number {
  const host = hostOf(url)
  if (!host) return 0
  const cached = readCache()[host]
  return typeof cached === 'number' && cached >= 0 ? cached : 0
}

/**
 * 记住某域名当前可用的源序号。
 * `index >= 候选数量` 表示所有源都失败，下次直接显示首字，不再发请求。
 */
export function rememberFaviconIndex(url: string, index: number): void {
  const host = hostOf(url)
  if (!host) return
  const cache = readCache()
  if (cache[host] === index) return
  cache[host] = index
  writeCache(cache)
}
