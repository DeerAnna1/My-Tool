<script setup lang="ts">
import { useAuthStore } from '@/stores/auth'

const auth = useAuthStore()
</script>

<template>
  <div v-if="!auth.ready" class="opening" role="status">正在打开工具箱…</div>
  <router-view v-else />
</template>

<style scoped>
.opening {
  height: 100%;
  display: grid;
  place-items: center;
  font-size: var(--tb-font-lg);
  color: var(--tb-text-2);
}
</style>
