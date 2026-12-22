<script setup lang="ts">
import { Minus, Plus } from '@element-plus/icons-vue'

const zoom = defineModel<number>({ required: true })
defineProps<{ label: string }>()
</script>

<template>
  <div class="zoom" role="group" aria-label="调整预览大小">
    <button type="button" class="adjust" :disabled="zoom <= 0.5" aria-label="缩小" title="缩小" @click="zoom -= 0.25"><el-icon><Minus /></el-icon></button>
    <output>{{ Math.round(zoom * 100) }}%</output>
    <button type="button" class="adjust" :disabled="zoom >= 4" aria-label="放大" title="放大" @click="zoom += 0.25"><el-icon><Plus /></el-icon></button>
    <button type="button" class="reset" :title="label" @click="zoom = 1">{{ label }}</button>
  </div>
</template>

<style scoped>
.zoom { display:flex; align-items:center; gap:2px; font-size:14px; white-space:nowrap; }
button { display:inline-grid; place-items:center; border:none; font:inherit; background:none; cursor:pointer;
  border-radius:8px; padding:0 6px; min-height:34px; min-width:32px; color:var(--tb-text-1); }
button:not(:disabled):hover { background:var(--tb-bg-2); }
button:disabled { opacity:.35; cursor:default; }
.adjust { font-size:16px; }
output { text-align:center; min-width:4ch; font-variant-numeric:tabular-nums; }
.reset { font-weight:550; color:#704c0d; background:var(--tb-paper); }
@media (pointer:coarse) {
  button { min-height:38px; min-width:36px; }
}
</style>
