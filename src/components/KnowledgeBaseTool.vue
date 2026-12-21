<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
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
    ElMessage.success('链接已复制，请用系统浏览器打开')
  } catch {
    ElMessage.error('复制失败，请长按上方地址手动复制')
  }
}
</script>

<template>
  <div class="kb-tool tb-tool-layout">
    <div class="kb-header">
      <div>
        <div class="tb-page-title">📚 {{ tool.name }}</div>
      </div>
      <el-button class="kb-drawer-toggle" :icon="resolveIcon('Expand')" @click="drawerOpen = true">
        列表
      </el-button>
      <el-button type="primary" :icon="resolveIcon('Plus')" @click="openAdd">新增知识库</el-button>
    </div>

    <div class="kb-content">
      <!-- 移动端抽屉遮罩 -->
      <div v-if="drawerOpen" class="kb-backdrop" @click="drawerOpen = false" />
      <!-- 左侧列表 -->
      <div class="kb-list" :class="{ collapsed, open: drawerOpen }" v-loading="loading">
        <div v-if="!collapsed" class="kb-list-top">
          <button class="kb-collapse-btn" @click="toggleCollapse">
            <el-icon :size="14"><component :is="resolveIcon('Fold')" /></el-icon>
            <span>收起列表</span>
          </button>
          <span v-if="items.length > 1" class="kb-drag-hint">
            <el-icon :size="12"><component :is="resolveIcon('Rank')" /></el-icon>
            <span>长按拖动排序</span>
          </span>
        </div>
        <button v-if="collapsed" class="kb-collapse-btn" @click="toggleCollapse">
          <el-icon :size="14"><component :is="resolveIcon('Expand')" /></el-icon>
        </button>
        <VueDraggable
          v-model="dragList"
          class="kb-list-inner"
          v-bind="dragSortOptions"
          handle=".kb-item"
          @start="dragHaptic"
          @end="onDragEnd"
        >
          <div
            v-for="item in items"
            :key="item.id"
            class="kb-item"
            :class="{ active: item.id === activeId, mini: collapsed }"
            :title="collapsed ? item.name : undefined"
            @click="select(item)"
          >
            <div class="kb-item-icon">
              <img
                v-if="showFavicon(item)"
                :key="faviconUrl(item)"
                :src="faviconUrl(item)"
                alt=""
                loading="lazy"
                referrerpolicy="no-referrer"
                @load="onFaviconLoad($event, item)"
                @error="onFaviconError(item)"
              />
              <span v-else class="kb-fallback">{{ firstChar(item.name) }}</span>
            </div>
            <template v-if="!collapsed">
              <div class="kb-item-info">
                <div class="kb-item-name tb-ellipsis">{{ item.name }}</div>
                <div class="kb-item-url tb-ellipsis">{{ item.url }}</div>
              </div>
              <div class="kb-item-actions" @click.stop>
                <el-icon class="op" title="编辑" @click="openEdit(item)"><component :is="resolveIcon('Edit')" /></el-icon>
                <el-icon class="op danger" title="删除" @click="removeItem(item)"><component :is="resolveIcon('Delete')" /></el-icon>
              </div>
            </template>
          </div>
        </VueDraggable>
        <el-empty v-if="!loading && items.length === 0" description="还没有知识库，点击右上角新增" :image-size="80" />
      </div>

      <!-- 右侧浏览器 -->
      <div class="kb-viewer">
        <template v-if="activeItem">
          <div class="kb-address-bar">
            <span class="kb-name-tag tb-ellipsis">{{ activeItem.name }}</span>
            <span class="kb-url tb-ellipsis">{{ activeItem.url }}</span>
            <span class="kb-bar-actions">
              <el-tooltip content="刷新">
                <el-icon class="op" @click="refreshIframe"><component :is="resolveIcon('Refresh')" /></el-icon>
              </el-tooltip>
              <el-tooltip content="新窗口打开（站点禁止内嵌时使用）">
                <el-icon class="op" @click="openExternal"><component :is="resolveIcon('FullScreen')" /></el-icon>
              </el-tooltip>
            </span>
          </div>
          <div class="kb-frame-wrap">
            <iframe
              :key="iframeKey"
              :src="activeItem.url"
              class="kb-frame"
              :sandbox="isWeChatWebView ? undefined : 'allow-scripts allow-same-origin allow-forms allow-popups allow-downloads allow-modals'"
              :loading="isWeChatWebView ? undefined : 'lazy'"
              referrerpolicy="no-referrer-when-downgrade"
            />
            <div v-if="!isWeChatWebView" class="kb-frame-tip">
              ⚠️ 页面空白？该网站可能设置了禁止内嵌（X-Frame-Options），请点右上角「新窗口打开」
            </div>
            <button v-else class="kb-frame-tip kb-frame-tip-act" @click="copyActiveLink">
              内嵌浏览不稳定？点此复制链接，用系统浏览器打开
            </button>
          </div>
        </template>
        <el-empty v-else description="从左侧选择一个知识库开始浏览" class="kb-empty" />
      </div>
    </div>

    <!-- 新增/编辑对话框 -->
    <el-dialog v-model="dialog.visible" :title="dialog.editingId ? '编辑知识库' : '新增知识库'" width="440px">
      <el-form label-position="top">
        <el-form-item label="名称" required>
          <el-input v-model="dialog.name" placeholder="例如：产品文档" maxlength="30" show-word-limit />
        </el-form-item>
        <el-form-item label="网址 URL" required>
          <el-input v-model="dialog.url" placeholder="例如：docs.example.com（自动补全 https://）" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="dialog.visible = false">取消</el-button>
        <el-button type="primary" @click="saveItem">保存</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.kb-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--tb-space-3);
  flex-shrink: 0;
}

.kb-content {
  flex: 1;
  min-height: 0;
  display: flex;
  gap: var(--tb-space-4);
}

/* 左侧列表 */
.kb-list {
  width: 280px;
  flex-shrink: 0;
  background: var(--tb-bg-1);
  border-radius: var(--tb-radius-lg);
  box-shadow: var(--tb-shadow-card);
  padding: var(--tb-space-3);
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: var(--tb-space-2);
}

/* 列表顶行：收起按钮 + 拖动提示同一行（替代原来的两行，给条目腾空间） */
.kb-list-top {
  display: flex;
  align-items: center;
  gap: var(--tb-space-2);
}

.kb-list-top .kb-collapse-btn {
  flex: 1;
}

.kb-collapse-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: var(--tb-space-1);
  border: 1px dashed var(--tb-border);
  background: transparent;
  color: var(--tb-text-3);
  border-radius: var(--tb-radius-md);
  padding: var(--tb-space-1) 0;
  font-size: var(--tb-font-xs);
  cursor: pointer;
  flex-shrink: 0;
  transition: all 0.16s;
}

.kb-collapse-btn:hover {
  color: var(--tb-primary);
  border-color: var(--tb-primary-light);
  background: var(--tb-primary-bg);
}

.kb-list.collapsed {
  width: 64px;
  padding: var(--tb-space-2);
  align-items: stretch;
}

/* 拖拽容器：桌面纵向、移动端横向 */
.kb-list-inner {
  display: flex;
  flex-direction: column;
  gap: var(--tb-space-2);
}

.kb-drag-hint {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: var(--tb-space-1);
  font-size: var(--tb-font-xs);
  color: var(--tb-text-3);
  user-select: none;
}

.kb-item.sortable-ghost {
  opacity: 0.4;
  background: var(--tb-primary-bg);
}

.kb-item.mini {
  justify-content: center;
  width: 100%;
  padding: var(--tb-space-2) 0;
}

.kb-fallback {
  font-weight: 600;
  color: var(--tb-primary);
  font-size: var(--tb-font-md);
  line-height: 1;
}

.kb-item {
  display: flex;
  align-items: center;
  gap: var(--tb-space-3);
  padding: var(--tb-space-3);
  border-radius: var(--tb-radius-md);
  cursor: pointer;
  border: 1px solid transparent;
  transition: all 0.16s;
  user-select: none;
  -webkit-user-drag: none;
  touch-action: pan-y;
}

.kb-item:hover {
  background: var(--tb-bg-2);
}

.kb-item.active {
  background: var(--tb-primary-bg);
  border-color: var(--tb-primary-light);
}

.kb-item-icon {
  width: 32px;
  height: 32px;
  border-radius: var(--tb-radius-md);
  background: var(--tb-bg-2);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: var(--tb-font-md);
  flex-shrink: 0;
  overflow: hidden;
}

.kb-item-icon img {
  width: 20px;
  height: 20px;
  object-fit: contain;
  border-radius: 3px;
}

.kb-item-info {
  flex: 1;
  min-width: 0;
}

.kb-item-name {
  font-size: var(--tb-font-md);
  font-weight: 500;
  color: var(--tb-text-1);
}

.kb-item-url {
  font-size: var(--tb-font-xs);
  color: var(--tb-text-3);
  margin-top: 2px;
}

.kb-item-actions {
  display: flex;
  gap: var(--tb-space-2);
  opacity: 0;
  transition: opacity 0.16s;
}

.kb-item:hover .kb-item-actions,
.kb-item.active .kb-item-actions {
  opacity: 1;
}

.op {
  cursor: pointer;
  color: var(--tb-text-3);
  font-size: var(--tb-font-lg);
}

.op:hover {
  color: var(--tb-primary);
}

.op.danger:hover {
  color: var(--tb-danger);
}

/* 右侧浏览区 */
.kb-viewer {
  flex: 1;
  min-width: 0;
  background: var(--tb-bg-1);
  border-radius: var(--tb-radius-lg);
  box-shadow: var(--tb-shadow-card);
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.kb-address-bar {
  display: flex;
  align-items: center;
  gap: var(--tb-space-3);
  padding: var(--tb-space-2) var(--tb-space-4);
  border-bottom: 1px solid var(--tb-border-light);
  background: var(--tb-bg-1);
  flex-shrink: 0;
}

.kb-name-tag {
  font-weight: 600;
  font-size: var(--tb-font-md);
  flex-shrink: 0;
  max-width: 160px;
}

.kb-url {
  flex: 1;
  font-size: var(--tb-font-xs);
  color: var(--tb-text-3);
  background: var(--tb-bg-2);
  border-radius: 999px;
  padding: var(--tb-space-1) var(--tb-space-3);
}

.kb-bar-actions {
  display: flex;
  gap: var(--tb-space-3);
  flex-shrink: 0;
}

.kb-frame-wrap {
  flex: 1;
  position: relative;
  min-height: 0;
}

.kb-frame {
  width: 100%;
  height: 100%;
  border: none;
  display: block;
  background: #fff;
}

.kb-frame-tip {
  position: absolute;
  bottom: var(--tb-space-3);
  left: 50%;
  transform: translateX(-50%);
  background: rgba(31, 35, 41, 0.72);
  color: #fff;
  font-size: var(--tb-font-xs);
  padding: var(--tb-space-1) var(--tb-space-3);
  border-radius: 999px;
  pointer-events: none;
  opacity: 0;
  transition: opacity 0.3s;
  white-space: nowrap;
  max-width: 92%;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* 微信环境下的可点击提示（替代 hover 提示，pointer-events 可用） */
.kb-frame-tip-act {
  opacity: 1;
  border: none;
  cursor: pointer;
  font-family: inherit;
}

.kb-frame-wrap:hover .kb-frame-tip {
  opacity: 1;
}

.kb-empty {
  height: 100%;
}

/* 桌面端隐藏抽屉按钮（遮罩用 v-if 控制渲染，无需隐藏） */
.kb-drawer-toggle {
  display: none;
}

/* 移动端：二级侧边栏改为左侧抽屉（拉出/缩回），条目纵向排列可长按拖动排序 */
@media (max-width: 768px) {
  .kb-content {
    flex-direction: column;
  }

  /* 移动端抽屉内隐藏「收起 + 提示」顶行 */
  .kb-list-top,
  .kb-collapse-btn,
  .kb-drag-hint {
    display: none;
  }

  .kb-drawer-toggle {
    display: inline-flex;
  }

  .kb-backdrop {
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.4);
    z-index: 40;
  }

  .kb-list,
  .kb-list.collapsed {
    position: fixed;
    left: 0;
    top: 0;
    bottom: 0;
    z-index: 50;
    width: min(78vw, 320px);
    flex-direction: column;
    align-items: stretch;
    overflow-y: auto;
    overflow-x: hidden;
    padding: var(--tb-space-3);
    background: var(--tb-bg-1);
    box-shadow: var(--tb-shadow-lg, 0 8px 32px rgba(0, 0, 0, 0.18));
    transform: translateX(-105%);
    transition: transform 0.24s ease;
  }

  .kb-list.open,
  .kb-list.collapsed.open {
    transform: translateX(0);
  }

  .kb-collapse-btn {
    display: none;
  }

  .kb-drag-hint {
    display: none;
  }

  .kb-list-inner {
    flex-direction: column;
    gap: var(--tb-space-1);
  }

  .kb-item.mini {
    width: auto;
    padding: var(--tb-space-3);
    flex-direction: row;
    text-align: left;
  }

  .kb-item {
    flex-shrink: 0;
    flex-direction: row;
    gap: var(--tb-space-3);
    width: auto;
    text-align: left;
  }

  .kb-item-actions {
    opacity: 1;
    gap: var(--tb-space-3);
  }

  .kb-item-url {
    display: none;
  }

  .kb-item-name {
    max-width: none;
  }

  .kb-viewer {
    min-height: 480px;
  }
}
</style>
