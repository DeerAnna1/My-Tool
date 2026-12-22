import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import { Miniflare } from 'miniflare'

const origin = 'https://localhost'
const token = () => randomBytes(32).toString('hex')
const digest = s => createHash('sha256').update(s).digest('hex')
const emailForTest = () => randomUUID() + '@example.test'
const migrations = await Promise.all((await readdir('drizzle')).filter(f => f.endsWith('.sql')).sort()
  .map(f => readFile('drizzle/' + f, 'utf8')))

// 每个场景有自己的临时 D1、R2 和身份，所有外部请求由本地模拟服务截获。
async function fixture(t, open = false) {
  const account = { email: emailForTest(), password: token() }
  const oldUser = { id: randomUUID(), email: account.email, email_confirmed_at: new Date().toISOString(), is_anonymous: false }
  const siteOwner = { 'oai-authenticated-user-id': randomUUID() }
  const redirectToken = token()
  const proofs = new Map()
  const proof = (changes = {}) => {
    const key = token()
    proofs.set('Bearer ' + key, { ...oldUser, ...changes })
    return key
  }
  let lookups = 0
  const mf = new Miniflare({
    modules: true, scriptPath: 'dist/server/index.js', compatibilityDate: '2025-11-01',
    cf: false, d1Databases: ['DB'], r2Buckets: ['BUCKET'],
    bindings: {
      TOOLBOX_LEGACY_URL: 'https://legacy.example.test', TOOLBOX_LEGACY_ANON_KEY: token(),
      TOOLBOX_DATA_KEY: token(), TOOLBOX_AUTH_PEPPER: token(),
      TOOLBOX_OWNER_ID: oldUser.id, TOOLBOX_OWNER_EMAIL: oldUser.email,
      ...(open ? { TOOLBOX_REGISTRATION: 'open' } : {})
    },
    outboundService: req => {
      lookups++
      const url = new URL(req.url)
      if (url.origin !== 'https://legacy.example.test' || url.pathname !== '/auth/v1/user' || url.search ||
          req.method !== 'GET' || req.body || !req.headers.has('apikey')) return new Response(null, {status: 400})
      if (req.headers.get('Authorization') === 'Bearer ' + redirectToken) {
        return Response.redirect('https://unrelated.example.test/blocked', 302)
      }
      const found = proofs.get(req.headers.get('Authorization'))
      return found ? Response.json(found) : new Response(null, { status: 401 })
    }
  })
  t.after(() => mf.dispose())
  const db = await mf.getD1Database('DB')
  for (const sql of migrations) {
    for (const part of sql.split('--> statement-breakpoint')) {
      if (part.trim()) await db.prepare(part.trim()).run()
    }
  }
  await db.prepare("INSERT INTO owner_link(slot,site_user_id) VALUES('legacy-owner',?)")
    .bind(siteOwner['oai-authenticated-user-id']).run()
  await db.prepare("INSERT INTO notes(user_id,id,title,content,pinned,attachments,created_at,updated_at) VALUES ('legacy-owner',?,'迁入','正文',0,'[]',?,?)")
    .bind(randomUUID(),oldUser.email_confirmed_at,oldUser.email_confirmed_at).run()

  async function send(path, { body, cookie, status = 200, headers = {} } = {}) {
    const opts = body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) }
    const res = await mf.dispatchFetch(origin + '/api/' + path, {
      ...opts, headers: {
        ...(body !== undefined ? { 'X-Toolbox': '1', 'Content-Type': 'application/json', Origin: origin } : {}),
        ...(cookie ? { Cookie: cookie } : {}), ...headers
      }
    })
    assert.equal(res.status, status, path + ' 返回 ' + res.status + '，预期 ' + status)
    assert.match(res.headers.get('Cache-Control'), /no-store/)
    const result = await res.json()
    const set = res.headers.get('Set-Cookie')
    if (status >= 400) {
      assert.equal(set, null)
      assert.deepEqual(Object.keys(result), ['error'])
    }
    return { result, set, cookie: set?.split(';')[0] }
  }
  const post = (action, body, options) => send('auth/' + action, { ...options, body })
  const activate = () => post('activate', account, { headers: siteOwner })
  return { db, account, siteOwner, oldUser, proof, redirectToken, send, post, activate, lookups: () => lookups }
}

test('首次激活需验证原主账号，邮箱、声明的 ID 和其他平台身份都不能接管', async t => {
  const { db, send, post, account, siteOwner, oldUser, proof, redirectToken, lookups } = await fixture(t)
  assert.deepEqual((await send('auth/options')).result, { setup:true, linked:false, registration:false })
  await post('register', { ...account, email:emailForTest() }, { status:403 })
  await post('activate', { ...account, id:oldUser.id, space:'legacy-owner' }, {
    status:403, headers:{ 'oai-authenticated-user-id':randomUUID(), 'oai-authenticated-user-email':account.email }
  })
  await post('activate', { ...account, email:emailForTest(), legacyToken:proof() }, { status:403 })
  assert.equal(lookups(), 0)
  for (const legacyToken of [
    token(), redirectToken, proof({id:randomUUID()}), proof({email:emailForTest()}),
    proof({email_confirmed_at:null}), proof({is_anonymous:true})
  ]) {
    await post('activate', { ...account, legacyToken }, { status:403 })
  }
  assert.equal((await db.prepare('SELECT count(*) n FROM auth_users').first()).n, 0)
  const legacyToken = proof()
  const { result, cookie } = await post('activate', { ...account, legacyToken })
  assert.equal(lookups(), 7, '令牌验证禁止跟随重定向')
  assert.deepEqual((await send('session', { cookie })).result, result)
  assert.equal((await send('notes', { cookie })).result[0].content, '正文')
  assert.equal((await db.prepare('SELECT space FROM auth_users').first()).space, 'legacy-owner')
  await post('activate', { ...account, legacyToken }, { status:409 })
  await post('activate', { ...account, email:emailForTest() }, { headers:siteOwner, status:409 })
  assert.deepEqual((await send('auth/options', { headers:siteOwner })).result, { setup:false, linked:false, registration:false })
  await post('logout', {}, { cookie })
  const again = await post('login', account)
  assert.equal(again.result.id, result.id)
  assert.equal(lookups(), 7, '激活完成后登录不得再依赖旧认证服务')
})

test('已有绑定可一次激活，密码和 Cookie 不明文入库，会话轮换、退出及到期生效', async t => {
  const { db, send, post, account, siteOwner, activate, lookups } = await fixture(t)
  assert.deepEqual((await send('auth/options', { headers:siteOwner })).result,
    { setup:true, linked:true, registration:false, email:account.email })
  for (const password of ['😀'.repeat(11), ' '.repeat(12), 'x'.repeat(129)]) {
    await post('activate', { ...account, password }, { headers:siteOwner, status:400 })
  }
  const first = await activate()
  assert.match(first.cookie, /^__Host-tb=[0-9a-f]{64}$/)
  for (const attr of ['Path=/','Secure','HttpOnly','SameSite=Strict']) assert.ok(first.set.split('; ').includes(attr))
  assert.doesNotMatch(first.set, /Domain=/i)
  const stored = await db.prepare('SELECT * FROM auth_users').first()
  assert.equal(JSON.stringify(stored).includes(account.password), false)
  assert.deepEqual(first.result, { id:stored.id,email:account.email })
  const session = await db.prepare('SELECT * FROM auth_sessions').first()
  assert.equal(session.token_hash, digest(first.cookie.split('=')[1]))
  assert.ok(session.expires_at > Date.now())
  const wrong = await post('login', { ...account, password:token() }, { status:401 })
  const missing = await post('login', { ...account, email:emailForTest() }, { status:401 })
  assert.deepEqual(wrong.result, missing.result)
  const second = await post('login', { ...account, email:' ' + account.email.toUpperCase() + ' ' }, { cookie:first.cookie })
  assert.notEqual(first.cookie,second.cookie)
  await send('session', { cookie:first.cookie, status:401 })
  const third = await post('login', account)
  const logout = await post('logout', {}, { cookie:second.cookie })
  assert.match(logout.set, /Max-Age=0/)
  await send('session', { cookie:second.cookie, status:401 })
  await send('session', { cookie:third.cookie })
  await db.prepare('UPDATE auth_sessions SET expires_at=1').run()
  await send('notes', { cookie:third.cookie, status:401 })
  assert.equal(lookups(),0)
})

test('改密需要当前密码，撤销所有设备会话及旧恢复码', async t => {
  const { send, post, account, activate } = await fixture(t)
  const { cookie } = await activate()
  const other = await post('login', account)
  const updated = { email:account.email, password:token() }
  const currentPassword = account.password
  const { result:{code} } = await post('recovery-code', { currentPassword }, { cookie })
  await post('change-password', { currentPassword:token(), password:updated.password }, { cookie, status:403 })
  await post('change-password', { currentPassword, password:currentPassword }, { cookie, status:400 })
  await send('session', { cookie })
  const changed = await post('change-password', { currentPassword, password:updated.password }, { cookie })
  assert.match(changed.set, /Max-Age=0/)
  for (const stale of [cookie, other.cookie]) await send('session', { cookie:stale, status:401 })
  await post('recover', { ...account, code }, { status:403 })
  await post('login', account, { status:401 })
  await post('login', updated)
})

test('恢复码需要验证当前密码，换码失效，重置后不可复用，所有旧会话均失效', async t => {
  const { db, send, post, account, activate } = await fixture(t)
  const { cookie } = await activate()
  const other = await post('login', account)
  const currentPassword = account.password
  await post('recovery-code', { currentPassword }, { status:401 })
  await post('recovery-code', { currentPassword:token() }, { cookie, status:403 })
  const issue = async () => (await post('recovery-code', { currentPassword }, { cookie })).result.code
  const old = await issue(), code = await issue()
  const updated = { email:account.email, password:token() }
  assert.equal((await db.prepare('SELECT recovery_hash FROM auth_users').first()).recovery_hash, digest(code.replaceAll('-','')))
  await post('recover', { ...updated, code:old }, { status:403 })
  await post('recover', { ...updated, code, email:emailForTest() }, { status:403 })
  await post('recover', { ...updated, code:code.toUpperCase() })
  for (const stale of [cookie, other.cookie]) await send('session', { cookie:stale, status:401 })
  await post('recover', { ...account, code }, { status:403 })
  await post('login', account, { status:401 })
  const fresh = await post('login', updated)
  assert.equal((await send('notes', { cookie:fresh.cookie })).result[0].title, '迁入')
})

test('跨站写入、缺少请求标记、超长认证请求均被拒绝', async t => {
  const { send, post, account, activate } = await fixture(t)
  const { cookie } = await activate()
  for (const headers of [{ Origin:'https://other.example.test' }, { 'Sec-Fetch-Site':'cross-site' }, { 'X-Toolbox':'' }]) {
    await post('logout', {}, { cookie, status:403, headers })
    await post('login', account, { status:403, headers })
  }
  await post('login', { ...account, payload:'x'.repeat(16384) }, { status:413 })
  await send('session', { cookie })
})

test('连续错误登录受邮箱限流，窗口到期后可重新登录', async t => {
  const { db, post, account, activate } = await fixture(t)
  await activate()
  for (let i=0; i<10; i++) {
    await post('login', { email:account.email, password:token() }, { status:401 })
  }
  await post('login', { ...account, email:account.email.toUpperCase() }, { status:429 })
  await db.prepare('UPDATE auth_limits SET expires_at=1').run()
  await post('login', account)
})

test('单独开启注册时保留主账号邮箱，其他账号无法选择已有空间', async t => {
  const { db, post, send, account, activate } = await fixture(t,true)
  await post('register', { ...account, email:account.email.toUpperCase() }, { status:409 })
  const guest = { email:emailForTest(), password:token(), space:'legacy-owner', user_id:'legacy-owner' }
  const { cookie, result } = await post('register', guest)
  await post('register', guest, { status:409 })
  assert.equal((await db.prepare('SELECT space FROM auth_users WHERE id=?').bind(result.id).first()).space,'local:'+result.id)
  const owner = await activate()
  assert.equal((await send('notes', { cookie:owner.cookie })).result.length, 1)
  assert.deepEqual((await send('notes', { cookie })).result, [])
})
