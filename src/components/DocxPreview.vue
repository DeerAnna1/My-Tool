<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { readerHead } from '@/utils/vaultReader'
import VaultZoom from './VaultZoom.vue'

const props = defineProps<{ blob: Blob; name?: string }>()
const source = ref('')
const error = ref('')
const zoom = ref(1)
let revision = 0

// 将生成的样式、表格和分页限制在文档自己的沙箱中，整篇文档共用一个滚动区域。
const layout = `<style>
  body { margin: 0; background: #ecece7; }
  body .docx-wrapper { background: transparent; padding: 12px; gap: 12px; }
  body .docx-wrapper > section.docx {
    margin: 0; box-shadow: 0 2px 6px #372d181a; max-width: 100%; overflow: visible;
  }
  .docx article { min-width: 0; }
  .docx p, .docx span { overflow-wrap: anywhere; }
  .docx img { max-width: 100%; object-fit: contain; }
  @media (max-width: 840px) {
    body .docx-wrapper { padding: 6px; gap: 8px; }
    body .docx-wrapper > section.docx { padding-inline: clamp(14px, 5vw, 48px) !important; }
    .docx table { max-width: 100%; }
  }
</style></body></html>`

async function loadDocx() {
  const id = ++revision
  source.value = ''
  error.value = ''
  zoom.value = 1
  try {
    const { renderAsync } = await import('docx-preview')
    if (revision !== id) return
    const host = document.createElement('div')
    await renderAsync(props.blob, host, undefined, {
      inWrapper: true, breakPages: true, ignoreHeight: true, useBase64URL: true,
      renderHeaders: true, renderFooters: true, renderFootnotes: true, renderAltChunks: false
    })
    if (revision === id) source.value = readerHead + '</head><body>' + host.innerHTML + layout
  } catch (e) {
    if (revision === id) error.value = e instanceof Error ? e.message : 'Word 文档解析失败'
  }
}

watch(() => props.blob, loadDocx)
onMounted(loadDocx)
onBeforeUnmount(() => { revision++ })
</script>

<template>
  <div v-if="source" class="docx-wrap">
    <div class="docx-bar"><VaultZoom v-model="zoom" label="重置" /></div>
    <iframe class="docx-frame" sandbox="" :title="name || 'Word 文档'" :srcdoc="source" :style="{ zoom }" />
  </div>
  <div v-else-if="error" class="docx-status" role="alert">
    <p>Word 文档加载失败，{{ error }}</p>
    <el-button @click="loadDocx">重新解析</el-button>
  </div>
  <div v-else class="docx-status" role="status">正在解析 Word 文档…</div>
</template>

<style scoped>
.docx-wrap { flex:1; min-height:0; display:flex; flex-direction:column; }
.docx-bar { padding:4px 10px; background:white; display:flex; justify-content:flex-end; border-bottom:1px solid var(--tb-border-light); }
.docx-frame { flex:1; min-height:0; width:100%; border:none; display:block; }
.docx-status { padding:18px; margin:auto; overflow:auto; overflow-wrap:anywhere; text-align:center; }
.docx-status p { margin-bottom:12px; }
</style>
