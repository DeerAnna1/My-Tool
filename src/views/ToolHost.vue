<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import { useToolsStore } from '@/stores/tools'
import KnowledgeBaseTool from '@/components/KnowledgeBaseTool.vue'
import NoteTool from '@/components/NoteTool.vue'
import VaultTool from '@/components/VaultTool.vue'
import ImageMakerTool from '@/components/ImageMakerTool.vue'

const route = useRoute()
const tools = useToolsStore()

const tool = computed(() => tools.tools.find((t) => t.id === route.params.toolId))
</script>

<template>
  <KnowledgeBaseTool v-if="tool?.type === 'knowledge_base'" :tool="tool" />
  <NoteTool v-else-if="tool?.type === 'note'" :tool="tool" />
  <VaultTool v-else-if="tool?.type === 'vault'" :tool="tool" />
  <ImageMakerTool v-else-if="tool?.type === 'image_maker'" :tool="tool" />
  <div v-else class="tool-empty">
    <el-empty description="请从左侧选择一个工具" />
  </div>
</template>

<style scoped>
.tool-empty {
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--tb-bg-1);
  border-radius: var(--tb-radius-lg);
}
</style>
