<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Lock, Message, Key } from '@element-plus/icons-vue'
import { useAuthStore } from '@/stores/auth'
import { enter, options, recover, type AccountOptions, type EntryMode } from '@/data/account'

const auth = useAuthStore()
const route = useRoute()
const router = useRouter()
const mode = ref<EntryMode>('login')
const settings = ref<AccountOptions>({setup:false, linked:false, registration:false})
const email = ref('')
const oldPassword = ref('')
const password = ref('')
const repeat = ref('')
const code = ref('')
const busy = ref(false)
const warning = ref('')
const notice = ref('')
const unavailable = ref(false)
const title = computed(() => ({
  login: '登录工具箱', register: '创建账号', activate: '激活原账号', recover: '重设密码'
})[mode.value])
const submitText = computed(() => ({
  login: '登录', register: '注册并登录', activate: '激活并登录', recover: '确认重设密码'
})[mode.value])
const needProof = computed(() => mode.value === 'activate' && !settings.value.linked)

function clear() {
  oldPassword.value = password.value = repeat.value = code.value = ''
}
function switchTo(next: EntryMode) {
  clear()
  warning.value = notice.value = auth.initError = ''
  mode.value = next
  if (next === 'activate' && settings.value.email) email.value = settings.value.email
}

async function load() {
  unavailable.value = false
  try {
    settings.value = await options()
    if (settings.value.setup && (route.query.setup === '1' || settings.value.linked)) switchTo('activate')
  } catch {
    unavailable.value = true
  }
}
onMounted(load)

async function submit() {
  if (busy.value) return
  warning.value = notice.value = auth.initError = ''
  if (mode.value !== 'login') {
    const n = [...password.value].length
    if (n < 12 || n > 128 || !password.value.trim()) warning.value = '新密码需为 12 至 128 个字符'
    else if (password.value !== repeat.value) warning.value = '两次输入的新密码不一致'
    else if (needProof.value && password.value === oldPassword.value) warning.value = '请为新工具箱设置不同于原密码的密码'
    if (warning.value) return
  }
  busy.value = true
  try {
    if (mode.value === 'recover') {
      await recover(email.value.trim(),code.value,password.value)
      switchTo('login')
      notice.value = '密码已重设，原恢复码已失效。请用新密码登录。'
      return
    }
    const user = await enter(mode.value, email.value.trim(), password.value, needProof.value ? oldPassword.value : undefined)
    clear()
    if (mode.value === 'activate') settings.value.setup = false
    await auth.init(true)
    if (!auth.user || auth.user.id !== user.id) throw new Error('账号验证成功，但登录状态未保存。请允许本站使用 Cookie，再用新密码登录。')
    await router.replace('/')
  } catch (e) {
    warning.value = e instanceof Error ? e.message : '操作未完成，请重试'
    if (mode.value === 'login') password.value = ''
    if (mode.value === 'activate' && !settings.value.setup) mode.value = 'login'
  } finally { busy.value = false }
}
</script>

<template>
  <main class="entry">
    <aside class="blueprint">
      <div class="brand"><img src="/favicon.svg" alt="" width="42" height="42" />我的工具箱</div>
      <div class="showcase">
        <img class="illustration" src="/toolbox.svg" alt="" />
        <p>知识库<span/>备忘录<span/>宝库<span/>图片制作</p>
      </div>
    </aside>
    <section class="form-side">
      <form class="account-form" method="post" @submit.prevent="submit">
        <h1>{{ title }}</h1>
        <p v-if="mode === 'login'" class="sub">使用邮箱和工具箱密码登录。</p>
        <p v-else-if="mode === 'activate' && needProof" class="sub">用原工具箱主账号验证一次，再设置新密码。原密码仅发往原 Supabase 项目。</p>
        <p v-else-if="mode === 'activate'" class="sub">已确认原账号归属。请设置独立登录邮箱和密码，保留已有数据。</p>
        <p v-else-if="mode === 'recover'" class="sub">输入在「设置」中保存的一次性恢复码。重设后，所有设备将退出登录。</p>
        <p v-else class="sub">新账号拥有独立的工具箱。请使用自己的邮箱并妥善保存密码。</p>
        <div class="field">
          <label for="entry-email">{{ needProof ? '原工具箱邮箱' : '邮箱' }}</label>
          <el-input id="entry-email" name="username" v-model="email" type="email" :prefix-icon="Message" maxlength="254"
            autocomplete="username" autocapitalize="off" placeholder="请输入邮箱" required :disabled="busy" />
        </div>
        <div v-if="needProof" class="field">
          <label for="original">原工具箱密码</label>
          <el-input id="original" v-model="oldPassword" type="password" show-password :prefix-icon="Lock"
            autocomplete="current-password" placeholder="仅用于首次验证" required :disabled="busy" />
        </div>
        <div v-if="mode === 'recover'" class="field">
          <label for="recovery">一次性恢复码</label>
          <el-input id="recovery" v-model="code" :prefix-icon="Key" autocomplete="off" maxlength="80"
            type="password" show-password placeholder="粘贴已保存的恢复码" required :disabled="busy" />
        </div>
        <div class="field">
          <div class="between">
            <label for="entry-password">{{ mode === 'login' ? '密码' : '新密码' }}</label>
            <button type="button" class="text-btn" v-if="mode === 'login'" @click="switchTo('recover')" :disabled="busy">忘记密码？</button>
          </div>
          <el-input id="entry-password" :key="mode" name="password" v-model="password" type="password" :prefix-icon="Lock"
            show-password :autocomplete="mode === 'login' ? 'current-password' : 'new-password'"
            :placeholder="mode === 'login' ? '请输入密码' : '12 至 128 个字符'" required :disabled="busy" />
        </div>
        <div v-if="mode !== 'login'" class="field">
          <label for="entry-repeat">确认新密码</label>
          <el-input id="entry-repeat" v-model="repeat" type="password" show-password :prefix-icon="Lock"
            placeholder="再次输入新密码" autocomplete="new-password" required :disabled="busy" />
        </div>
        <p class="error" role="alert" v-if="warning || auth.initError">{{ warning || auth.initError }}</p>
        <p class="notice" role="status" v-else-if="notice">{{ notice }}</p>
        <el-button type="primary" class="primary" :loading="busy" native-type="submit">{{ submitText }}</el-button>
        <div v-if="mode !== 'login'" class="extra"><button type="button" class="text-btn" :disabled="busy" @click="switchTo('login')">返回登录</button></div>
        <template v-else>
          <div class="extra" v-if="settings.setup">
            <span>首次使用迁移后的工具箱？</span>
            <button type="button" class="text-btn" :disabled="busy" @click="switchTo('activate')">激活原账号</button>
          </div>
          <div class="extra" v-if="settings.registration">
            <span>还没有账号？</span><button type="button" class="text-btn" :disabled="busy" @click="switchTo('register')">注册账号</button>
          </div>
          <div class="extra" v-if="unavailable">
            <span>暂时无法获取账号选项</span><button type="button" class="text-btn" :disabled="busy" @click="load">重试</button>
          </div>
        </template>
      </form>
    </section>
  </main>
</template>

<style scoped>
.entry { min-height:100%; display:grid; grid-template-columns: minmax(0, 1fr) minmax(460px, 1.08fr); background:var(--tb-bg-1); }
.blueprint { position:relative; isolation:isolate; display:grid; align-items:center; background:radial-gradient(ellipse at 60% 48%, #2269ac, transparent 70%), linear-gradient(140deg,#102b50,#0f4678 68%,#103960); color:white; padding: 110px 5% 75px; }
.blueprint::before { content:""; position:absolute; inset:0; z-index:-1; background-image:linear-gradient(#c0e0ff0c 1px,transparent 1px),linear-gradient(90deg,#c0e0ff0c 1px,transparent 1px); background-size:40px 40px; }
.brand { display:flex; align-items:center; gap:12px; position:absolute; top:clamp(28px,5vh,58px); left:8%; font-size:22px; font-weight:650; letter-spacing:1px; }
.brand img { background:var(--tb-primary); border-radius:11px; box-shadow:inset 0 0 0 1px #ffffff42; }
.showcase { display:grid; place-items:center; }
.illustration { display:block; width:100%; max-width:540px; max-height:54vh; object-fit:contain; }
.showcase p { display:flex; align-items:center; justify-content:center; gap:1.05em; margin-top:clamp(14px,4vh,44px); font-size:clamp(14px,1.22vw,18px); font-weight:500; color:#e7f2ff; letter-spacing:1px; }
.showcase span { height:4px; width:4px; background:#9ac8ef; border-radius:50%; }
.form-side { padding:50px 38px; display:flex; justify-content:center; align-items:center; }
.account-form { width:100%; max-width:380px; font-size:var(--tb-font-lg); }
h1 { font-size:1.875rem; line-height:1.4; font-weight:650; letter-spacing:0.02em; }
.sub { margin:10px 0 30px; color:var(--tb-text-2); line-height:1.65; }
.field { display:grid; gap:9px; margin-top:20px; }
.between,.extra { display:flex; align-items:center; justify-content:space-between; }
label { font-size:15px; font-weight:550; }
.field :deep(.el-input__wrapper) { padding:2px 14px; border-radius:var(--tb-radius-md); }
.field :deep(.el-input__inner) { height:44px; font-size:16px; }
.field :deep(.el-input__inner::placeholder) { color:#747f8f; }
.field :deep(.el-input__prefix) { font-size:18px; color:#79899c; }
.primary { display:flex; width:100%; height:48px; margin-top:28px; border-radius:var(--tb-radius-md); font-size:16px; font-weight:600; }
.text-btn { appearance:none; padding:0; border:none; font:inherit; font-size:14px; font-weight:550; background:none; color:var(--tb-primary); cursor:pointer; }
.text-btn:hover { text-decoration:underline; }
.extra { margin-top:21px; justify-content:center; gap:5px; font-size:14px; color:var(--tb-text-2); flex-wrap:wrap; }
.error,.notice { margin-top:16px; font-size:14px; line-height:1.6; }
.error { color:#ad3231; }
.notice { color:#116b45; }
@media (max-width: 800px) {
  .entry { display:flex; flex-direction:column; }
  .blueprint { background:none; padding:26px 24px; color:var(--tb-primary-dark); }
  .blueprint::before, .showcase { display:none; }
  .brand { position:static; font-size:19px; gap:10px; }
  .brand img { height:36px; width:36px; border-radius:9px; }
  .form-side { flex:1; padding:24px 24px max(56px,12vh); }
  h1 { font-size:1.625rem; }
}
</style>
