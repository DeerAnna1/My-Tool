<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import ToolGlyph from '@/components/ToolGlyph.vue'
import { useToolsStore } from '@/stores/tools'
import Sidebar from '@/components/Sidebar.vue'


const route = useRoute()
const router = useRouter()
const tools = useToolsStore()

/** 移动端一级工具菜单抽屉 */
const drawerOpen = ref(false)
const menuButton = ref<HTMLButtonElement>()
const menu = ref<HTMLDivElement>()
function closeMenu() {
  if (!drawerOpen.value) return
  drawerOpen.value = false
  menuButton.value?.focus()
}
function openMenu() {
  drawerOpen.value = true
  requestAnimationFrame(() => menu.value?.querySelector('button')?.focus())
}


// 切换工具后自动收回抽屉
watch(
  () => route.fullPath,
  () => {
    closeMenu()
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

const narrow = window.matchMedia('(max-width:768px)')
narrow.addEventListener('change',closeMenu)
onBeforeUnmount(() => narrow.removeEventListener('change',closeMenu))
onMounted(loadTools)
</script>

<template>
  <div class="toolbox-shell">
    <header class="mobile-bar">
      <button ref="menuButton" @click="openMenu" aria-label="打开菜单" :aria-expanded="drawerOpen"><ToolGlyph type="menu"/></button>
      <button class="mobile-logo" @click="router.push('/')"><img width="28" height="28" src="/mark.svg" alt="">我的工具箱</button>
      <button @click="router.push('/settings')" aria-label="设置"><ToolGlyph type="settings"/></button>
    </header>
    <div class="toolbox-body">
      <div ref="menu" class="sidebar-drawer" :class="{open:drawerOpen}" @keydown.esc="closeMenu">
        <Sidebar @close="closeMenu" />
      </div>
      <div v-if="drawerOpen" class="sidebar-backdrop" @click="closeMenu"></div>
      <main class="shell-main" :inert="drawerOpen">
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
.toolbox-shell { height:100%; display:flex; flex-direction:column; background:var(--tb-bg-2); }
.mobile-bar,.sidebar-backdrop { display:none; }
.sidebar-drawer { display:contents; }
.toolbox-body { flex:1; display:flex; min-height:0; }
.shell-main { flex:1; min-width:0; overflow:auto; padding:clamp(20px,2.1vw,36px) clamp(20px,2.5vw,44px); }
@media (max-width:768px) {
  .mobile-bar { display:flex; align-items:center; justify-content:space-between; padding:8px 12px;
    background:var(--tb-bg-sidebar); border-bottom:1px solid var(--tb-border-light); flex-shrink:0; }
  .mobile-bar button { display:flex; align-items:center; justify-content:center; min-width:42px; min-height:42px;
    gap:7px; color:var(--tb-text-1); cursor:pointer; font:inherit; font-size:17px; font-weight:700; background:none; border:none; }
  .toolbox-body { flex-direction:column; }
  .shell-main { padding:16px 14px max(14px,env(safe-area-inset-bottom)); }
  .sidebar-drawer { display:block; position:fixed; inset:0 auto 0 0; width:min(80vw,290px); z-index:2100;
    transform:translateX(-108%); visibility:hidden; transition:transform .22s ease, visibility .22s; }
  .sidebar-drawer.open { transform:none; visibility:visible; box-shadow:0 12px 50px #211d152e; }
  .sidebar-backdrop { display:block; position:fixed; inset:0; z-index:2050; background:#211d155c; }
}
</style>
