<script setup lang="ts">
import { ref } from 'vue'
import { Hide, Lock, View, Key } from '@element-plus/icons-vue'
defineOptions({ inheritAttrs: false })
defineProps<{ id: string; disabled?: boolean; recovery?: boolean }>()
const value = defineModel<string>({required:true})
const revealed = ref(false)
</script>
<template>
  <div class="password-field">
    <el-input v-bind="$attrs" :id="id" v-model="value" :type="revealed ? 'text' : 'password'"
      :prefix-icon="recovery ? Key : Lock" :disabled="disabled" required />
    <button type="button" class="reveal" :disabled="disabled" :aria-controls="id"
      :aria-label="(revealed ? '隐藏' : '显示') + (recovery ? '恢复码' : '密码')"
      @mousedown.prevent @click="revealed = !revealed">
      <el-icon :size="19"><Hide v-if="revealed" /><View v-else /></el-icon>
    </button>
  </div>
</template>
<style scoped>
.password-field { position: relative; }
.password-field :deep(.el-input__inner) { padding-right:40px; }
.reveal { position:absolute; inset:50% 5px auto auto; transform:translateY(-50%); display:grid; place-items:center;
  height:40px; width:40px; border:0; border-radius:9px; color:var(--tb-text-3); background:transparent; cursor:pointer; }
.reveal:hover { color:var(--tb-text-1); background:var(--tb-bg-2); }
</style>
