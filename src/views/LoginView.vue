<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import PasswordField from '@/components/PasswordField.vue'
import { Message } from '@element-plus/icons-vue'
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
  login: '欢迎回来', register: '创建账号', activate: '激活原账号', recover: '重设密码'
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
  <main class="entry" :class="{ compact: mode !== 'login' }">
    <aside class="art-panel">
      <div class="brand"><img src="/mark.svg" alt="" width="42" height="42" />我的工具箱</div>
      <figure class="showcase">
        <img class="illustration" src="/toolbox-cat.webp" width="1402" height="1122" fetchpriority="high" alt="小猫从装满文具的工具箱里举起一支铅笔" />
        <figcaption>知识库<i/>备忘录<i/>宝库<i/>图片制作</figcaption>
      </figure>
    </aside>
    <section class="form-side">
      <form class="account-form" method="post" @submit.prevent="submit">
        <h1>
          {{ title }}
          <svg width="37" height="36" viewBox="0 0 37 36" aria-hidden="true">
            <path d="M5 18 9 4m5 19 14-13m-9 22 14-3" stroke="#f9b72a" stroke-width="5.6" stroke-linecap="round" fill="none"/>
          </svg>
        </h1>
        <p v-if="mode === 'login'" class="sub">使用邮箱和密码登录你的工具箱</p>
        <p v-else-if="mode === 'activate' && needProof" class="sub">用原工具箱主账号验证一次，再设置新密码。原密码仅发往原 Supabase 项目。</p>
        <p v-else-if="mode === 'activate'" class="sub">已确认原账号归属。请设置独立登录邮箱和密码，保留已有数据。</p>
        <p v-else-if="mode === 'recover'" class="sub">请输入在「设置」中保存的一次性恢复码。重设后，所有设备将退出登录。</p>
        <p v-else class="sub">新账号拥有独立的工具箱。请使用自己的邮箱并妥善保存密码。</p>
        <div class="field">
          <label for="entry-email">{{ needProof ? '原工具箱邮箱' : '邮箱' }}</label>
          <el-input id="entry-email" name="username" v-model="email" type="email" :prefix-icon="Message" maxlength="254"
            autocomplete="username" autocapitalize="off" placeholder="请输入邮箱地址" required :disabled="busy" />
        </div>
        <div v-if="needProof" class="field">
          <label for="original">原工具箱密码</label>
          <PasswordField id="original" v-model="oldPassword" autocomplete="current-password" placeholder="仅用于首次验证" :disabled="busy" />
        </div>
        <div v-if="mode === 'recover'" class="field">
          <label for="recovery">一次性恢复码</label>
          <PasswordField id="recovery" v-model="code" recovery autocomplete="off" maxlength="80"
            placeholder="粘贴已保存的恢复码" :disabled="busy" />
        </div>
        <div class="field">
          <div class="between">
            <label for="entry-password">{{ mode === 'login' ? '密码' : '新密码' }}</label>
            <button type="button" class="text-btn forgot" v-if="mode === 'login'" @click="switchTo('recover')" :disabled="busy">忘记密码？</button>
          </div>
          <PasswordField id="entry-password" :key="mode" name="password" v-model="password"
            :autocomplete="mode === 'login' ? 'current-password' : 'new-password'"
            :placeholder="mode === 'login' ? '请输入密码' : '12 至 128 个字符'" :disabled="busy" />
        </div>
        <div v-if="mode !== 'login'" class="field">
          <label for="entry-repeat">确认新密码</label>
          <PasswordField id="entry-repeat" v-model="repeat" autocomplete="new-password" placeholder="再次输入新密码" :disabled="busy" />
        </div>
        <p class="error" role="alert" v-if="warning || auth.initError">{{ warning || auth.initError }}</p>
        <p class="notice" role="status" v-else-if="notice">{{ notice }}</p>
        <el-button type="primary" class="primary" :loading="busy" native-type="submit">{{ submitText }}</el-button>
        <div v-if="mode !== 'login'" class="extra"><button type="button" class="text-btn" :disabled="busy" @click="switchTo('login')">返回登录</button></div>
        <template v-else>
          <div class="extra" v-if="settings.setup">
            <span>首次登录？</span>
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
.entry {
  min-height:100%; display:grid; grid-template-columns:minmax(0, 1fr) minmax(456px, 1fr);
  padding:clamp(16px,1.55vw,28px); background:#fffefa;
}
.art-panel {
  background:var(--tb-dots) 0 0 / 19px 19px, linear-gradient(155deg,#ffedac,#ffdf81 95%);
  border-radius:30px; position:relative; display:grid; grid-template-columns:minmax(0,1fr); place-items:center; padding:108px 5% 80px;
}
.brand {
  position:absolute; top:clamp(26px,4.2vh,48px); left:7%; display:flex; align-items:center;
  gap:10px; font-size:clamp(20px,1.65vw,25px); font-weight:750; letter-spacing:-.03em;
}
.showcase { width:100%; display:grid; grid-template-columns:minmax(0,1fr); justify-items:center; margin-top:5%; }
.illustration { display:block; width: min(84%, 570px); height:auto; max-height:50vh; object-fit:contain; }
figcaption { display:flex; align-items:center; gap:1.04em; font-weight:550; margin-top:clamp(22px,4vh,42px);
  font-size:clamp(14px,1.25vw,18px); letter-spacing:.03em; color:#4e3b18; }
figcaption i { background:#795817; width:4px; height:4px; border-radius:100%; }
.form-side { padding:48px clamp(36px,6vw,112px); display:grid; grid-template-columns:minmax(0,1fr); place-items:center; }
.account-form { width:100%; max-width:393px; min-width:0; }
h1 { display:inline-block; position:relative; font-size:clamp(2rem,2.7vw,2.5rem); line-height:1.35; letter-spacing:-.025em; font-weight:750; }
h1 svg { position:absolute; left:calc(100% + 6px); top:-10px; }
.sub { margin:13px 0 38px; color:var(--tb-text-2); line-height:1.7; font-size:var(--tb-font-lg); }
.field { display:grid; grid-template-columns:minmax(0,1fr); gap:10px; margin-top:24px; }
.between,.extra { display:flex; align-items:center; justify-content:space-between; }
label { font-size:var(--tb-font-md); font-weight:600; }
.field :deep(.el-input__wrapper) { padding:0 16px; border-radius:12px; min-height:52px; }
.field :deep(.el-input__inner) { height:50px; font-size:16px; color:var(--tb-text-1); }
.field :deep(.el-input__inner::placeholder) { color:#898981; font-size:15px; }
.field :deep(.el-input__prefix) { font-size:19px; color:#78786f; }
.field :deep(.el-input__prefix .el-input__icon) { margin-right:12px; }
.primary { display:flex; width:100%; height:53px; margin-top:34px; border-radius:12px; font-size:17px; font-weight:600;
  color:#fff; transition:box-shadow .16s,background .16s, transform .16s; }
.primary:hover { box-shadow:0 6px 15px #1d170e1a; transform:translateY(-1px); }
.primary:active { transform:translateY(0); }
.text-btn { appearance:none; padding:0; border:none; font:inherit; font-size:14px; font-weight:600; background:none; color:var(--tb-primary); cursor:pointer; }
.forgot { font-weight:500; margin-right:-.35em; }
.forgot:hover { text-decoration:underline; text-underline-offset:4px; }
.extra { margin-top:24px; justify-content:center; gap:6px; flex-wrap:wrap; color:var(--tb-text-2); font-size:14px; }
.extra .text-btn { background:linear-gradient(transparent 62%, #ffdf79 62%); padding-inline:2px; }
.extra .text-btn:hover { background:#ffdf79; }
.error,.notice { margin-top:16px; font-size:14px; line-height:1.6; }
.error { color:#ad3231; }
.notice { color:#116b45; }
.compact .sub { margin-bottom:24px; }
.compact .field { margin-top:16px; gap:7px; }
.compact .primary { margin-top:24px; }

@media (max-width: 930px) {
  figcaption { gap:.7em; }
  .form-side { padding-inline:38px; }
}
@media (max-width: 800px) {
  .entry { display:flex; flex-direction:column; padding:12px; }
  .brand { position:static; font-size:20px; gap:8px; }
  .brand img { height:34px; width:34px; }
  .art-panel { border-radius:20px; min-height:clamp(118px,20svh,185px); padding:16px 6%; display:flex; justify-content:space-between; }
  .showcase { margin:0; width:43%; }
  .illustration { width:100%; max-height:clamp(100px,17svh,152px); }
  figcaption { display:none; }
  .form-side { flex:1; padding:clamp(32px,6svh,76px) clamp(14px,4.5vw,36px) max(40px,10svh); align-items:start; }
  h1 { font-size:1.9rem; }
  h1 svg { width:28px; height:28px; top:-7px; }
  .sub { margin:9px 0 26px; font-size:15px; }
  .extra { margin-top:16px; }
  .extra .text-btn { padding-block:9px; background:linear-gradient(transparent 58%,#ffdf79 58% 77%,transparent 77%); }
  .forgot { padding-block:8px; margin-block:-8px; }
  .compact .art-panel { min-height:78px; height:12svh; max-height:108px; }
  .compact .illustration { max-height:clamp(68px,11svh,98px); }
  .compact .form-side { padding-block:24px; }
}
@media (max-width:355px) {
  .brand { font-size:17px; gap:5px; }
  .brand img { width:28px; height:28px; }
  .art-panel { padding-inline:4%; }
}
</style>
