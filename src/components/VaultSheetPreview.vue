<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, ref } from 'vue'
import { SHEET_MAX_ROWS, SHEET_MAX_COLS, type SheetPreview } from '@/utils/preview'

const props = defineProps<{ sheet: SheetPreview; name: string }>()
const viewport = ref<HTMLDivElement>()
const detail = ref('')
const top = ref(0)
const height = ref(800)
const rowHeight = 40
const columns = computed(() => props.sheet.rows.reduce((max, row) => Math.max(max, row.length), 1))
const large = computed(() => props.sheet.rows.length > 120)
const start = computed(() => large.value ? Math.max(1, Math.floor(top.value / rowHeight) - 8) : 1)
const end = computed(() => large.value
  ? Math.min(props.sheet.rows.length, Math.ceil((top.value + height.value) / rowHeight) + 8)
  : props.sheet.rows.length)
const visible = computed(() => props.sheet.rows.slice(start.value, end.value))
let observer: ResizeObserver | undefined
onMounted(() => {
  observer = new ResizeObserver(() => { height.value = viewport.value?.clientHeight ?? 800 })
  if (viewport.value) observer.observe(viewport.value)
})
onBeforeUnmount(() => observer?.disconnect())
</script>

<template>
  <div v-if="detail" class="detail">
    <p>{{ detail }}</p>
    <button type="button" @click="detail = ''">收起</button>
  </div>
  <div ref="viewport" class="preview-scroll" role="region" :aria-label="name || '表格阅读'" tabindex="0"
    @scroll.passive="top = ($event.currentTarget as HTMLElement).scrollTop">
    <table v-if="sheet.rows.length" class="sheet-table" :class="{ large }" :aria-rowcount="sheet.rows.length"
      :style="{ '--row': rowHeight + 'px', '--width': columns * 145 + 'px' }">
      <thead>
        <tr aria-rowindex="1">
          <th v-for="i in columns" :key="i" scope="col" :title="sheet.rows[0][i - 1]">
            {{ sheet.rows[0][i - 1] }}
          </th>
        </tr>
      </thead>
      <tbody>
        <tr v-if="start > 1" aria-hidden="true">
          <td class="spacer" :colspan="columns" :style="{height:(start - 1) * rowHeight + 'px'}" />
        </tr>
        <tr v-for="(row, i) in visible" :key="start + i" :aria-rowindex="start + i + 1">
          <td v-for="(cell, ci) in row" :key="ci" :title="cell">
            <button type="button" v-if="large && cell" @click="detail = cell">{{ cell }}</button>
            <template v-else>{{ cell }}</template>
          </td>
        </tr>
        <tr v-if="end < sheet.rows.length" aria-hidden="true">
          <td class="spacer" :colspan="columns" :style="{height:(sheet.rows.length - end) * rowHeight + 'px'}" />
        </tr>
      </tbody>
    </table>
    <el-empty v-else description="表格内容为空" :image-size="72" />
  </div>
  <div v-if="sheet.truncated" class="tip">仅预览前 {{ SHEET_MAX_ROWS }} 行、{{ SHEET_MAX_COLS }} 列，下载可查看完整内容。</div>
</template>

<style scoped>
.preview-scroll { flex:1; min-height:0; min-width:0; overflow:auto; overflow-anchor:none;
  overscroll-behavior:contain; -webkit-overflow-scrolling:touch; background:#fff; }
.preview-scroll:focus-visible { outline:2px solid #aa670c; outline-offset:-2px; }
.sheet-table { border-collapse:separate; border-spacing:0; font-size:14px; width:max-content; min-width:100%; }
td, th { border-right:1px solid var(--tb-border-light); border-bottom:1px solid var(--tb-border-light);
  padding:7px 10px; white-space:pre-wrap; overflow-wrap:anywhere; max-width:min(380px,72vw); line-height:1.55; text-align:left; }
th { background:var(--tb-bg-2); font-weight:600; position:sticky; top:0; z-index:1; }
.large { table-layout:fixed; width:var(--width); }
.large td, .large th { height:var(--row); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.large td { padding:0; }
.large .spacer { border:none; }
button { border:0; cursor:pointer; padding:0 10px; background:none; color:inherit; font:inherit; }
td button { display:block; width:100%; text-align:left; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; height:calc(var(--row) - 1px); }
td button:hover, td button:focus-visible { background:var(--tb-primary-bg); outline-offset:-2px; }
.detail, .tip { padding:8px 12px; font-size:14px; line-height:1.55; color:var(--tb-text-2); background:var(--tb-paper); }
.detail { display:flex; align-items:flex-start; justify-content:space-between; }
.detail p { max-height:15vh; overflow:auto; overscroll-behavior:contain; white-space:pre-wrap; overflow-wrap:anywhere; }
.detail button { flex:none; font-weight:600; }
</style>
