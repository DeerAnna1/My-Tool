<script setup lang="ts">
import { onMounted } from 'vue'
import { useAuthStore } from '@/stores/auth'
import { useToolsStore } from '@/stores/tools'

const auth = useAuthStore()
const tools = useToolsStore()

onMounted(async () => {
  await auth.init()
  if (auth.isLoggedIn) {
    await tools.load()
  }
})
</script>

<template>
  <router-view />
</template>

<style>
/* App 根组件无额外样式，全部走 token */
</style>
