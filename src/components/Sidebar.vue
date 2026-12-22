<script setup lang="ts">
import { computed, ref, onBeforeUnmount } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { VueDraggable } from 'vue-draggable-plus'
import { ElMessage } from 'element-plus'
import { signOut } from '@/data/account'
import { useAuthStore } from '@/stores/auth'
import { useToolsStore } from '@/stores/tools'
import ToolGlyph from './ToolGlyph.vue'
import { dragSortOptions, dragHaptic } from '@/utils/dragSort'
import type { Tool } from '@/data/types'

const route = useRoute()
const router = useRouter()
const auth = useAuthStore()
const tools = useToolsStore()

/* ---------- 折叠状态（持久化） ---------- */
const COLLAPSE_KEY = 'tb_sidebar_collapsed'
const media = window.matchMedia('(max-width: 768px)')
const small = ref(media.matches)
const sync = () => { small.value = media.matches }
media.addEventListener('change', sync)
onBeforeUnmount(() => media.removeEventListener('change', sync))
const preference = ref(localStorage.getItem(COLLAPSE_KEY) === '1')
const collapsed = computed(() => !small.value && preference.value)
const emit = defineEmits<{ close: [] }>()

function toggleCollapse(): void {
  preference.value = !preference.value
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

function go(path: string) {
  emit('close')
  void router.push(path)
}
</script>

<template>
  <aside class="sidebar" :class="{collapsed}">
    <div class="sidebar-head">
      <button class="logo" @click="go('/')" aria-label="工具箱首页">
        <img src="/mark.svg" alt="" width="34" height="34">
        <span v-if="!collapsed">我的工具箱</span>
      </button>
      <button v-if="small" class="icon" @click="emit('close')" aria-label="关闭菜单"><ToolGlyph type="close"/></button>
    </div>
    <nav aria-label="主菜单">
      <button class="item" :aria-current="route.name==='home' ? 'page' : undefined" title="首页" @click="go('/')">
        <ToolGlyph type="home"/><span v-if="!collapsed">首页</span>
      </button>
      <div class="section">
        <span v-if="!collapsed">工具</span>
        <span v-if="!collapsed" class="hint">长按排序</span>
      </div>
      <VueDraggable v-model="dragList" class="tool-group" v-bind="dragSortOptions" handle=".tool-item" @start="dragHaptic" @end="onDragEnd">
        <button v-for="t in tools.tools" :key="t.id" class="item tool-item" :title="t.name"
          :aria-current="route.params.toolId===t.id ? 'page' : undefined" @click="go('/tool/'+t.id)">
          <ToolGlyph :type="t.type"/>
          <span v-if="!collapsed" class="tb-ellipsis">{{ t.name }}</span>
          <span v-if="!collapsed" class="grip" aria-hidden="true"></span>
        </button>
      </VueDraggable>
    </nav>
    <div class="sidebar-foot">
      <button class="item" :aria-current="route.name==='settings' ? 'page' : undefined" title="设置" @click="go('/settings')">
        <ToolGlyph type="settings"/><span v-if="!collapsed">设置</span>
      </button>
      <button v-if="!small" class="item collapse-btn" @click="toggleCollapse" :title="collapsed?'展开侧栏':'收起侧栏'">
        <ToolGlyph type="panel"/><span v-if="!collapsed">收起侧栏</span>
      </button>
      <div class="user">
        <button v-if="!collapsed" class="profile" :title="auth.user?.email" @click="go('/settings')">
          <span class="avatar">{{ auth.user?.email?.slice(0,1).toUpperCase() }}</span>
          <span class="tb-ellipsis">{{ auth.user?.email }}</span>
        </button>
        <button class="icon" title="退出登录" aria-label="退出登录" @click="signOut()"><ToolGlyph type="signout"/></button>
      </div>
    </div>
  </aside>
</template>
<style scoped>
.sidebar {
  width:var(--tb-sidebar-w); flex:none; display:flex; flex-direction:column; padding:24px 14px 14px;
  background:var(--tb-bg-sidebar); border-right:1px solid var(--tb-border-light);
  color:var(--tb-text-1); overflow:auto;
}
.sidebar.collapsed { width:76px; padding-inline:12px; }
button { display:flex; align-items:center; gap:12px; background:none; border:none; text-align:left; color:inherit; font:inherit; cursor:pointer; }
button svg { flex:none; }
.sidebar-head { display:flex; align-items:center; justify-content:space-between; margin:0 6px 32px; }
.logo { gap:8px; font-size:19px; font-weight:730; letter-spacing:-.03em; }
nav { flex:1; }
.item { width:100%; min-height:46px; padding:10px 14px; border-radius:12px; font-size:15px; font-weight:510;
  color:var(--tb-text-2); transition:background .15s, color .15s; }
.item:hover,.icon:hover { background:var(--tb-bg-sidebar-hover); color:var(--tb-text-1); }
.item[aria-current] { background:var(--tb-bg-sidebar-active); color:var(--tb-primary-dark); font-weight:630; }
.section { border-top:1px solid var(--tb-border-light); margin:18px 10px 7px; padding:18px 3px 4px; display:flex;
  align-items:center; justify-content:space-between; color:var(--tb-text-3); font-size:13px; font-weight:550; }
.hint { font-size:12px; font-weight:400; }
.tool-group,.sidebar-foot { display:grid; grid-template-columns:minmax(0,1fr); gap:5px; }
.grip { margin-left:auto; width:10px; height:15px; background:radial-gradient(currentColor 1.1px,transparent 1.3px) 0 0/5px 5px;
  flex:none; opacity:0; cursor:grab; }
.tool-item { user-select:none; -webkit-user-drag:none; touch-action:pan-y; }
.tool-item:hover .grip { opacity:.6; }
.sidebar-foot { margin-top:32px; }
.sidebar-foot .item { font-size:14px; }
.sidebar-foot svg { width:20px; }
.user { display:flex; align-items:center; gap:6px; border-top:1px solid var(--tb-border-light); margin-top:13px; padding:16px 0 0 6px; }
.profile { flex:1; min-width:0; font-size:13px; gap:9px; }
.avatar { flex:none; display:grid; place-items:center; background:var(--tb-primary-bg); color:var(--tb-primary);
  border-radius:50%; width:34px; height:34px; font-size:16px; font-weight:650; }
.icon { flex:none; width:36px; height:36px; border-radius:9px; justify-content:center; color:var(--tb-text-2); }
.collapsed .sidebar-head,.collapsed .item,.collapsed .user { justify-content:center; padding-inline:0; }
.collapsed .section { margin-block:14px; padding:0; }
@media(max-width:768px) {
  .sidebar { width:100%; height:100%; padding:20px 14px calc(18px + env(safe-area-inset-bottom)); }
  .sidebar-head { margin:0 6px 22px; }
  .item { font-size:16px; min-height:48px; }
}
</style>
