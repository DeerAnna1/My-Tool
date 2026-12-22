<script setup lang="ts">
import { useAuthStore } from '@/stores/auth'
const auth = useAuthStore()
</script>
<template>
  <div v-if="!auth.ready" class="opening" role="status">
    <img alt="" src="/mark.svg" width="48" height="48" />正在打开工具箱…
  </div>
  <router-view v-else />
</template>
<style scoped>
.opening { height:100%; display:grid; place-content:center; justify-items:center; gap:12px;
  background:#fffefa; color:var(--tb-text-2); font-size:var(--tb-font-md); }
</style>
