<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { Link } from '@element-plus/icons-vue'
import { useToolsStore } from '@/stores/tools'
import { useAuthStore } from '@/stores/auth'
import { getRepository } from '@/data/repository'
import ToolGlyph from '@/components/ToolGlyph.vue'
import type { KnowledgeItem, ToolType } from '@/data/types'

const tools = useToolsStore()
const auth = useAuthStore()
const username = computed(() => auth.user?.email.split('@')[0])
const names: Record<ToolType, [string,string]> = {
  knowledge_base: ['knowledge_items', '个网址'],
  note: ['notes', '条备忘录'],
  vault: ['vault_files', '个文件'],
  image_maker: ['image_records', '条图片历史']
}
const summary = ref<Record<string, number>>({})
const links = ref<KnowledgeItem[]>([])
const loading = ref(true)
const failed = ref(false)
const kb = computed(() => tools.tools.find(t=>t.type==='knowledge_base'))
const date = new Intl.DateTimeFormat('zh-CN',{ month:'long', day:'numeric', weekday:'long' }).format(new Date())

function count(type: ToolType) {
  const [field,unit] = names[type]
  return typeof summary.value[field] === 'number' ? summary.value[field] + ' ' + unit : ''
}
function host(url: string) {
  try {
    const link = new URL(url)
    return /^https?:$/.test(link.protocol) ? link.host.replace(/^www\./,'') : ''
  } catch { return '' }
}
async function loadLinks() {
  loading.value = true
  failed.value = false
  try {
    const repo = await getRepository()
    links.value = (await repo.getKnowledgeItems()).filter(item=>host(item.url)).slice(0,6)
  } catch {
    failed.value = true
  } finally { loading.value = false }
}
onMounted(async () => {
  void loadLinks()
  try {
    const res = await fetch('/api/import/status',{cache:'no-store', credentials:'same-origin', redirect:'error'})
    if (res.ok) summary.value = await res.json()
  } catch { /* 计数不影响工具入口 */ }
})
</script>
<template>
  <div class="home">
    <header class="welcome">
      <div class="intro">
        <div class="today">{{ date }}</div>
        <h1>欢迎回来<span v-if="username">，{{ username }}</span></h1>
      </div>
      <img src="/toolbox-cat.webp" width="1402" height="1122" alt="" />
    </header>
    <section>
      <h2>我的工具</h2>
      <div class="shortcuts">
        <router-link v-for="tool in tools.tools" :key="tool.id" :to="{ name:'tool',params:{toolId:tool.id} }"
          class="tool-link" :class="tool.type">
          <span class="glyph"><ToolGlyph :type="tool.type"/></span>
          <div class="tool-label">
            <h3 class="tb-ellipsis">{{tool.name}}</h3>
            <p v-if="count(tool.type)">{{count(tool.type)}}</p>
          </div>
        </router-link>
      </div>
    </section>
    <section>
      <div class="heading">
        <h2>收藏网址</h2>
        <router-link v-if="kb" class="sub-link" :to="{ name:'tool',params:{toolId:kb.id} }">打开知识库</router-link>
      </div>
      <div class="bookmarks tb-card" v-if="links.length">
        <a v-for="item in links" :key="item.id" class="bookmark" :href="item.url" :title="item.name"
          target="_blank" rel="noopener noreferrer">
          <div class="letter">{{ Array.from(item.name)[0]?.toUpperCase() }}</div>
          <div class="link-info">
            <h3 class="tb-ellipsis">{{ item.name }}</h3>
            <p class="tb-ellipsis">{{ host(item.url) }}</p>
          </div>
          <el-icon class="launch" :size="17"><Link /></el-icon>
        </a>
      </div>
      <div v-else class="tb-card status">
        <p v-if="loading" role="status">正在加载收藏网址…</p>
        <template v-else-if="failed">
          <p>暂时无法加载网址</p>
          <el-button size="small" @click="loadLinks">重新加载</el-button>
        </template>
        <template v-else>
          <el-icon :size="23"><Link /></el-icon>
          <p>在知识库收藏网址后，排在前面的 6 个会显示在这里。</p>
        </template>
      </div>
    </section>
  </div>
</template>
<style scoped>
.home { max-width:1100px; margin:auto; display:grid; gap:clamp(24px,2.5vw,38px); grid-template-columns:minmax(0,1fr); }
.welcome { display:flex; align-items:center; justify-content:space-between; gap:16px; padding:18px 6% 14px 5%;
  background:var(--tb-dots) 0 0/17px 17px,linear-gradient(120deg,#ffedac,#ffdf81); border-radius:22px; }
.welcome img { width:32%; height:auto; max-height:190px; object-fit:contain; transform:rotate(3deg); }
.intro { min-width:0; }
.today { color:#6b5427; font-weight:540; font-size:15px; }
h1 { margin-top:12px; font-size:clamp(24px,2.5vw,38px); letter-spacing:-.03em; overflow-wrap:anywhere; line-height:1.28; }
.heading { display:flex; justify-content:space-between; align-items:center; margin-bottom:16px; gap:8px; }
h2 { font-size:20px; letter-spacing:-.02em; }
section>h2 { margin-bottom:16px; }
h3 { font-size:16px; font-weight:620; }
p { color:var(--tb-text-3); font-size:14px; }
a { color:inherit; text-decoration:none; }
.shortcuts { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:14px; }
.tool-link { background:white; border:1px solid var(--tb-border-light); box-shadow:var(--tb-shadow-card); border-radius:16px;
  padding:22px 18px; display:flex; gap:14px; align-items:center; transition:transform .18s, box-shadow .18s, border-color .18s; }
.glyph { display:grid; place-items:center; height:48px; width:48px; border-radius:15px; flex:none; }
.glyph svg { height:24px; width:24px; }
.knowledge_base .glyph { background:#ffedab; color:#754307; }
.note .glyph { background:#e7e5ff; color:#545093; }
.vault .glyph { background:#d8f1df; color:#285f48; }
.image_maker .glyph { background:#ffdfcd; color:#91492b; }
.tool-label,.link-info { min-width:0; display:grid; gap:5px; }
.tool-label p { font-size:13px; }
.sub-link { font-size:14px; color:var(--tb-text-2); text-decoration:underline; text-underline-offset:5px; text-decoration-color:#c5c3b9; }
.sub-link:hover { color:var(--tb-primary); text-decoration-color:var(--tb-primary); }
.bookmarks { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); column-gap:18px; padding:10px 14px; }
.bookmark { display:flex; gap:14px; align-items:center; min-width:0; border-radius:10px; padding:15px 12px; }
.bookmark h3 { font-size:15px; }
.letter { width:40px; height:40px; border-radius:12px; background:#f4f3ec; display:grid; place-items:center; font-size:18px; font-weight:650; flex:none; }
.launch { margin-left:auto; color:var(--tb-text-3); }
.status { display:flex; gap:14px; min-height:112px; align-items:center; justify-content:center; color:var(--tb-text-3); line-height:1.65; }
@media (hover:hover) {
  .tool-link:hover { transform:translateY(-3px); box-shadow:0 5px 16px #3526000c; border-color:#cecabd; }
  .bookmark:hover { background:var(--tb-paper); }
  .bookmark:hover .letter { background:var(--tb-primary-bg); }
}
@media (max-width:1160px) {
  .tool-link { align-items:flex-start; flex-direction:column; padding:18px; }
  .tool-label { width:100%; }
}
@media (max-width:768px) {
  .welcome { min-height:134px; padding:14px 4% 14px 6%; border-radius:17px; gap:6px; }
  .welcome img { width:36%; max-height:128px; }
  .today { font-size:13px; }
  h1 { font-size:clamp(21px,4.7vw,28px); margin-top:7px; }
  h2 { font-size:18px; }
  section>h2,.heading { margin-bottom:12px; }
  .shortcuts { grid-template-columns:repeat(2,minmax(0,1fr)); gap:10px; }
  .tool-link { flex-direction:row; align-items:center; gap:10px; padding:16px 12px; border-radius:13px; }
  .tool-label { width:auto; }
  .glyph { height:38px; width:38px; border-radius:11px; }
  .glyph svg { height:21px; width:21px; }
  .bookmarks { grid-template-columns:minmax(0,1fr); padding:6px; }
  .bookmark { padding:12px 10px; }
  .status { padding:18px; }
}
@media (max-width:360px) {
  .tool-link { flex-direction:column; align-items:flex-start; gap:8px; }
  .tool-label { width:100%; }
}
</style>
