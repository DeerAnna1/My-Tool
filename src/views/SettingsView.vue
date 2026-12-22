<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import AccountSecurity from '@/components/AccountSecurity.vue'
import ImportData from '@/components/ImportData.vue'
import { useAuthStore } from '@/stores/auth'
import { getRepository } from '@/data/repository'
import type { ApiConfig } from '@/data/types'
import { testApiConfig } from '@/utils/aiImage'
import { uid } from '@/utils/image'
import { resolveIcon } from '@/utils/iconMap'

const auth = useAuthStore()

/* ---------- API 密钥管理 ---------- */
const apiConfigs = ref<ApiConfig[]>([])
const apiLoading = ref(false)
const apiDialog = reactive({
  visible: false,
  editingId: '',
  provider: 'openai' as ApiConfig['provider'],
  name: '',
  api_key: '',
  base_url: '',
  model: ''
})
const testing = ref(false)

const PROVIDER_PRESETS: Record<string, { name: string; base_url: string; model: string; hint: string }> = {
  openai: { name: 'OpenAI 官方', base_url: 'https://api.openai.com/v1', model: 'gpt-image-1', hint: 'platform.openai.com 申请密钥' },
  stability: { name: 'Stability AI', base_url: 'https://api.stability.ai', model: '', hint: '平台自带风格迁移接口' },
  custom: { name: '自定义 / 兼容接口', base_url: '', model: '', hint: '如硅基流动等 OpenAI 兼容网关' }
}

function onProviderChange(): void {
  const preset = PROVIDER_PRESETS[apiDialog.provider]
  apiDialog.name = preset.name
  apiDialog.base_url = preset.base_url
  apiDialog.model = preset.model
}

async function loadApis(): Promise<void> {
  apiLoading.value = true
  try {
    const repo = await getRepository()
    apiConfigs.value = await repo.getApiConfigs()
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : '读取 API 配置失败')
  } finally {
    apiLoading.value = false
  }
}

function openApiAdd(): void {
  apiDialog.visible = true
  apiDialog.editingId = ''
  apiDialog.provider = 'openai'
  apiDialog.name = PROVIDER_PRESETS.openai.name
  apiDialog.api_key = ''
  apiDialog.base_url = PROVIDER_PRESETS.openai.base_url
  apiDialog.model = PROVIDER_PRESETS.openai.model
}

function openApiEdit(c: ApiConfig): void {
  apiDialog.visible = true
  apiDialog.editingId = c.id
  apiDialog.provider = c.provider
  apiDialog.name = c.name
  apiDialog.api_key = c.api_key
  apiDialog.base_url = c.base_url
  apiDialog.model = c.model
}

async function saveApi(): Promise<void> {
  if (!apiDialog.name.trim()) {
    ElMessage.warning('请填写名称')
    return
  }
  if (!apiDialog.api_key.trim()) {
    ElMessage.warning('请填写 API 密钥')
    return
  }
  try {
    const repo = await getRepository()
    const config: ApiConfig = {
      id: apiDialog.editingId || uid(),
      provider: apiDialog.provider,
      name: apiDialog.name.trim(),
      api_key: apiDialog.api_key.trim(),
      base_url: apiDialog.base_url.trim(),
      model: apiDialog.model.trim(),
      created_at: new Date().toISOString()
    }
    await repo.upsertApiConfig(config)
    apiDialog.visible = false
    await loadApis()
    ElMessage.success('已保存')
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : '保存失败')
  }
}

async function removeApi(c: ApiConfig): Promise<void> {
  try {
    await ElMessageBox.confirm(`确定删除「${c.name}」的密钥配置吗？`, '删除确认', { type: 'warning' })
  } catch {
    return
  }
  try {
    const repo = await getRepository()
    await repo.deleteApiConfig(c.id)
    await loadApis()
    ElMessage.success('已删除')
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : '删除失败')
  }
}

async function testApi(c: ApiConfig): Promise<void> {
  testing.value = true
  try {
    const msg = await testApiConfig(c)
    ElMessage.success(msg)
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : '测试失败')
  } finally {
    testing.value = false
  }
}

const summary = ref<{ knowledge_items: number; notes: number; vault_files: number; image_records: number }>()
onMounted(async () => {
  void loadApis()
  try {
    const res = await fetch('/api/import/status', {cache: 'no-store', credentials: 'same-origin', redirect: 'error'})
    if (res.ok) summary.value = await res.json()
  } catch { /* 加载统计失败时仍然可以使用设置 */ }
})
</script>

<template>
  <div class="settings tb-tool-layout">
    <div class="tb-page-title">⚙️ 设置</div>

    <div class="settings-scroll">
      <!-- 数据概览 -->
      <div class="tb-card">
        <div class="card-title">云端数据</div>
        <el-descriptions :column="1" border size="small">
          <el-descriptions-item label="存储位置">
            <el-tag type="success">ChatGPT Sites</el-tag>
          </el-descriptions-item>
          <el-descriptions-item label="登录邮箱">{{ auth.user?.email }}</el-descriptions-item>
          <el-descriptions-item v-if="summary" label="当前数据">
            {{ summary.knowledge_items }} 个网址 · {{ summary.notes }} 条备忘录 · {{ summary.vault_files }} 个文件 · {{ summary.image_records }} 条图片历史
          </el-descriptions-item>
          <el-descriptions-item label="数据说明">
            记录和文件保存在 ChatGPT Sites 云端。换设备时，用同一邮箱和工具箱密码登录即可，无需登录 ChatGPT。
          </el-descriptions-item>
        </el-descriptions>
      </div>

      <AccountSecurity />
      <ImportData />

      <!-- AI API 密钥管理 -->
      <div class="tb-card">
        <div class="card-title-row">
          <div class="card-title">AI API 密钥管理（图片生成用）</div>
          <el-button type="primary" size="small" :icon="resolveIcon('Plus')" @click="openApiAdd">新增密钥</el-button>
        </div>
        <p class="api-tip">密钥在云端加密保存。测试连接或生成图片时，浏览器会将密钥发送给你配置的服务商，请确认接口地址可信。</p>
        <div v-loading="apiLoading">
          <div v-for="c in apiConfigs" :key="c.id" class="api-row">
            <div class="api-info">
              <div class="api-name">
                {{ c.name }}
                <el-tag size="small" effect="plain">{{ c.provider }}</el-tag>
              </div>
              <div class="api-meta tb-ellipsis">{{ c.base_url || '（默认端点）' }}{{ c.model ? ' · ' + c.model : '' }} · {{ c.api_key ? '密钥 ****' + c.api_key.slice(-4) : '待补充密钥' }}</div>
            </div>
            <div class="api-actions">
              <el-button size="small" plain :loading="testing" :disabled="!c.api_key" @click="testApi(c)">
                <el-icon style="margin-right: 4px"><component :is="resolveIcon('Connection')" /></el-icon>
                测试
              </el-button>
              <el-button size="small" plain @click="openApiEdit(c)">编辑</el-button>
              <el-button size="small" plain type="danger" @click="removeApi(c)">删除</el-button>
            </div>
          </div>
          <el-empty v-if="!apiLoading && apiConfigs.length === 0" description="如需使用 AI 风格，请添加密钥。本地特效可直接使用。" :image-size="70" />
        </div>
      </div>
    </div>

    <!-- API 密钥编辑对话框 -->
    <el-dialog v-model="apiDialog.visible" :title="apiDialog.editingId ? '编辑密钥' : '新增密钥'" width="min(480px, 94vw)">
      <el-form label-position="top">
        <el-form-item label="服务商">
          <el-radio-group v-model="apiDialog.provider" @change="onProviderChange">
            <el-radio-button value="openai">OpenAI</el-radio-button>
            <el-radio-button value="stability">Stability AI</el-radio-button>
            <el-radio-button value="custom">自定义</el-radio-button>
          </el-radio-group>
        </el-form-item>
        <el-form-item label="名称">
          <el-input v-model="apiDialog.name" placeholder="给这个配置起个名字" maxlength="20" />
        </el-form-item>
        <el-form-item label="API 密钥" required>
          <el-input v-model="apiDialog.api_key" placeholder="sk-..." show-password />
        </el-form-item>
        <el-form-item :label="apiDialog.provider === 'stability' ? 'Base URL（默认官方）' : 'Base URL（OpenAI 兼容端点）'">
          <el-input v-model="apiDialog.base_url" :placeholder="PROVIDER_PRESETS[apiDialog.provider].base_url || 'https://api.example.com/v1'" />
        </el-form-item>
        <el-form-item v-if="apiDialog.provider !== 'stability'" label="模型">
          <el-input v-model="apiDialog.model" placeholder="gpt-image-1 / dall-e-2 / 其他兼容模型" />
        </el-form-item>
        <div class="provider-hint">💡 {{ PROVIDER_PRESETS[apiDialog.provider].hint }}</div>
      </el-form>
      <template #footer>
        <el-button @click="apiDialog.visible = false">取消</el-button>
        <el-button type="primary" @click="saveApi">保存</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.settings {
  max-width: 860px;
  margin: 0 auto;
}

.settings-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: var(--tb-space-4);
}

.settings-scroll > :deep(.tb-card) {
  flex-shrink: 0;
  overflow-wrap: anywhere;
}

.settings-scroll :deep(.el-descriptions__label) {
  width: 92px;
  white-space: nowrap;
}

.card-title {
  font-size: var(--tb-font-lg);
  font-weight: 600;
  margin-bottom: var(--tb-space-3);
}

.card-title-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: var(--tb-space-3);
}

.card-title-row .card-title {
  margin-bottom: 0;
}

.api-tip {
  margin-bottom: var(--tb-space-3);
  color: var(--tb-text-2);
  line-height: 1.65;
}

.api-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--tb-space-3);
  padding: var(--tb-space-3);
  border: 1px solid var(--tb-border-light);
  border-radius: var(--tb-radius-md);
  margin-bottom: var(--tb-space-2);
  flex-wrap: wrap;
}

.api-info {
  min-width: 0;
  flex: 1;
}

.api-name {
  font-weight: 600;
  display: flex;
  align-items: center;
  gap: var(--tb-space-2);
}

.api-meta {
  margin-top: var(--tb-space-1);
  font-size: var(--tb-font-xs);
  color: var(--tb-text-3);
  max-width: 460px;
}

.api-actions {
  display: flex;
  gap: var(--tb-space-2);
  flex-shrink: 0;
}

.provider-hint {
  font-size: var(--tb-font-xs);
  color: var(--tb-text-3);
}

@media (max-width: 768px) {
  .settings-scroll > :deep(.tb-card) {
    padding: var(--tb-space-4);
  }

  .card-title-row {
    gap: var(--tb-space-2);
    flex-wrap: wrap;
  }

  .api-actions {
    width: 100%;
    justify-content: flex-end;
  }
}
</style>
