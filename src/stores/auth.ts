import { defineStore } from 'pinia'
import { getRepository } from '@/data/repository'
import type { AuthUser } from '@/data/types'

export const useAuthStore = defineStore('auth', {
  state: () => ({
    user: null as AuthUser | null,
    ready: false,
    initError: '' as string
  }),
  getters: {
    isLoggedIn: (s): boolean => !!s.user
  },
  actions: {
    async init(): Promise<void> {
      try {
        const repo = await getRepository()
        this.user = await repo.init()
      } catch (e) {
        this.initError = e instanceof Error ? e.message : String(e)
      } finally {
        this.ready = true
      }
    },
    async signUp(email: string, password: string): Promise<void> {
      const repo = await getRepository()
      this.user = await repo.signUp(email, password)
    },
    async signIn(email: string, password: string): Promise<void> {
      const repo = await getRepository()
      this.user = await repo.signIn(email, password)
    },
    async signOut(): Promise<void> {
      const repo = await getRepository()
      await repo.signOut()
      this.user = null
    }
  }
})
