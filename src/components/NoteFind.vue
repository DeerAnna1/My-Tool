<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { ArrowDown, ArrowUp, Close } from '@element-plus/icons-vue'
import { MAX_MATCHES, findMatches, replaceMatches } from '@/utils/noteEditor'
import type { EditResult } from '@/utils/markdownEdit'

const props = defineProps<{ text: string; selected: string; caret: number }>()
const emit = defineEmits<{
  close: []
  select: [start: number, end: number]
  replace: [edit: EditResult]
}>()
const query = ref(props.selected)
const replacement = ref('')
const input = ref<HTMLInputElement>()
const positions = computed(() => findMatches(props.text, query.value))
const count = computed(() => positions.value.length)
const tooMany = computed(() => count.value > MAX_MATCHES)
const index = ref(0)
const match = computed(() => positions.value[index.value] ?? 0)
const end = computed(() => match.value + query.value.length)
const context = computed(() => {
  const before = props.text.slice(Math.max(0, match.value - 16), match.value).split('\n')
  return [before[before.length - 1], props.text.slice(end.value, end.value + 16).split('\n')[0]]
})
watch(query, () => { index.value = 0 })
watch(count, n => { if (index.value >= n) index.value = 0 })

function focus() {
  input.value?.focus()
  input.value?.select()
}
onMounted(() => {
  index.value = Math.max(0, positions.value.findIndex(p => p >= props.caret))
  focus()
})

function jump(direction = 0) {
  if (!count.value || tooMany.value) return
  index.value = (index.value + direction + count.value) % count.value
  emit('select', match.value, end.value)
}
function keydown(event: KeyboardEvent) {
  if (event.isComposing || event.keyCode === 229) return
  if (event.key === 'Enter') {
    event.preventDefault()
    if (event.target === input.value) jump(event.shiftKey ? -1 : 0)
    else void replace(false)
  }
}
async function replace(all: boolean) {
  if (!count.value || tooMany.value || query.value === replacement.value) return
  const text = props.text
  if (all && count.value > 1) {
    try {
      await ElMessageBox.confirm('将替换正文中的 ' + count.value + ' 处匹配，替换后可以撤销。', '全部替换', {
        confirmButtonText: '全部替换', cancelButtonText: '取消'
      })
    } catch { return }
    if (text !== props.text) return
  }
  try {
    const edit = replaceMatches(text, all ? positions.value : [match.value], query.value, replacement.value)
    emit('replace', edit)
    await nextTick()
    index.value = all ? 0 : Math.max(0, positions.value.findIndex(p => p >= edit.end))
  } catch (e) {
    ElMessage.warning(e instanceof Error ? e.message : '替换失败')
  }
}
defineExpose({ focus, jump })
</script>

<template>
  <div class="find" role="search" aria-label="在备忘录正文中查找和替换" @keydown="keydown">
    <div class="find-row">
      <input ref="input" v-model="query" type="text" maxlength="512" placeholder="查找正文" aria-label="查找正文" />
      <span class="count" aria-live="polite">{{ tooMany ? '请缩小范围' : count ? (index + 1) + '/' + count : query ? '无结果' : '' }}</span>
      <button title="上一处" aria-label="上一处" :disabled="!count || tooMany" @click="jump(-1)"><el-icon><ArrowUp /></el-icon></button>
      <button title="下一处" aria-label="下一处" :disabled="!count || tooMany" @click="jump(1)"><el-icon><ArrowDown /></el-icon></button>
      <button title="关闭查找 (Esc)" aria-label="关闭查找" @click="emit('close')"><el-icon><Close /></el-icon></button>
    </div>
    <div class="find-row">
      <input v-model="replacement" type="text" maxlength="4096" placeholder="替换为（可留空）" aria-label="替换为" />
      <button :disabled="!count || tooMany || query === replacement" @click="replace(false)">替换</button>
      <button :disabled="!count || tooMany || query === replacement" @click="replace(true)">全部替换</button>
    </div>
    <button v-if="count && !tooMany" class="snippet" title="定位到当前匹配" @click="jump()">
      <span>{{ context[0] }}</span><mark>{{ query }}</mark><span>{{ context[1] }}</span>
    </button>
  </div>
</template>

<style scoped>
.find { padding:8px 12px; border-bottom:1px solid var(--tb-border-light); display:grid; gap:5px; background:#fffefa; }
.find-row { display:flex; align-items:center; gap:4px; min-width:0; }
input { font:inherit; font-size:16px; padding:6px 9px; flex:1; min-width:0; border-radius:8px; border:1px solid var(--tb-border); }
input:focus { outline:2px solid var(--tb-accent); outline-offset:-1px; }
button { border:0; border-radius:7px; color:var(--tb-text-1); background:none; cursor:pointer; padding:6px;
  min-height:34px; min-width:32px; display:inline-flex; align-items:center; justify-content:center; font-size:14px; }
button:hover:not(:disabled) { background:var(--tb-primary-bg); }
button:disabled { opacity:.4; cursor:default; }
.count { font-size:13px; font-variant-numeric:tabular-nums; color:var(--tb-text-2); }
.snippet { display:flex; white-space:pre; justify-content:center; min-width:0; min-height:24px; padding:0 6px; color:var(--tb-text-2); }
.snippet span,mark { overflow:hidden; min-width:0; text-overflow:ellipsis; }
.snippet span:first-child { text-align:right; }
mark { flex-shrink:0; max-width:60%; background:var(--tb-accent); }
@container (max-width: 430px) {
  .find { padding:6px; }
  .find-row { gap:1px; }
  .snippet span { max-width:30%; }
}
</style>
