<script setup lang="ts">
import { reactive, ref } from 'vue'
import { useRouter } from 'vue-router'
import { ElMessage } from 'element-plus'
import { User, Lock, Box } from '@element-plus/icons-vue'
import { useAuthStore } from '@/stores/auth'
import { useToolsStore } from '@/stores/tools'

const router = useRouter()
const auth = useAuthStore()
const tools = useToolsStore()

const tab = ref<'login' | 'register'>('login')
const loading = ref(false)
const form = reactive({ email: '', password: '', confirm: '' })
const formRef = ref()

const rules = {
  email: [
    { required: true, message: '请输入邮箱', trigger: 'blur' },
    { type: 'email', message: '邮箱格式不正确', trigger: 'blur' }
  ],
  password: [
    { required: true, message: '请输入密码', trigger: 'blur' },
    { min: 6, message: '密码至少 6 位', trigger: 'blur' }
  ],
  confirm: [
    {
      validator: (_r: unknown, v: string, cb: (e?: Error) => void) => {
        if (tab.value === 'register' && v !== form.password) cb(new Error('两次输入的密码不一致'))
        else cb()
      },
      trigger: 'blur'
    }
  ]
}

async function submit(): Promise<void> {
  await formRef.value?.validate().catch(() => Promise.reject())
  loading.value = true
  try {
    if (tab.value === 'login') {
      await auth.signIn(form.email, form.password)
      ElMessage.success('登录成功')
    } else {
      await auth.signUp(form.email, form.password)
      ElMessage.success('注册成功，已自动登录')
    }
    await tools.load()
    router.push({ path: `/tool/${tools.firstToolId}` })
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : '操作失败')
  } finally {
    loading.value = false
  }
}
</script>

<template>
  <div class="login-page">
    <div class="login-brand">
      <div class="brand-inner">
        <div class="brand-logo">
          <el-icon :size="40"><Box /></el-icon>
        </div>
        <h1>我的工具箱</h1>
        <p class="slogan">知识库 · AI 图片制作<br />你的专属效率工具集合</p>
        <ul class="brand-features">
          <li>📚 知识库：常用网站一键直达</li>
          <li>🎨 图片制作：照片秒变艺术风格</li>
          <li>☰ 长按侧边栏可调整工具顺序</li>
        </ul>
      </div>
    </div>

    <div class="login-form-side">
      <div class="login-card">
        <div class="login-mode-tag">
          <el-tag type="success" size="small" effect="plain">☁️ 云端账号 · 换设备登录数据随行</el-tag>
        </div>
        <el-tabs v-model="tab" class="login-tabs">
          <el-tab-pane label="登录" name="login" />
          <el-tab-pane label="注册" name="register" />
        </el-tabs>

        <el-form ref="formRef" :model="form" :rules="rules" label-position="top" size="large" @keyup.enter="submit">
          <el-form-item label="邮箱" prop="email">
            <el-input v-model="form.email" placeholder="you@example.com" :prefix-icon="User" autocomplete="username" />
          </el-form-item>
          <el-form-item label="密码" prop="password">
            <el-input
              v-model="form.password"
              type="password"
              placeholder="至少 6 位"
              :prefix-icon="Lock"
              show-password
              :autocomplete="tab === 'login' ? 'current-password' : 'new-password'"
            />
          </el-form-item>
          <el-form-item v-if="tab === 'register'" label="确认密码" prop="confirm">
            <el-input v-model="form.confirm" type="password" placeholder="再次输入密码" :prefix-icon="Lock" show-password />
          </el-form-item>
          <el-button type="primary" class="login-btn" :loading="loading" @click="submit">
            {{ tab === 'login' ? '登 录' : '创建账号' }}
          </el-button>
        </el-form>

        <p v-if="auth.initError" class="local-tip">
          云端未就绪：{{ auth.initError }}
        </p>
      </div>
    </div>
  </div>
</template>

<style scoped>
.login-page {
  display: flex;
  min-height: 100%;
}

.login-brand {
  flex: 1.1;
  background: linear-gradient(135deg, var(--tb-bg-sidebar) 0%, var(--tb-primary-dark) 60%, var(--tb-primary) 100%);
  display: flex;
  align-items: center;
  justify-content: center;
  color: #fff;
  padding: var(--tb-space-6);
}

.brand-inner {
  max-width: 420px;
}

.brand-logo {
  width: 72px;
  height: 72px;
  border-radius: var(--tb-radius-lg);
  background: rgba(255, 255, 255, 0.14);
  display: flex;
  align-items: center;
  justify-content: center;
  margin-bottom: var(--tb-space-5);
}

.login-brand h1 {
  font-size: var(--tb-font-xxl);
  font-weight: 700;
  letter-spacing: 2px;
}

.slogan {
  margin-top: var(--tb-space-3);
  font-size: var(--tb-font-lg);
  line-height: 1.7;
  opacity: 0.85;
}

.brand-features {
  margin-top: var(--tb-space-6);
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: var(--tb-space-3);
  font-size: var(--tb-font-md);
  opacity: 0.9;
}

.login-form-side {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: var(--tb-space-5);
  background: var(--tb-bg-2);
}

.login-card {
  width: 100%;
  max-width: 400px;
  background: var(--tb-bg-1);
  border-radius: var(--tb-radius-lg);
  box-shadow: var(--tb-shadow-pop);
  padding: var(--tb-space-6) var(--tb-space-5);
}

.login-mode-tag {
  text-align: center;
  margin-bottom: var(--tb-space-2);
}

.login-tabs :deep(.el-tabs__nav) {
  width: 100%;
}

.login-tabs :deep(.el-tabs__item) {
  width: 50%;
  text-align: center;
  font-size: var(--tb-font-lg);
}

.login-btn {
  width: 100%;
  margin-top: var(--tb-space-2);
  height: 44px;
  font-size: var(--tb-font-lg);
}

.local-tip {
  margin-top: var(--tb-space-4);
  font-size: var(--tb-font-xs);
  color: var(--tb-text-3);
  line-height: 1.6;
}

@media (max-width: 768px) {
  .login-brand {
    display: none;
  }
}
</style>
