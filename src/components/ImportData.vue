<script setup lang="ts">
import { Upload } from '@element-plus/icons-vue'
import { computed, onBeforeUnmount, ref, shallowRef } from 'vue'
import { useAuthStore } from '@/stores/auth'
import type { ImportSource, MigrationProgress } from '@/data/importLegacy'

const auth = useAuthStore()
const visible = ref(false)
const changed = ref(false)
const legacyHost = ref('')
const mode = ref<'account' | 'backup'>('account')
const email = ref('')
const password = ref('')
const withKeys = ref(false)
const jsonFiles = shallowRef<File[]>([])
const vaultFiles = shallowRef<File[]>([])
const source = shallowRef<ImportSource>()
const tools = shallowRef<typeof import('@/data/importLegacy')>()
const confirmed = new Set<string>()
const checking = ref(false)
const running = ref(false)
const stopping = ref(false)
const error = ref('')
const progress = ref<MigrationProgress>()
const busy = computed(() => checking.value || running.value)
const total = computed(() => Object.values(source.value?.counts ?? {}).reduce((a, b) => a + b, 0))
const confirmedCount = computed(() => {
  const p = progress.value
  return p ? p.inserted + p.updated + p.skipped : 0
})
const complete = computed(() => !running.value && total.value > 0 &&
  total.value === confirmedCount.value && !progress.value?.errors.length)
const entries = computed(() => {
  const data = source.value
  const mod = tools.value
  if (!data || !mod) return []
  return (Object.keys(mod.labels) as Array<keyof typeof mod.labels>).map(table => ({
    table, label: mod.labels[table], count: data.counts[table], current: progress.value?.totals?.[table]
  }))
})

function chooseFiles(event: Event, kind: 'json' | 'vault') {
  const files = Array.from((event.target as HTMLInputElement).files ?? [])
  if (kind === 'json') jsonFiles.value = files
  else vaultFiles.value = files
  error.value = ''
}

function clearSource() {
  void source.value?.dispose?.()
  source.value = undefined
  confirmed.clear()
  progress.value = undefined
  error.value = password.value = ''
  jsonFiles.value = []
  vaultFiles.value = []
}

let mounted = true
onBeforeUnmount(() => {
  mounted = false
  stopping.value = true
  clearSource()
})

async function open() {
  visible.value = true
  try {
    const { legacyConfig } = await import('@/data/legacyConfig')
    legacyHost.value = new URL(legacyConfig.url).hostname
  } catch {
    error.value = '暂时无法载入原项目地址。可以改用本地备份。'
  }
}

function locationReload() { location.reload() }

function close() {
  clearSource()
  email.value = ''
  withKeys.value = false
  mode.value = 'account'
  if (changed.value) location.reload()
}

async function preview() {
  if (busy.value) return
  error.value = ''
  checking.value = true
  try {
    tools.value = await import('@/data/importLegacy')
    const pending = mode.value === 'account'
      ? tools.value.accountSource(email.value, password.value, withKeys.value)
      : import('@/data/importBackup').then(m => m.backupSource(jsonFiles.value, vaultFiles.value, withKeys.value))
    password.value = ''
    const result = await pending
    if (mounted) source.value = result
    else await result.dispose?.()
  } catch (e) {
    error.value = tools.value?.describeError(e) || '无法载入导入工具。请刷新后重试。'
  } finally {
    password.value = ''
    checking.value = false
  }
}

async function run() {
  if (busy.value || !tools.value || !source.value || !total.value) return
  running.value = true
  stopping.value = false
  error.value = ''
  progress.value ??= { inserted: 0, skipped: 0, updated: 0, blobs: 0, errors: [], current: '' }
  progress.value.totals = undefined
  try {
    await tools.value.transfer(source.value, withKeys.value, progress.value, confirmed, () => stopping.value)
  } catch (e) {
    error.value = tools.value.describeError(e)
  } finally {
    if (progress.value && progress.value.inserted + progress.value.updated) changed.value = true
    running.value = stopping.value = false
  }
}
</script>

<template>
  <div class="tb-card import-card">
    <div>
      <h3><el-icon><Upload /></el-icon>导入原有数据</h3>
      <p>从原 Supabase 账号或本地备份复制内容，原数据会保留。</p>
    </div>
    <el-button type="primary" plain @click="open">导入数据</el-button>

    <el-dialog
      v-model="visible" title="导入原有数据" width="min(540px, 94vw)" top="6vh"
      :show-close="!busy" :close-on-click-modal="false" :close-on-press-escape="!busy"
      append-to-body destroy-on-close @closed="close"
    >
      <div class="panel">
        <p>导入到当前工具箱 <strong>{{ auth.user?.email || '当前账号' }}</strong></p>
        <template v-if="!source">
          <el-radio-group v-model="mode" :disabled="busy" aria-label="数据来源" @change="clearSource">
            <el-radio-button value="account">原账号登录</el-radio-button>
            <el-radio-button value="backup">本地备份</el-radio-button>
          </el-radio-group>
          <template v-if="mode === 'account'">
            <p>请使用原工具箱的邮箱和密码。密码仅发往原项目{{ legacyHost ? '（' + legacyHost + '）' : '' }}，本站不会保存。预览时只核对各表的记录数。</p>
            <el-input v-model="email" placeholder="原工具箱邮箱" type="email" aria-label="原工具箱邮箱" autocomplete="off" :disabled="busy" />
            <el-input
              v-model="password" placeholder="原工具箱密码" type="password" show-password
              aria-label="原工具箱密码" autocomplete="off" :disabled="busy"
              @keyup.enter="legacyHost && email.trim() && password && preview()"
            />
          </template>
          <template v-else>
            <p>选择同一账号的 JSON 表文件，保留原始 user_id。可多选，也可使用以表名为键、行数组为值的合并文件。</p>
            <details>
              <summary>支持的表名和目录结构</summary>
              <p>单表文件以表名加 .json 命名，也支持 _rows.json 后缀。可用表名为 tools、knowledge_items、notes、vault_files、api_configs、image_records。</p>
              <p>文件和附件请保留 vault 下的账号 ID 目录及其中的原始路径。只上传所选记录关联的文件。</p>
            </details>
            <label>数据表（JSON）<input type="file" accept=".json" multiple :disabled="busy" @change="chooseFiles($event, 'json')" /></label>
            <label>宝库和附件（如有）<input type="file" webkitdirectory multiple :disabled="busy" @change="chooseFiles($event, 'vault')" /></label>
          </template>
          <div>
            <el-checkbox v-model="withKeys" :disabled="busy">同时导入 AI 服务的 API 密钥</el-checkbox>
            <p>默认只复制服务商、接口和模型等配置。勾选后，密钥也会保存到本站当前账号。</p>
          </div>
        </template>

        <template v-else>
          <p v-if="!progress"><template v-if="mode === 'account'">来源 {{ email.trim() }} · </template>共 {{ total }} 条记录。{{ withKeys ? '包含 API 密钥。' : '不含 API 密钥。' }}未提供的表会跳过。同一编号的记录不会重复添加。</p>
          <p v-if="progress" role="status">
            <strong>{{ running ? '正在导入' : complete ? '导入完成' : '部分记录尚未导入' }}</strong>
            · 已确认 {{ confirmedCount }} / {{ total }} 条
          </p>
          <template v-if="progress">
            <el-progress :percentage="total ? Math.floor(100 * confirmedCount / total) : 0" :show-text="false" />
            <p v-if="running">{{ progress.current }}。请保持页面打开。</p>
            <p>新增 {{ progress.inserted }} 条，更新 {{ progress.updated }} 条，跳过 {{ progress.skipped }} 条。已核对 {{ progress.blobs }} 个文件。</p>
          </template>
          <table>
            <thead>
              <tr><th>内容</th><th>原记录</th><th v-if="progress?.totals">本站累计</th></tr>
            </thead>
            <tbody>
              <tr v-for="entry in entries" :key="entry.table">
                <td>{{ entry.label }}</td><td>{{ entry.count ?? '未提供' }}</td>
                <td v-if="progress?.totals">{{ entry.current ?? '—' }}</td>
              </tr>
            </tbody>
          </table>
          <p v-if="progress?.warning">{{ progress.warning }}</p>
          <div v-if="progress?.errors.length" role="alert" class="errors">
            <strong>遇到 {{ progress.errors.length }} 个问题</strong>
            <p v-for="(message, index) in progress.errors" :key="index">{{ message }}</p>
          </div>
        </template>
        <p v-if="error" class="errors" role="alert">{{ error }}</p>
      </div>
      <template #footer>
        <div class="actions">
          <el-button v-if="running" :disabled="stopping" @click="stopping = true">{{ stopping ? '正在停止' : '停止导入' }}</el-button>
          <template v-else-if="!source">
            <el-button :disabled="checking" @click="visible = false">取消</el-button>
            <el-button
              type="primary" :loading="checking"
              :disabled="mode === 'account' ? !legacyHost || !email.trim() || !password : !jsonFiles.length" @click="preview"
            >预览数据</el-button>
          </template>
          <el-button v-else-if="complete" type="primary" @click="locationReload">刷新工具箱</el-button>
          <template v-else>
            <el-button @click="clearSource">重新选择</el-button>
            <el-button type="primary" :disabled="!total" @click="run">{{ progress ? '重试未完成项' : '开始导入' }}</el-button>
          </template>
        </div>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.import-card, .actions {
  display: flex;
  align-items: center;
  gap: var(--tb-space-3);
  flex-wrap: wrap;
  justify-content: space-between;
}
.import-card h3 {
  font-size: var(--tb-font-lg);
  margin-bottom: var(--tb-space-2);
}
.import-card p, .panel p { color: var(--tb-text-2); line-height: 1.65; }
.panel {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--tb-space-3);
  max-height: 64dvh;
  overflow: auto;
  overflow-wrap: anywhere;
}
.panel summary { cursor: pointer; color: var(--tb-primary); }
.panel input[type="file"] { display: block; max-width: 100%; margin-top: var(--tb-space-2); }
.panel input::file-selector-button {
  background: var(--tb-primary-bg); color: var(--tb-primary-dark);
  border: none; border-radius: var(--tb-radius-sm); cursor: pointer;
  padding: var(--tb-space-2) var(--tb-space-3);
}
table { border-collapse: collapse; font-variant-numeric: tabular-nums; }
th, td { padding: var(--tb-space-2); border-bottom: 1px solid var(--tb-border-light); text-align: right; }
th:first-child, td:first-child { text-align: left; }
th { background: var(--tb-bg-2); }
.panel .errors, .panel .errors p { color: #aa3127; }
.errors { max-height: 10rem; overflow: auto; }
.actions { justify-content: flex-end; }
.actions .el-button { margin-left: 0; }
</style>
