/**
 * AI 图片生成：浏览器直连用户自己配置的 API。
 * 密钥仅保存在用户自己的账号数据中，不进代码、不进构建产物。
 * 支持：OpenAI 兼容格式（OpenAI / 硅基流动 / 自定义网关）+ Stability AI 专用格式。
 */

import type { ApiConfig } from '@/data/types'

export interface AiStyle {
  id: string
  name: string
  emoji: string
  prompt: string
}

export const AI_STYLES: AiStyle[] = [
  {
    id: 'ai-anime',
    name: '动漫风',
    emoji: '🎌',
    prompt:
      'Transform this photo into a vibrant Japanese anime style illustration: clean line art, cel shading, expressive eyes, Studio Ghibli inspired soft color palette. Keep the original composition and subject.'
  },
  {
    id: 'ai-oil-painting',
    name: '油画大师',
    emoji: '🖼️',
    prompt:
      'Recreate this photo as a classical oil painting with rich impasto brushstrokes, Rembrandt lighting, warm earthy palette and visible canvas texture, museum quality fine art.'
  },
  {
    id: 'ai-watercolor',
    name: '水彩手绘',
    emoji: '🖌️',
    prompt:
      'Transform this photo into a soft watercolor painting: flowing translucent washes, gentle color bleeding on textured paper, delicate ink outlines, airy and light artistic feel.'
  },
  {
    id: 'ai-cyberpunk',
    name: '赛博朋克',
    emoji: '🤖',
    prompt:
      'Reimagine this photo in cyberpunk style: neon purple and cyan lighting, futuristic city atmosphere, holographic details, cinematic night scene with dramatic glow.'
  },
  {
    id: 'ai-3d',
    name: '3D 卡通',
    emoji: '🧸',
    prompt:
      'Turn this photo into a cute 3D animated character render: Pixar style, soft studio lighting, smooth rounded shapes, expressive features, high quality octane render.'
  },
  {
    id: 'ai-pixel',
    name: '像素艺术',
    emoji: '👾',
    prompt:
      'Convert this photo into 16-bit pixel art style: crisp pixel grid, limited retro color palette, dithered shading, classic video game aesthetic.'
  }
]

async function readError(res: Response): Promise<string> {
  try {
    const text = await res.text()
    try {
      const json = JSON.parse(text)
      return json?.error?.message || json?.message || text.slice(0, 300)
    } catch {
      return text.slice(0, 300)
    }
  } catch {
    return `HTTP ${res.status}`
  }
}

function trimBase(url: string): string {
  return (url || '').trim().replace(/\/+$/, '')
}

/** OpenAI 兼容 /images/edits（图生图） */
async function openAiEdit(imageBlob: Blob, prompt: string, cfg: ApiConfig): Promise<Blob> {
  const base = trimBase(cfg.base_url) || 'https://api.openai.com/v1'
  const model = cfg.model || 'gpt-image-1'
  const form = new FormData()
  form.append('model', model)
  form.append('image', imageBlob, 'image.png')
  form.append('prompt', prompt)
  form.append('n', '1')
  // gpt-image-1 仅支持 1024/1536/1536x1024/auto；dall-e-2 支持 256-1024
  form.append('size', model.startsWith('dall-e') ? '1024x1024' : '1024x1024')
  const res = await fetch(`${base}/images/edits`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${cfg.api_key}` },
    body: form
  })
  if (!res.ok) throw new Error(await readError(res))
  const data = await res.json()
  const item = data?.data?.[0]
  if (item?.b64_json) {
    const arr = atob(item.b64_json)
    const u8 = new Uint8Array(arr.length)
    for (let i = 0; i < arr.length; i++) u8[i] = arr.charCodeAt(i)
    return new Blob([u8], { type: 'image/png' })
  }
  if (item?.url) {
    const imgRes = await fetch(item.url)
    if (!imgRes.ok) throw new Error('下载生成图片失败')
    return imgRes.blob()
  }
  throw new Error('API 响应中没有图片数据')
}

/** Stability AI 风格迁移专用端点 */
async function stabilityStyleTransfer(imageBlob: Blob, prompt: string, cfg: ApiConfig): Promise<Blob> {
  const base = trimBase(cfg.base_url) || 'https://api.stability.ai'
  const form = new FormData()
  form.append('image', imageBlob, 'image.png')
  form.append('prompt', prompt)
  const res = await fetch(`${base}/v2beta/stable-image/control/style-transfer`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${cfg.api_key}`,
      Accept: 'image/*'
    },
    body: form
  })
  if (!res.ok) throw new Error(await readError(res))
  return res.blob()
}

export async function generateAiImage(imageBlob: Blob, prompt: string, cfg: ApiConfig): Promise<Blob> {
  if (!cfg.api_key) throw new Error('未配置 API 密钥，请先到「设置」中添加')
  if (cfg.provider === 'stability') {
    return stabilityStyleTransfer(imageBlob, prompt, cfg)
  }
  return openAiEdit(imageBlob, prompt, cfg)
}

/** 连通性测试：用最小请求验证密钥可用（不消耗图片生成额度） */
export async function testApiConfig(cfg: ApiConfig): Promise<string> {
  if (!cfg.api_key) throw new Error('请先填写 API 密钥')
  if (cfg.provider === 'stability') {
    const base = trimBase(cfg.base_url) || 'https://api.stability.ai'
    const res = await fetch(`${base}/v1beta/account/user/balance`, {
      headers: { Authorization: `Bearer ${cfg.api_key}` }
    })
    if (!res.ok) throw new Error(await readError(res))
    const data = await res.json()
    return `连接成功，剩余额度：${data?.credits ?? '未知'}`
  }
  // OpenAI 兼容：请求 /models（硅基流动、OpenAI、多数网关均支持）
  const base = trimBase(cfg.base_url) || 'https://api.openai.com/v1'
  const res = await fetch(`${base}/models`, {
    headers: { Authorization: `Bearer ${cfg.api_key}` }
  })
  if (!res.ok) {
    // 某些网关不支持 /models，退而求其次用 /images/edits 的鉴权错误区分
    if (res.status === 401 || res.status === 403) throw new Error(await readError(res))
    return `网络可达（HTTP ${res.status}），密钥格式可能正确，建议实际生成一次验证`
  }
  const data = await res.json()
  const count = Array.isArray(data?.data) ? data.data.length : 0
  return `连接成功，可用模型 ${count} 个`
}
