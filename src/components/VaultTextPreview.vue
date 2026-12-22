<script setup lang="ts">
import { onMounted, ref, shallowRef } from 'vue'
import { textChunk } from '@/utils/vaultReader'
import VaultZoom from './VaultZoom.vue'

const props = defineProps<{ text: string; code: boolean }>()
const zoom = ref(1)
const wrap = ref(true)
const chunks = shallowRef<string[][]>([])
const offset = ref(0)
const region = ref<HTMLDivElement>()

function more() {
  const chunk = textChunk(props.text, offset.value)
  if (chunk.lines.length) chunks.value = [...chunks.value, chunk.lines]
  offset.value = chunk.offset
}
function onScroll() {
  const el = region.value
  if (el && offset.value < props.text.length && el.scrollTop + 2 * el.clientHeight > el.scrollHeight) more()
}
onMounted(more)
</script>

<template>
  <div class="text-tools">
    <button class="wrap-toggle" type="button" :aria-pressed="wrap" @click="wrap = !wrap">自动换行</button>
    <VaultZoom v-model="zoom" label="重置" />
  </div>
  <div ref="region" class="text-reader" :class="{wrap, code}" :style="{fontSize:zoom + 'rem'}"
    tabindex="0" role="region" aria-label="文本阅读" @scroll.passive="onScroll">
    <div v-for="(chunk, i) in chunks" :key="i" class="block">
      <div v-for="(line, j) in chunk" :key="j" class="row">
        <span>{{ line }}</span>
      </div>
    </div>
    <el-button v-if="offset < text.length" @click="more">继续加载</el-button>
    <el-empty v-if="!text" description="文件内容为空" :image-size="72" />
  </div>
</template>

<style scoped>
.text-tools { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:6px;
  padding:4px 10px; background:white; border-bottom:1px solid var(--tb-border-light); }
.wrap-toggle { border:0; padding:7px 10px; font-size:14px; cursor:pointer; color:var(--tb-text-2);
  background:var(--tb-bg-2); border-radius:8px; }
.wrap-toggle[aria-pressed="true"] { background:var(--tb-primary-bg); color:#704c0d; }
.text-reader { flex:1; min-height:0; overflow:auto; overscroll-behavior:contain; background:white;
  padding:15px 16px 40px; line-height:1.75; counter-reset:line; -webkit-overflow-scrolling:touch; }
.text-reader:focus-visible { outline:2px solid #aa670c; outline-offset:-2px; }
.code { font-family:'SF Mono', Menlo, Consolas, monospace; }
.row { display:flex; white-space:pre; tab-size:4; min-height:1.75em; counter-increment:line; }
.row::before { content:counter(line); min-width:3ch; text-align:right; padding-right:1em; flex:none;
  color:var(--tb-text-3); font:normal .8em/2.1875 'SF Mono',Menlo,Consolas,monospace; user-select:none; }
.wrap .row span { min-width:0; overflow-wrap:anywhere; white-space:pre-wrap; }
.text-reader:not(.wrap) .block { width:max-content; }
</style>
