<script setup lang="ts">
/**
 * Word (.docx) 预览：用 docx-preview 在浏览器内解析并渲染成 HTML
 * 解析库按需懒加载，只有真正打开 .docx 时才下载。
 * 说明：.doc（97-2003 老格式）是二进制格式，浏览器端无可靠解析方案，走下载路径。
 */
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'

const props = defineProps<{ blob: Blob }>()

const containerRef = ref<HTMLDivElement | null>(null)
const loading = ref(true)
const error = ref('')

async function loadDocx(): Promise<void> {
  loading.value = true
  error.value = ''
  const el = containerRef.value
  if (!el) return
  el.innerHTML = ''
  try {
    const { renderAsync } = await import('docx-preview')
    await renderAsync(props.blob, el, undefined, {
      className: 'docx',
      inWrapper: true,
      hideWrapperOnPrint: false,
      breakPages: true,
      ignoreWidth: false,
      ignoreHeight: true, // 高度自适应，避免长文档被裁
      ignoreFonts: false,
      renderHeaders: true,
      renderFooters: true,
      renderFootnotes: true,
      useBase64URL: true // 内嵌图片不依赖外部 URL，避免沙箱环境取图失败
    })
  } catch (e) {
    error.value = e instanceof Error ? e.message : 'Word 文档解析失败'
  } finally {
    loading.value = false
  }
}

watch(() => props.blob, () => void loadDocx())
onMounted(() => void loadDocx())
onBeforeUnmount(() => {
  if (containerRef.value) containerRef.value.innerHTML = ''
})
</script>

<template>
  <div class="docx-scroll" v-loading="loading">
    <div ref="containerRef" class="docx-host" />
    <div v-if="error" class="docx-error">
      <p>Word 文档渲染失败：{{ error }}</p>
      <p class="docx-error-sub">可以改用「下载」后在本地 Word / WPS 中打开</p>
    </div>
  </div>
</template>

<style scoped>
.docx-scroll {
  flex: 1;
  min-height: 0;
  overflow: auto;
  background: #6b7280;
  padding: var(--tb-space-4);
}

.docx-host {
  display: flex;
  flex-direction: column;
  align-items: center;
}

/* docx-preview 生成的容器（穿透 scoped 样式） */
.docx-host :deep(.docx-wrapper) {
  background: transparent;
  padding: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--tb-space-4);
}

.docx-host :deep(.docx-wrapper > section.docx) {
  background: #fff;
  box-shadow: 0 2px 12px rgba(0, 0, 0, 0.25);
  margin: 0;
  max-width: 100%;
  overflow-x: auto;
}

.docx-error {
  margin: var(--tb-space-6) auto;
  background: var(--tb-bg-1);
  border-radius: var(--tb-radius-md);
  padding: var(--tb-space-4) var(--tb-space-5);
  text-align: center;
  color: var(--tb-text-1);
  font-size: var(--tb-font-sm);
  max-width: 420px;
}

.docx-error-sub {
  margin-top: var(--tb-space-2);
  color: var(--tb-text-3);
  font-size: var(--tb-font-xs);
}
</style>
