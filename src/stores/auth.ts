import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import { getRepository } from '@/data/repository'
import type { AuthUser } from '@/data/types'

export const useAuthStore = defineStore('auth', () => {
  const user = ref<AuthUser | null>(null)
  const ready = ref(false)
  const initError = ref('')
  const isLoggedIn = computed(() => user.value !== null)
  let pending: Promise<void> | null = null

  // 首次导航只读取一次本站会话。重试时保留登录页，避免反复跳转。
  function init(retry = false): Promise<void> {
    if (pending) return pending
    if (ready.value && !retry) return Promise.resolve()
    initError.value = ''
    pending = getRepository()
      .then((repo) => repo.init())
      .then((account) => { user.value = account })
      .catch((e) => {
        user.value = null
        initError.value = e instanceof Error ? e.message : '暂时无法读取账号，请重试。'
      })
      .finally(() => {
        ready.value = true
        pending = null
      })
    return pending
  }

  return { user, ready, initError, isLoggedIn, init }
})
