/**
 * 本地特效引擎：纯前端 Canvas 像素处理，无需任何 API 密钥。
 * 每种风格是一个对 ImageData 的变换函数。
 */

export interface LocalStyle {
  id: string
  name: string
  emoji: string
  desc: string
  apply(data: Uint8ClampedArray, w: number, h: number): void
}

const clamp255 = (v: number): number => (v < 0 ? 0 : v > 255 ? 255 : v)

/** 可分离盒模糊，多 pass 近似高斯（原地修改） */
function boxBlur(data: Uint8ClampedArray, w: number, h: number, radius: number, passes = 2): void {
  const tmp = new Uint8ClampedArray(data.length)
  for (let p = 0; p < passes; p++) {
    // 水平
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let r = 0, g = 0, b = 0, n = 0
        for (let dx = -radius; dx <= radius; dx++) {
          const nx = x + dx
          if (nx < 0 || nx >= w) continue
          const i = (y * w + nx) * 4
          r += data[i]; g += data[i + 1]; b += data[i + 2]; n++
        }
        const o = (y * w + x) * 4
        tmp[o] = r / n; tmp[o + 1] = g / n; tmp[o + 2] = b / n; tmp[o + 3] = data[o + 3]
      }
    }
    // 垂直
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let r = 0, g = 0, b = 0, n = 0
        for (let dy = -radius; dy <= radius; dy++) {
          const ny = y + dy
          if (ny < 0 || ny >= h) continue
          const i = (ny * w + x) * 4
          r += tmp[i]; g += tmp[i + 1]; b += tmp[i + 2]; n++
        }
        const o = (y * w + x) * 4
        data[o] = r / n; data[o + 1] = g / n; data[o + 2] = b / n; data[o + 3] = tmp[o + 3]
      }
    }
  }
}

/** 灰度化（原地） */
function toGray(data: Uint8ClampedArray): Float32Array {
  const gray = new Float32Array(data.length / 4)
  for (let i = 0, p = 0; i < data.length; i += 4, p++) {
    gray[p] = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]
  }
  return gray
}

/** 暗角（按距中心距离压暗） */
function vignette(data: Uint8ClampedArray, w: number, h: number, strength: number): void {
  const cx = w / 2, cy = h / 2
  const maxD = Math.sqrt(cx * cx + cy * cy)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const d = Math.sqrt((x - cx) ** 2 + (y - cy) ** 2) / maxD
      const f = 1 - strength * d * d
      const i = (y * w + x) * 4
      data[i] *= f; data[i + 1] *= f; data[i + 2] *= f
    }
  }
}

export const LOCAL_STYLES: LocalStyle[] = [
  {
    id: 'bw-film',
    name: '黑白胶片',
    emoji: '🎞️',
    desc: '经典银盐质感，浓郁对比',
    apply(data, w, h) {
      for (let i = 0; i < data.length; i += 4) {
        const g = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]
        // S 曲线增强对比
        const t = g / 255
        const s = t * t * (3 - 2 * t) // smoothstep
        const v = clamp255(((s * 0.75 + t * 0.25) * 1.08 - 0.04) * 255)
        data[i] = v; data[i + 1] = v; data[i + 2] = v
      }
      vignette(data, w, h, 0.32)
    }
  },
  {
    id: 'vintage',
    name: '复古暖调',
    emoji: '📻',
    desc: '泛黄老照片，温暖怀旧',
    apply(data, w, h) {
      for (let i = 0; i < data.length; i += 4) {
        const r = data[i], g = data[i + 1], b = data[i + 2]
        let nr = 0.393 * r + 0.769 * g + 0.189 * b
        let ng = 0.349 * r + 0.686 * g + 0.168 * b
        let nb = 0.272 * r + 0.534 * g + 0.131 * b
        // 轻微暗角
        nr = clamp255(nr * 1.02); ng = clamp255(ng); nb = clamp255(nb * 0.96)
        // 颗粒
        const grain = (Math.random() - 0.5) * 14
        data[i] = clamp255(nr + grain)
        data[i + 1] = clamp255(ng + grain * 0.8)
        data[i + 2] = clamp255(nb + grain * 0.6)
      }
      vignette(data, w, h, 0.22)
    }
  },
  {
    id: 'cyberpunk',
    name: '赛博霓虹',
    emoji: '🌃',
    desc: '紫青撞色，霓虹夜城',
    apply(data, w, h) {
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const i = (y * w + x) * 4
          const r = data[i], g = data[i + 1], b = data[i + 2]
          // 增强基础对比
          const contrast = 1.25
          const rr = clamp255((r - 128) * contrast + 128)
          const gg = clamp255((g - 128) * contrast + 128)
          const bb = clamp255((b - 128) * contrast + 128)
          // 横向紫→青渐变叠加
          const t = x / w
          data[i] = clamp255(rr * 1.1 + t * 46)
          data[i + 1] = clamp255(gg * 0.92)
          data[i + 2] = clamp255(bb * 1.18 + (1 - t) * 42)
          // 扫描线
          if (y % 3 === 0) {
            data[i] *= 0.86; data[i + 1] *= 0.86; data[i + 2] *= 0.9
          }
        }
      }
      vignette(data, w, h, 0.42)
    }
  },
  {
    id: 'oil',
    name: '油画质感',
    emoji: '🎨',
    desc: '笔触肌理，艺术绘画感',
    apply(data, w, h) {
      // 1) 颜色量化（32 级/通道）制造色块
      for (let i = 0; i < data.length; i += 4) {
        data[i] = Math.round(data[i] / 32) * 32
        data[i + 1] = Math.round(data[i + 1] / 32) * 32
        data[i + 2] = Math.round(data[i + 2] / 32) * 32
      }
      // 2) 模糊融合色块
      boxBlur(data, w, h, 2, 2)
      // 3) Sobel 边缘描线增强笔触
      const gray = toGray(data)
      const edges = new Float32Array(gray.length)
      for (let y = 1; y < h - 1; y++) {
        for (let x = 1; x < w - 1; x++) {
          const p = y * w + x
          const gx =
            -gray[p - w - 1] - 2 * gray[p - 1] - gray[p + w - 1] +
            gray[p - w + 1] + 2 * gray[p + 1] + gray[p + w + 1]
          const gy =
            -gray[p - w - 1] - 2 * gray[p - w] - gray[p - w + 1] +
            gray[p + w - 1] + 2 * gray[p + w] + gray[p + w + 1]
          edges[p] = Math.sqrt(gx * gx + gy * gy)
        }
      }
      for (let p = 0, i = 0; p < gray.length; p++, i += 4) {
        const e = Math.min(1, edges[p] / 160)
        const f = 1 - e * 0.75
        data[i] *= f; data[i + 1] *= f; data[i + 2] *= f
      }
    }
  },
  {
    id: 'sketch',
    name: '素描线稿',
    emoji: '✏️',
    desc: '铅笔速写，线条干净',
    apply(data, w, h) {
      const gray = toGray(data)
      // 反色
      const inv = new Float32Array(gray.length)
      for (let p = 0; p < gray.length; p++) inv[p] = 255 - gray[p]
      // 模糊反色图（拷贝到 data 通道借用 boxBlur）
      const blurArr = new Uint8ClampedArray(gray.length * 4)
      for (let p = 0; p < gray.length; p++) {
        blurArr[p * 4] = inv[p]; blurArr[p * 4 + 1] = inv[p]; blurArr[p * 4 + 2] = inv[p]; blurArr[p * 4 + 3] = 255
      }
      const radius = Math.max(2, Math.round(Math.min(w, h) / 180))
      boxBlur(blurArr, w, h, radius, 2)
      // 颜色减淡：result = gray * 256 / (256 - blurred)
      for (let p = 0, i = 0; p < gray.length; p++, i += 4) {
        const bottom = blurArr[i] as number
        let v: number
        if (bottom >= 255) v = 255
        else v = Math.min(255, (gray[p] * 256) / (256 - bottom))
        v = clamp255(v * 1.05)
        data[i] = v; data[i + 1] = v; data[i + 2] = v
      }
    }
  },
  {
    id: 'cinema',
    name: '冷色电影',
    emoji: '🎬',
    desc: '青橙大片调，电影感',
    apply(data, w, h) {
      for (let i = 0; i < data.length; i += 4) {
        let r = data[i], g = data[i + 1], b = data[i + 2]
        const lum = 0.299 * r + 0.587 * g + 0.114 * b
        const shadowW = Math.max(0, 1 - lum / 128)      // 阴影权重
        const highW = Math.min(1, Math.max(0, (lum - 128) / 127)) // 高光权重
        // 阴影加青
        r -= shadowW * 22; g += shadowW * 4; b += shadowW * 26
        // 高光加暖橙
        r += highW * 26; g += highW * 8; b -= highW * 10
        // 整体对比
        r = (r - 128) * 1.12 + 128
        g = (g - 128) * 1.12 + 128
        b = (b - 128) * 1.12 + 128
        data[i] = clamp255(r); data[i + 1] = clamp255(g); data[i + 2] = clamp255(b)
      }
      vignette(data, w, h, 0.35)
    }
  },
  {
    id: 'fresh',
    name: '日系清新',
    emoji: '🌸',
    desc: '明亮通透，淡雅柔光',
    apply(data) {
      for (let i = 0; i < data.length; i += 4) {
        let r = data[i], g = data[i + 1], b = data[i + 2]
        // 提亮
        r = r * 1.06 + 10; g = g * 1.06 + 12; b = b * 1.06 + 14
        // 降饱和 15%
        const lum = 0.299 * r + 0.587 * g + 0.114 * b
        r = lum + (r - lum) * 0.85
        g = lum + (g - lum) * 0.85
        b = lum + (b - lum) * 0.85
        // 高光偏粉
        const highW = Math.min(1, Math.max(0, (lum - 150) / 105))
        r += highW * 14; b += highW * 10
        data[i] = clamp255(r); data[i + 1] = clamp255(g); data[i + 2] = clamp255(b)
      }
    }
  }
]

/** 应用本地特效：返回 PNG dataURL（最长边限制 1280，控制处理耗时） */
export async function applyLocalStyle(srcDataUrl: string, styleId: string): Promise<string> {
  const style = LOCAL_STYLES.find((s) => s.id === styleId)
  if (!style) throw new Error('未找到该风格')
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image()
    el.onload = () => resolve(el)
    el.onerror = () => reject(new Error('图片加载失败'))
    el.src = srcDataUrl
  })
  const MAX = 1280
  const scale = Math.min(1, MAX / Math.max(img.width, img.height))
  const w = Math.max(1, Math.round(img.width * scale))
  const h = Math.max(1, Math.round(img.height * scale))
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')!
  ctx.drawImage(img, 0, 0, w, h)
  const imageData = ctx.getImageData(0, 0, w, h)
  style.apply(imageData.data, w, h)
  ctx.putImageData(imageData, 0, 0)
  return canvas.toDataURL('image/png')
}
