<script setup lang="ts">
import { onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { signOut } from '@/data/account'
import { useToolsStore } from '@/stores/tools'
import Sidebar from '@/components/Sidebar.vue'
import { resolveIcon } from '@/utils/iconMap'

const route = useRoute()
const router = useRouter()
const tools = useToolsStore()

/** 移动端一级工具菜单抽屉 */
const drawerOpen = ref(false)

// 切换工具后自动收回抽屉
watch(
  () => route.fullPath,
  () => {
    drawerOpen.value = false
  }
)

const loading = ref(false)
const loadError = ref('')

async function loadTools(): Promise<void> {
  if (tools.loaded || loading.value) return
  loading.value = true
  loadError.value = ''
  try {
    await tools.load()
  } catch (e) {
    loadError.value = e instanceof Error ? e.message : '暂时无法加载工具，请重试。'
  } finally {
    loading.value = false
  }
}

onMounted(loadTools)
</script>

<template>
  <div class="toolbox-shell">
    <!-- 移动端顶栏 -->
    <header class="mobile-bar">
      <span class="mobile-bar-left">
        <el-icon class="menu-btn" :size="21" color="#d3dae4" @click="drawerOpen = true">
          <component :is="resolveIcon('Expand')" />
        </el-icon>
        <span class="mobile-title">📦 我的工具箱</span>
      </span>
      <span class="mobile-actions">
        <el-icon :size="20" color="#d3dae4" @click="router.push({ name: 'settings' })">
          <component :is="resolveIcon('Setting')" />
        </el-icon>
        <button type="button" @click="signOut()" aria-label="退出登录" class="mobile-logout">
          <el-icon :size="20" color="#d3dae4"><component :is="resolveIcon('SwitchButton')" /></el-icon>
        </button>
      </span>
    </header>

    <div class="toolbox-body">
      <!-- 移动端：侧边栏作为左侧抽屉（桌面端 display:contents 完全透传） -->
      <div class="sidebar-drawer" :class="{ open: drawerOpen }">
        <Sidebar class="shell-sidebar" />
      </div>
      <div class="sidebar-backdrop" :class="{ open: drawerOpen }" @click="drawerOpen = false"></div>
      <main class="shell-main">
        <el-result v-if="loadError" icon="warning" title="工具列表未能加载" :sub-title="loadError">
          <template #extra>
            <el-button type="primary" @click="loadTools">重新加载</el-button>
          </template>
        </el-result>
        <router-view v-else-if="tools.loaded" :key="route.fullPath" />
        <div v-else role="status">正在加载工具…</div>
      </main>
    </div>
  </div>
</template>

<style scoped>
.toolbox-shell {
  height: 100%;
  display: flex;
  flex-direction: column;
  background: var(--tb-bg-2);
}

.mobile-bar {
  display: none;
}

/* 抽屉容器：桌面端不参与布局（contents 透传子元素），移动端为左侧抽屉 */
.sidebar-drawer {
  display: contents;
}

.sidebar-backdrop {
  display: none;
}

.toolbox-body {
  flex: 1;
  display: flex;
  min-height: 0;
}

.shell-main {
  flex: 1;
  min-width: 0;
  overflow: auto;
  padding: var(--tb-space-4);
}

/* ============ 移动端：顶栏 + 左侧抽屉工具菜单 ============ */
@media (max-width: 768px) {
  .mobile-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: var(--tb-space-3) var(--tb-space-4);
    background: var(--tb-bg-sidebar);
    color: #fff;
    font-weight: 600;
    flex-shrink: 0;
  }

  .mobile-bar-left {
    display: flex;
    align-items: center;
    gap: var(--tb-space-3);
  }

  .menu-btn {
    cursor: pointer;
    display: flex;
  }

  .mobile-actions {
    display: flex;
    gap: var(--tb-space-4);
  }

  .mobile-logout {
    display: flex;
    background: transparent;
    border: 0;
    cursor: pointer;
  }

  .mobile-actions .el-icon {
    cursor: pointer;
  }

  .mobile-title {
    font-size: var(--tb-font-lg);
    letter-spacing: 1px;
  }

  .toolbox-body {
    flex-direction: column;
  }

  .shell-main {
    padding: var(--tb-space-3);
    overflow: auto;
  }

  /* 抽屉本体：默认藏在屏幕左外侧，open 时滑入 */
  .sidebar-drawer {
    display: block;
    position: fixed;
    top: 0;
    left: 0;
    bottom: 0;
    width: min(78vw, 280px);
    z-index: 2100;
    transform: translateX(-108%);
    transition: transform 0.24s ease;
  }

  .sidebar-drawer.open {
    transform: translateX(0);
    box-shadow: 0 0 28px rgba(0, 0, 0, 0.4);
  }

  /* 抽屉打开时遮罩铺满全屏，点击收回 */
  .sidebar-backdrop.open {
    display: block;
    position: fixed;
    inset: 0;
    z-index: 2050;
    background: rgba(0, 0, 0, 0.45);
  }

  /* 抽屉内保持桌面端同款纵向侧边栏，占满抽屉高度 */
  :deep(.sidebar) {
    width: 100%;
    height: 100%;
  }

  /* 抽屉场景下「收起侧边栏」没有意义，隐藏避免变成 60px 窄栏 */
  :deep(.collapse-btn) {
    display: none;
  }
}
</style>
