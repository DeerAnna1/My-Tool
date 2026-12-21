<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { VueDraggable } from 'vue-draggable-plus'
import { ElMessage } from 'element-plus'
import { useAuthStore } from '@/stores/auth'
import { useToolsStore } from '@/stores/tools'
import { resolveIcon } from '@/utils/iconMap'
import { dragSortOptions, dragHaptic } from '@/utils/dragSort'
import type { Tool } from '@/data/types'

const route = useRoute()
const router = useRouter()
const auth = useAuthStore()
const tools = useToolsStore()

/* ---------- 折叠状态（持久化） ---------- */
const COLLAPSE_KEY = 'tb_sidebar_collapsed'
const collapsed = ref(localStorage.getItem(COLLAPSE_KEY) === '1')

function toggleCollapse(): void {
  collapsed.value = !collapsed.value
  localStorage.setItem(COLLAPSE_KEY, collapsed.value ? '1' : '0')
}

/** 拖拽直接操作 store 数组，结束后持久化 */
const dragList = computed({
  get: () => tools.tools,
  set: (v: Tool[]) => {
    tools.tools = v
  }
})

async function onDragEnd(): Promise<void> {
  try {
    await tools.persistOrder([...tools.tools])
    ElMessage.success('工具顺序已保存')
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : '保存顺序失败')
  }
}

async function logout(): Promise<void> {
  await auth.signOut()
  tools.$reset()
  ElMessage.success('已退出登录')
  router.push({ name: 'login' })
}

function goSettings(): void {
  router.push({ name: 'settings' })
}
</script>

<template>
  <aside class="sidebar" :class="{ collapsed }">
    <div class="sidebar-head" @click="router.push(`/tool/${tools.firstToolId}`)">
      <el-icon :size="22" color="#fff"><component :is="resolveIcon('Box')" /></el-icon>
      <span v-if="!collapsed" class="sidebar-title">我的工具箱</span>
    </div>

    <div v-if="!collapsed" class="sidebar-tools-label">
      <el-icon :size="12"><component :is="resolveIcon('Rank')" /></el-icon>
      <span>工具 · 长按拖动排序</span>
    </div>

    <VueDraggable
      v-model="dragList"
      class="sidebar-tools"
      v-bind="dragSortOptions"
      handle=".tool-item"
      @start="dragHaptic"
      @end="onDragEnd"
    >
      <div
        v-for="t in tools.tools"
        :key="t.id"
        class="tool-item"
        :class="{ active: route.params.toolId === t.id }"
        :title="collapsed ? t.name : undefined"
        @click="router.push(`/tool/${t.id}`)"
      >
        <el-icon :size="18"><component :is="resolveIcon(t.icon)" /></el-icon>
        <span v-if="!collapsed" class="tool-name">{{ t.name }}</span>
      </div>
    </VueDraggable>

    <div class="sidebar-foot">
      <div v-if="!collapsed" class="user-chip" :title="auth.user?.email">
        <el-icon :size="16"><component :is="resolveIcon('User')" /></el-icon>
        <span class="tb-ellipsis">{{ auth.user?.email || '未登录' }}</span>
      </div>
      <div v-if="!collapsed" class="foot-actions">
        <button class="foot-btn" @click="goSettings">
          <el-icon :size="16"><component :is="resolveIcon('Setting')" /></el-icon>
          <span>设置</span>
        </button>
        <button class="foot-btn" @click="logout">
          <el-icon :size="16"><component :is="resolveIcon('SwitchButton')" /></el-icon>
          <span>退出</span>
        </button>
      </div>
      <div v-else class="foot-actions foot-actions-col">
        <button class="foot-btn" :title="'设置'" @click="goSettings">
          <el-icon :size="16"><component :is="resolveIcon('Setting')" /></el-icon>
        </button>
        <button class="foot-btn" :title="'退出登录'" @click="logout">
          <el-icon :size="16"><component :is="resolveIcon('SwitchButton')" /></el-icon>
        </button>
      </div>
      <button class="collapse-btn" :title="collapsed ? '展开侧边栏' : '收起侧边栏'" @click="toggleCollapse">
        <el-icon :size="16"><component :is="resolveIcon(collapsed ? 'Expand' : 'Fold')" /></el-icon>
        <span v-if="!collapsed">收起</span>
      </button>
    </div>
  </aside>
</template>

<style scoped>
.sidebar {
  width: var(--tb-sidebar-w);
  background: var(--tb-bg-sidebar);
  display: flex;
  flex-direction: column;
  color: #d3dae4;
  flex-shrink: 0;
}

.sidebar-head {
  display: flex;
  align-items: center;
  gap: var(--tb-space-2);
  padding: var(--tb-space-4);
  cursor: pointer;
  color: #fff;
}

.sidebar-title {
  font-size: var(--tb-font-lg);
  font-weight: 600;
  letter-spacing: 1px;
}

.sidebar-tools-label {
  display: flex;
  align-items: center;
  gap: var(--tb-space-1);
  padding: 0 var(--tb-space-4) var(--tb-space-2);
  font-size: var(--tb-font-xs);
  color: var(--tb-text-3);
  opacity: 0.75;
}

.sidebar-tools {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: var(--tb-space-1);
  padding: 0 var(--tb-space-2);
  overflow-y: auto;
}

.tool-item {
  display: flex;
  align-items: center;
  gap: var(--tb-space-2);
  padding: var(--tb-space-3);
  border-radius: var(--tb-radius-md);
  cursor: pointer;
  transition: background 0.18s;
  user-select: none;
  -webkit-user-drag: none;
  touch-action: pan-y;
}

.tool-item:hover {
  background: var(--tb-bg-sidebar-hover);
}

.tool-item.active {
  background: var(--tb-bg-sidebar-active);
  color: #fff;
  position: relative;
}

.tool-item.active::before {
  content: '';
  position: absolute;
  left: 0;
  top: 20%;
  bottom: 20%;
  width: 3px;
  border-radius: 2px;
  background: #7db8ea;
}

.tool-item.sortable-ghost {
  opacity: 0.4;
}

.tool-name {
  font-size: var(--tb-font-md);
}

.sidebar-foot {
  border-top: 1px solid rgba(255, 255, 255, 0.08);
  padding: var(--tb-space-3);
  display: flex;
  flex-direction: column;
  gap: var(--tb-space-2);
}

.user-chip {
  display: flex;
  align-items: center;
  gap: var(--tb-space-2);
  font-size: var(--tb-font-xs);
  opacity: 0.8;
  padding: 0 var(--tb-space-1);
}

.foot-actions {
  display: flex;
  gap: var(--tb-space-2);
}

.foot-btn {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: var(--tb-space-1);
  background: transparent;
  border: 1px solid rgba(255, 255, 255, 0.14);
  color: #d3dae4;
  border-radius: var(--tb-radius-md);
  padding: var(--tb-space-2);
  font-size: var(--tb-font-xs);
  cursor: pointer;
  transition: background 0.18s;
}

.foot-btn:hover {
  background: var(--tb-bg-sidebar-hover);
}

.foot-actions-col {
  flex-direction: column;
}

.collapse-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: var(--tb-space-1);
  width: 100%;
  background: transparent;
  border: 1px dashed rgba(255, 255, 255, 0.18);
  color: #8b96a5;
  border-radius: var(--tb-radius-md);
  padding: var(--tb-space-1);
  font-size: var(--tb-font-xs);
  cursor: pointer;
  transition: background 0.18s, color 0.18s;
}

.collapse-btn:hover {
  background: var(--tb-bg-sidebar-hover);
  color: #d3dae4;
}

/* ============ 折叠态：窄栏纯图标 ============ */
.sidebar.collapsed {
  width: 60px;
}

.sidebar.collapsed .sidebar-head {
  justify-content: center;
  padding: var(--tb-space-3) 0;
}

.sidebar.collapsed .sidebar-tools {
  padding: 0 var(--tb-space-1);
}

.sidebar.collapsed .tool-item {
  justify-content: center;
  padding: var(--tb-space-3) 0;
}
</style>
