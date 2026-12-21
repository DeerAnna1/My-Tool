<script setup lang="ts">
import { onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage } from 'element-plus'
import { useAuthStore } from '@/stores/auth'
import { useToolsStore } from '@/stores/tools'
import Sidebar from '@/components/Sidebar.vue'
import { resolveIcon } from '@/utils/iconMap'

const route = useRoute()
const router = useRouter()
const auth = useAuthStore()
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

onMounted(async () => {
  await auth.init()
  if (auth.isLoggedIn && !tools.loaded) {
    await tools.load()
  }
})

async function mobileLogout(): Promise<void> {
  await auth.signOut()
  tools.$reset()
  ElMessage.success('已退出登录')
  router.push({ name: 'login' })
}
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
        <el-icon :size="20" color="#d3dae4" @click="mobileLogout">
          <component :is="resolveIcon('SwitchButton')" />
        </el-icon>
      </span>
    </header>

    <div class="toolbox-body">
      <!-- 移动端：侧边栏作为左侧抽屉（桌面端 display:contents 完全透传） -->
      <div class="sidebar-drawer" :class="{ open: drawerOpen }">
        <Sidebar class="shell-sidebar" />
      </div>
      <div class="sidebar-backdrop" :class="{ open: drawerOpen }" @click="drawerOpen = false"></div>
      <main class="shell-main">
        <router-view :key="route.fullPath" />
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
