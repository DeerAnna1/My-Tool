import { defineStore } from 'pinia'
import { getRepository } from '@/data/repository'
import type { Tool } from '@/data/types'

export const useToolsStore = defineStore('tools', {
  state: () => ({
    tools: [] as Tool[],
    loaded: false,
    saving: false
  }),
  getters: {
    firstToolId: (s): string => s.tools[0]?.id ?? ''
  },
  actions: {
    async load(): Promise<void> {
      const repo = await getRepository()
      this.tools = await repo.getTools()
      this.tools.sort((a, b) => a.sort_order - b.sort_order)
      this.loaded = true
    },
    /** 拖拽结束后持久化新顺序 */
    async persistOrder(newList: Tool[]): Promise<void> {
      this.tools = newList.map((t, i) => ({ ...t, sort_order: i }))
      const repo = await getRepository()
      this.saving = true
      try {
        await repo.saveTools(this.tools)
      } finally {
        this.saving = false
      }
    }
  }
})
