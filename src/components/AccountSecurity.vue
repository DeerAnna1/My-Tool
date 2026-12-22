<script setup lang="ts">
import { Lock } from '@element-plus/icons-vue'
import { onBeforeUnmount, ref } from 'vue'
import { ElMessage } from 'element-plus'
import { changePassword, createRecoveryCode, signOut } from '@/data/account'
import { useAuthStore } from '@/stores/auth'

const auth = useAuthStore()
const visible = ref(false)
const mode = ref<'password' | 'recovery'>('password')
const current = ref('')
const password = ref('')
const repeated = ref('')
const code = ref('')
const error = ref('')
const busy = ref(false)
const changed = ref(false)

function clear() {
  current.value = password.value = repeated.value = code.value = error.value = ''
}

onBeforeUnmount(clear)

function open(action: 'password' | 'recovery') {
  clear()
  mode.value = action
  visible.value = true
}

async function submit() {
  if (busy.value || code.value || changed.value) return
  error.value = ''
  if (!current.value) {
    error.value = '请输入当前密码'
    return
  }
  if (mode.value === 'password') {
    const length = [...password.value].length
    if (length < 12 || length > 128) error.value = '新密码需包含 12 至 128 个字符'
    else if (password.value === current.value) error.value = '请设置与当前密码不同的新密码'
    else if (password.value !== repeated.value) error.value = '两次输入的新密码不一致'
    if (error.value) return
  }

  busy.value = true
  try {
    if (mode.value === 'recovery') {
      code.value = await createRecoveryCode(current.value)
    } else {
      await changePassword(current.value, password.value)
      changed.value = true
      window.setTimeout(() => {
        location.replace('/#/login')
        location.reload()
      }, 1800)
    }
  } catch (e) {
    error.value = e instanceof Error ? e.message : '操作失败，请稍后重试'
  } finally {
    current.value = password.value = repeated.value = ''
    busy.value = false
  }
}

async function copyCode() {
  try {
    await navigator.clipboard.writeText(code.value)
    ElMessage.success('恢复码已复制，请妥善保管')
  } catch {
    ElMessage.warning('请选中恢复码手动复制')
  }
}
</script>

<template>
  <section class="tb-card security">
    <div class="row">
      <h3><el-icon><Lock /></el-icon>账号安全</h3>
      <el-button type="danger" plain size="small" @click="signOut()">退出登录</el-button>
    </div>
    <p>忘记密码时，可使用一次性恢复码重设密码。建议提前生成并保存到密码管理器。</p>
    <div class="row actions">
      <el-button plain @click="open('password')">修改密码</el-button>
      <el-button type="primary" plain @click="open('recovery')">生成恢复码</el-button>
    </div>

    <el-dialog
      v-model="visible" :title="mode === 'password' ? '修改密码' : '一次性恢复码'"
      width="min(420px, 94vw)" top="8vh" append-to-body destroy-on-close
      :close-on-click-modal="false" :close-on-press-escape="!busy && !code && !changed"
      :show-close="!busy && !code && !changed" @closed="clear"
    >
      <p v-if="changed" role="status">密码已修改，所有设备均已退出。正在返回登录页…</p>
      <div v-else-if="code" class="panel">
        <p role="status">恢复码仅显示这一次。请妥善保存，不要分享给任何人。</p>
        <code dir="ltr">{{ code }}</code>
        <div class="row actions">
          <el-button @click="copyCode">复制恢复码</el-button>
          <el-button type="primary" @click="visible = false">我已保存</el-button>
        </div>
      </div>
      <form v-else class="panel" method="post" @submit.prevent="submit">
        <p v-if="mode === 'password'">修改后，所有设备都将退出登录，原恢复码也会失效。重新登录后请生成新的恢复码。</p>
        <p v-else>生成新恢复码后，原恢复码将立即失效。每个恢复码只能使用一次。</p>
        <input type="email" name="username" autocomplete="username" :value="auth.user?.email" hidden readonly />
        <label for="security-current">当前密码</label>
        <el-input id="security-current" v-model="current" type="password" show-password autocomplete="current-password" :disabled="busy" />
        <template v-if="mode === 'password'">
          <label for="security-new">新密码</label>
          <el-input id="security-new" v-model="password" placeholder="12 至 128 个字符" type="password" show-password autocomplete="new-password" :disabled="busy" />
          <label for="security-repeat">确认新密码</label>
          <el-input id="security-repeat" v-model="repeated" type="password" show-password autocomplete="new-password" :disabled="busy" />
        </template>
        <p v-if="error" class="error" role="alert">{{ error }}</p>
        <div class="row actions">
          <el-button native-type="button" :disabled="busy" @click="visible = false">取消</el-button>
          <el-button type="primary" native-type="submit" :loading="busy">{{ mode === 'password' ? '确认修改' : '生成新恢复码' }}</el-button>
        </div>
      </form>
    </el-dialog>
  </section>
</template>

<style scoped>
.security, .panel {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--tb-space-3);
}
.security h3 { font-size: var(--tb-font-lg); }
.security p, .panel p { color: var(--tb-text-2); line-height: 1.65; }
.row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: var(--tb-space-2);
}
.actions { justify-content: flex-start; }
.actions .el-button { margin-left: 0; }
.panel .actions { justify-content: flex-end; margin-top: var(--tb-space-2); }
.panel label { margin-bottom: calc(-1 * var(--tb-space-1)); }
.panel :deep(.el-input__inner) { font-size: var(--tb-font-lg); height: 40px; }
.panel .error { color: #aa3127; }
.panel code {
  user-select: all;
  -webkit-user-select: all;
  padding: var(--tb-space-3);
  border-radius: var(--tb-radius-md);
  background: var(--tb-primary-bg);
  color: var(--tb-primary-dark);
  font-size: var(--tb-font-lg);
  line-height: 1.65;
  overflow-wrap: anywhere;
}
</style>
