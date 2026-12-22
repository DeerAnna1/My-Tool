<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { TopRight, CopyDocument, Link, MoreFilled } from '@element-plus/icons-vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { VueDraggable } from 'vue-draggable-plus'
import { getRepository } from '@/data/repository'
import type { KnowledgeItem, Tool } from '@/data/types'
import { uid } from '@/utils/image'
import { resolveIcon } from '@/utils/iconMap'
import { dragSortOptions, dragHaptic } from '@/utils/dragSort'
import { faviconCandidates, preferredFaviconIndex, rememberFaviconIndex } from '@/utils/favicon'

const props = defineProps<{ tool: Tool }>()

const items = ref<KnowledgeItem[]>([])
const loading = ref(false)
const activeId = ref('')
const iframeKey = ref(0)

const dialog = reactive({
  visible: false,
  editingId: '',
  name: '',
  url: ''
})

const activeItem = computed(() => items.value.find((x) => x.id === activeId.value) ?? null)

function displayHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}

function normalizeUrl(input: string): string {
  let u = input.trim()
  if (!u) return ''
  if (!/^https?:\/\//i.test(u)) u = 'https://' + u
  try {
    const parsed = new URL(u)
    if (!parsed.hostname.includes('.')) throw new Error('bad host')
    return parsed.toString()
  } catch {
    return ''
  }
}

async function load(): Promise<void> {
  loading.value = true
  try {
    const repo = await getRepository()
    items.value = await repo.getKnowledgeItems()
    resetFaviconState()
    if (!activeId.value && items.value.length > 0) {
      activeId.value = items.value[0].id
    }
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : '加载知识库失败')
  } finally {
    loading.value = false
  }
}

onMounted(load)

watch(
  () => props.tool.id,
  () => {
    activeId.value = ''
    load()
  }
)

function openAdd(): void {
  dialog.visible = true
  dialog.editingId = ''
  dialog.name = ''
  dialog.url = ''
}

function openEdit(item: KnowledgeItem): void {
  dialog.visible = true
  dialog.editingId = item.id
  dialog.name = item.name
  dialog.url = item.url
}

async function saveItem(): Promise<void> {
  const name = dialog.name.trim()
  if (!name) {
    ElMessage.warning('请输入名称')
    return
  }
  const url = normalizeUrl(dialog.url)
  if (!url) {
    ElMessage.warning('URL 格式不正确，请检查')
    return
  }
  try {
    const repo = await getRepository()
    const item: KnowledgeItem = dialog.editingId
      ? { ...(items.value.find((x) => x.id === dialog.editingId)!), name, url }
      : {
          id: uid(),
          tool_id: props.tool.id,
          name,
          url,
          sort_order: items.value.length,
          created_at: new Date().toISOString()
        }
    await repo.upsertKnowledgeItem(item)
    dialog.visible = false
    await load()
    activeId.value = item.id
    ElMessage.success(dialog.editingId ? '已更新' : '已添加')
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : '保存失败')
  }
}

async function removeItem(item: KnowledgeItem): Promise<void> {
  try {
    await ElMessageBox.confirm(`确定删除「${item.name}」吗？`, '删除确认', {
      type: 'warning',
      confirmButtonText: '删除',
      cancelButtonText: '取消'
    })
  } catch {
    return
  }
  try {
    const repo = await getRepository()
    await repo.deleteKnowledgeItem(item.id)
    if (activeId.value === item.id) activeId.value = ''
    await load()
    ElMessage.success('已删除')
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : '删除失败')
  }
}

function select(item: KnowledgeItem): void {
  // 微信内置浏览器：跨域 iframe 渲染异常（X5/XWeb 内核会把父页面渲染进 iframe），
  // 改为当前页直接跳转打开，按返回键回到工具箱
  if (isWeChatWebView) {
    window.location.href = item.url
    return
  }
  activeId.value = item.id
  iframeKey.value++
  // 移动端抽屉：选中后自动收回
  drawerOpen.value = false
}

/* ---------- 移动端抽屉（二级侧边栏从左侧拉出/缩回） ---------- */
const drawerOpen = ref(false)

/* ---------- 长按拖动排序 ---------- */
const dragList = computed({
  get: () => items.value,
  set: (v: KnowledgeItem[]) => {
    items.value = v
  }
})

async function onDragEnd(): Promise<void> {
  try {
    const repo = await getRepository()
    await repo.saveKnowledgeOrder(items.value)
    ElMessage.success('顺序已保存')
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : '保存顺序失败')
    await load()
  }
}

/* ---------- 网站图标：多源回退（站点自身 → DuckDuckGo → favicon.im → Google） ---------- */
/** 每个条目当前尝试到第几个图标源；在列表加载时一次性算好，避免渲染期写响应式状态 */
const faviconState = ref<Record<string, number>>({})

function resetFaviconState(): void {
  const next: Record<string, number> = {}
  for (const item of items.value) next[item.id] = preferredFaviconIndex(item.url)
  faviconState.value = next
}

function faviconIndex(item: KnowledgeItem): number {
  return faviconState.value[item.id] ?? 0
}

function faviconUrl(item: KnowledgeItem): string {
  const candidates = faviconCandidates(item.url)
  const i = faviconIndex(item)
  return i < candidates.length ? candidates[i] : ''
}

function showFavicon(item: KnowledgeItem): boolean {
  return !!faviconUrl(item)
}

function onFaviconLoad(e: Event, item: KnowledgeItem): void {
  // 「加载成功」但其实是 1x1 / 空白占位图（部分站点 200 返回透明图）→ 视为失败，
  // 继续试下一个源，全部失败时回退名称首字，避免出现看不见图标的空方块。
  const img = e.target as HTMLImageElement | null
  if (img && img.naturalWidth > 0 && img.naturalWidth <= 2) {
    onFaviconError(item)
    return
  }
  // 记住这个域名可用的源，下次直接命中，不再重复试错
  rememberFaviconIndex(item.url, faviconIndex(item))
}

function onFaviconError(item: KnowledgeItem): void {
  const total = faviconCandidates(item.url).length
  const next = faviconIndex(item) + 1
  faviconState.value[item.id] = next
  if (next >= total) rememberFaviconIndex(item.url, next)
}

function firstChar(name: string): string {
  const trimmed = name.trim()
  return trimmed ? Array.from(trimmed)[0] : '链'
}

/* ---------- 列表折叠（状态持久化） ---------- */
const COLLAPSE_KEY = 'kb_list_collapsed'
const collapsed = ref(localStorage.getItem(COLLAPSE_KEY) === '1')

function toggleCollapse(): void {
  collapsed.value = !collapsed.value
  localStorage.setItem(COLLAPSE_KEY, collapsed.value ? '1' : '0')
}

function refreshIframe(): void {
  iframeKey.value++
}

function openExternal(): void {
  if (!activeItem.value) return
  // 微信里 window.open 会被拦截，改为当前页跳转
  if (isWeChatWebView) {
    window.location.href = activeItem.value.url
    return
  }
  window.open(activeItem.value.url, '_blank', 'noopener')
}

/* ---------- 微信内置浏览器兼容 ----------
 * 微信 X5/XWeb 内核对带 sandbox / loading=lazy 的跨域 iframe 处理异常，会把父页面渲染进 iframe（套娃）。
 * 微信环境下去掉 sandbox 与 lazy，让 iframe 正常直接加载；底部保留一行可点击的「复制链接」兜底。 */
const isWeChatWebView = typeof navigator !== 'undefined' && /MicroMessenger/i.test(navigator.userAgent)

async function copyActiveLink(): Promise<void> {
  if (!activeItem.value) return
  const url = activeItem.value.url
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(url)
    } else {
      const ta = document.createElement('textarea')
      ta.value = url
      ta.style.position = 'fixed'
      ta.style.opacity = '0'
      document.body.appendChild(ta)
      ta.select()
      document.execCommand('copy')
      document.body.removeChild(ta)
    }
    ElMessage.success(isWeChatWebView ? '链接已复制，请用系统浏览器打开' : '网址已复制')
  } catch {
    ElMessage.error('复制失败，请长按上方地址手动复制')
  }
}
</script>

<template>
  <div class="kb-tool tb-tool-layout" @keydown.esc="drawerOpen = false">
    <div class="panel-header">
      <h1 class="tb-page-title">{{ tool.name }}</h1>
      <div class="panel-actions">
        <el-button v-if="items.length" class="drawer-only" :icon="resolveIcon('Expand')" :aria-expanded="drawerOpen" aria-controls="kb-list" @click="drawerOpen = true">
          列表
        </el-button>
        <el-button type="primary" :icon="resolveIcon('Plus')" @click="openAdd">添加网址</el-button>
      </div>
    </div>

    <div class="panel-content">
      <div v-if="drawerOpen" class="drawer-backdrop drawer-only" @click="drawerOpen = false" />
      <section v-if="items.length || loading || drawerOpen" id="kb-list" class="list-panel" aria-label="网址列表" :class="{ collapsed, open: drawerOpen }" v-loading="loading">
        <div class="list-heading">
          <h2>全部网址</h2>
          <span class="list-count">{{ items.length }}</span>
          <button type="button" class="op desktop-only" :title="collapsed ? '展开列表' : '收起列表'" :aria-expanded="!collapsed" @click="toggleCollapse">
            <el-icon><component :is="resolveIcon(collapsed ? 'Expand' : 'Fold')" /></el-icon>
          </button>
          <button type="button" class="op drawer-only" aria-label="关闭网址列表" @click="drawerOpen = false">
            <el-icon><component :is="resolveIcon('Close')" /></el-icon>
          </button>
        </div>
        <VueDraggable
          v-model="dragList"
          class="entry-scroll"
          v-bind="dragSortOptions"
          handle=".entry-main"
          @start="dragHaptic"
          @end="onDragEnd"
        >
          <div
            v-for="item in items"
            :key="item.id"
            class="kb-item entry-item"
            :class="{ active: item.id === activeId }"
          >
            <button type="button" class="entry-main" :title="item.name" :aria-label="item.name" :aria-pressed="item.id === activeId" @click="select(item)">
              <span class="entry-icon">
                <img
                  v-if="showFavicon(item)"
                  :key="faviconUrl(item)"
                  :src="faviconUrl(item)"
                  alt=""
                  draggable="false"
                  loading="lazy"
                  referrerpolicy="no-referrer"
                  @load="onFaviconLoad($event, item)"
                  @error="onFaviconError(item)"
                />
                <span v-else class="kb-fallback">{{ firstChar(item.name) }}</span>
              </span>
              <span class="entry-info">
                <span class="entry-name tb-ellipsis">{{ item.name }}</span>
                <span class="entry-meta tb-ellipsis" :title="item.url">{{ displayHost(item.url) }}</span>
              </span>
            </button>
            <el-dropdown trigger="click" placement="bottom-end">
              <button type="button" class="op" :aria-label="'管理网址 ' + item.name" title="管理网址">
                <el-icon><MoreFilled /></el-icon>
              </button>
              <template #dropdown>
                <el-dropdown-menu>
                  <el-dropdown-item :icon="resolveIcon('Edit')" @click="openEdit(item)">编辑网址</el-dropdown-item>
                  <el-dropdown-item :icon="resolveIcon('Delete')" class="danger" @click="removeItem(item)">删除网址</el-dropdown-item>
                </el-dropdown-menu>
              </template>
            </el-dropdown>
          </div>
        </VueDraggable>
        <div v-if="drawerOpen && !items.length && !loading" class="list-message">
          <el-button :icon="resolveIcon('Plus')" @click="drawerOpen = false; openAdd()">添加网址</el-button>
        </div>
        <div v-if="items.length > 1" class="list-footer">
          <el-icon><component :is="resolveIcon('Rank')" /></el-icon>
          长按网址可拖动排序
        </div>
      </section>
      <section class="viewer-panel" aria-label="网页预览">
        <template v-if="activeItem">
          <div class="preview-heading">
            <div class="entry-info">
              <span class="preview-name tb-ellipsis" :title="activeItem.name">{{ activeItem.name }}</span>
              <span class="preview-meta tb-ellipsis" :title="activeItem.url">{{ activeItem.url }}</span>
            </div>
            <div class="panel-actions">
              <button type="button" class="op" title="刷新网页" aria-label="刷新网页" @click="refreshIframe">
                <el-icon><component :is="resolveIcon('Refresh')" /></el-icon>
              </button>
              <button type="button" class="op" title="复制网址" aria-label="复制网址" @click="copyActiveLink">
                <el-icon><CopyDocument /></el-icon>
              </button>
              <button type="button" class="op external" title="在新窗口打开" aria-label="在新窗口打开" @click="openExternal">
                <el-icon><TopRight /></el-icon><span>新窗口打开</span>
              </button>
            </div>
          </div>
          <div class="kb-frame-wrap">
            <iframe
              :key="iframeKey"
              :src="activeItem.url"
              :title="activeItem.name"
              class="kb-frame"
              :sandbox="isWeChatWebView ? undefined : 'allow-scripts allow-same-origin allow-forms allow-popups allow-downloads allow-modals'"
              :loading="isWeChatWebView ? undefined : 'lazy'"
              referrerpolicy="no-referrer-when-downgrade"
            />
            <button v-if="isWeChatWebView" class="kb-frame-tip" @click="copyActiveLink">
              无法预览？复制网址到浏览器打开
            </button>
            <button v-else class="kb-frame-tip" @click="openExternal">
              无法预览？在新窗口打开
            </button>
          </div>
        </template>
        <div v-else-if="!loading" class="empty-view">
          <div class="empty-symbol"><el-icon :size="38"><Link /></el-icon></div>
          <strong>收藏常用网址</strong>
          <p>添加后即可在这里浏览网页。</p>
          <el-button type="primary" :icon="resolveIcon('Plus')" @click="openAdd">添加网址</el-button>
        </div>
      </section>
    </div>

    <el-dialog v-model="dialog.visible" :title="dialog.editingId ? '编辑网址' : '添加网址'" width="min(440px, 92vw)">
      <el-form label-position="top" @submit.prevent="saveItem">
        <el-form-item label="名称" required>
          <el-input v-model="dialog.name" placeholder="网站名称" maxlength="30" show-word-limit />
        </el-form-item>
        <el-form-item label="网址" required>
          <el-input v-model="dialog.url" placeholder="docs.example.com" inputmode="url" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="dialog.visible = false">取消</el-button>
        <el-button type="primary" @click="saveItem">保存</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped src="@/styles/itemPanels.css"></style>
<style scoped>
.entry-main {
  user-select: none;
  -webkit-user-drag: none;
  touch-action: pan-y;
}

.entry-icon img {
  width: 21px;
  height: 21px;
  object-fit: contain;
  border-radius: 4px;
}

.kb-fallback {
  font-size: 16px;
  font-weight: 650;
}

.external {
  background: var(--tb-primary-bg);
  padding: 0 12px;
  gap: 5px;
  margin-left: 4px;
  color: var(--tb-primary);
}

.external span {
  font-size: 14px;
  font-weight: 550;
}

.kb-frame-wrap {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.kb-frame {
  flex: 1;
  width: 100%;
  min-height: 0;
  border: none;
  background: var(--tb-bg-1);
}

.kb-frame-tip {
  padding: 8px;
  border: none;
  border-top: 1px solid var(--tb-border-light);
  font: inherit;
  font-size: 13px;
  color: var(--tb-text-2);
  background: var(--tb-bg-1);
  cursor: pointer;
}

.kb-frame-tip:hover {
  text-decoration: underline;
}

@media (max-width: 1150px) {
  .external {
    padding: 0;
  }
  .external span { display: none; }
}
</style>
