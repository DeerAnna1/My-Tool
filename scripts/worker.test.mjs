import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import { Miniflare } from 'miniflare'

// 仅使用临时 D1、R2 和合成数据，拒绝 Worker 向外部服务发送请求。
let mf, db
const transferKey=randomBytes(32).toString('base64url')
const ownerId=randomUUID()
const siteOwnerId=randomUUID()
const origin='https://localhost'
before(async () => {
  mf = new Miniflare({
    modules: true, scriptPath: 'dist/server/index.js', compatibilityDate: '2025-11-01',
    cf: false, d1Databases: ['DB'], r2Buckets: ['BUCKET'],
    bindings: { OWNER_CLAIM_EMAIL: ownerId+'@example.test', MIGRATION_KEY:transferKey, TOOLBOX_DATA_KEY: randomBytes(32).toString('base64') },
    outboundService: () => { throw new Error('本地测试禁止外部请求') }
  })
  db = await mf.getD1Database('DB')
  const files = (await readdir('drizzle')).filter(name => name.endsWith('.sql')).sort()
  assert.ok(files.length, '找不到 D1 迁移文件')
  for (const file of files) {
    const sql = await readFile('drizzle/' + file, 'utf8')
    for (const part of sql.split('--> statement-breakpoint')) {
      if (part.trim()) await db.prepare(part.trim()).run()
    }
  }
  await db.prepare('INSERT INTO owner_link(slot, site_user_id) VALUES (?,?)')
    .bind('legacy-owner', siteOwnerId).run()
})
after(async () => { await mf?.dispose() })

// 仅在临时库预置会话。每个客户端独立持有随机 Cookie，同一账号可跨会话访问。
async function seedSession(id, email, token) {
  const space = id === ownerId ? 'legacy-owner' : 'local:' + id
  const hash = createHash('sha256').update(token).digest('hex')
  await db.batch([
    db.prepare('INSERT INTO auth_users(id,space,email,password_hash,created_at) VALUES (?,?,?,?,?) ON CONFLICT(id) DO NOTHING')
      .bind(id, space, email, 'test-only', Date.now()),
    db.prepare('INSERT INTO auth_sessions(token_hash,user_id,expires_at) VALUES (?,?,?)')
      .bind(hash, id, Date.now() + 3600000)
  ])
}

function client(id = randomUUID()) {
  const email = id + '@example.test'
  const token = id && randomBytes(32).toString('hex')
  const ready = token && seedSession(id, email, token)
  async function send(path, method = 'GET', value, mime) {
    await ready
    const headers = { Origin: origin }
    if (token) headers.Cookie = '__Host-tb=' + token
    if (method !== 'GET') headers['X-Toolbox'] = '1'
    if (value !== undefined) headers['Content-Type'] = mime ?? 'application/json'
    const body = mime ? value : JSON.stringify(value)
    // Miniflare 的 dispatchFetch 不会像浏览器一样补齐 Content-Length，R2 流式上传需要已知长度。
    if (body !== undefined) headers['Content-Length'] = String(Buffer.byteLength(body))
    return mf.dispatchFetch(origin + '/api/' + path, { method, headers, body })
  }
  async function json(path, method, value, mime) {
    const res = await send(path, method, value, mime)
    const result = await res.json()
    assert.ok(res.ok, [method || 'GET', path, res.status, result?.error].join(' '))
    return result
  }
  return {
    id, email, send, json,
    put: async (path, value) => assert.equal((await json(path, 'PUT', value)).ok, true),
    delete: async path => assert.equal((await json(path, 'DELETE')).ok, true),
    importRow: async (table, row) => (await json('import/' + table, 'POST', row)).status,
    blob: path => send('blob?path=' + encodeURIComponent(path))
  }
}

const created_at = '2025-03-04T10:00:00.000Z'
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64')
const pixel = 'data:image/png;base64,' + png.toString('base64')
const note = () => ({
  id: randomUUID(), title: '项目', content: '# 会议记录\n\n- [ ] 复核', pinned: true,
  attachments: [], created_at, updated_at: created_at
})
const image = () => ({
  id: randomUUID(), engine: 'local', style_name: '原画', created_at,
  original_url: pixel, result_url: pixel
})
const api = () => ({
  id: randomUUID(), name: '模拟接口', provider: 'custom',
  base_url: 'https://example.test/v1', model: 'test', created_at
})

async function verifyBlob(res, expected) {
  assert.equal(res.status, 200)
  assert.deepEqual(Buffer.from(await res.arrayBuffer()), expected)
}
async function unavailable(res) {
  assert.ok([400, 403, 404].includes(res.status), '不可访问的文件返回了 ' + res.status)
  await res.arrayBuffer()
}

test('未登录不能读写，登录后的身份来自工具箱会话', async () => {
  const guest = client(null)
  const draft = note()
  for (const res of [
    await guest.send('session'), await guest.send('notes'),
    await guest.send('notes/' + draft.id, 'PUT', draft)
  ]) {
    assert.equal(res.status, 401)
    await res.arrayBuffer()
  }
  const user = client()
  const session = await user.json('session')
  assert.equal(session.id, user.id)
  assert.equal(session.email, user.email)
})

test('仅有原平台所有者身份不能读取会话、读写数据或访问私有文件', async () => {
  const owner = client(ownerId)
  const file = await owner.json('vault_files?name=private.png', 'POST', png, 'image/png')
  const draft = note()
  const headers = {
    Origin: origin, 'X-Toolbox': '1',
    'oai-authenticated-user-id': siteOwnerId,
    'oai-authenticated-user-email': owner.email
  }
  for (const [path, method = 'GET', body, mime] of [
    ['session'], ['import/status'], ['api_configs'], ['notes'], ['vault_files'],
    ['blob?path=' + encodeURIComponent(file.path)],
    ['notes/' + draft.id, 'PUT', JSON.stringify(draft), 'application/json'],
    ['vault_files?name=new.png', 'POST', png, 'image/png'],
    ['vault_files/' + file.id, 'DELETE']
  ]) {
    const requestHeaders = { ...headers }
    if (mime) {
      requestHeaders['Content-Type'] = mime
      requestHeaders['Content-Length'] = String(Buffer.byteLength(body))
    }
    const res = await mf.dispatchFetch(origin + '/api/' + path, { method, headers: requestHeaders, body })
    assert.equal(res.status, 401, method + ' ' + path)
    await res.arrayBuffer()
  }
  assert.deepEqual(await owner.json('notes'), [])
  assert.equal((await owner.json('vault_files')).length, 1)
  await verifyBlob(await owner.blob(file.path), png)
  await owner.delete('vault_files/' + file.id)
})

test('默认工具齐全，拖拽顺序按账号独立持久化', async () => {
  const user = client()
  const tools = await user.json('tools')
  const types = rows => rows.map(t => t.type)
  assert.deepEqual(types(tools), ['knowledge_base', 'note', 'vault', 'image_maker'])
  const reversed = [...tools].reverse().map((t, sort_order) => ({ ...t, sort_order }))
  await user.put('tools', reversed)
  assert.deepEqual(types(await client(user.id).json('tools')), types(reversed))
  assert.deepEqual(types(await client().json('tools')), types(tools))
})

test('知识库新增、改名、排序和删除', async () => {
  const user = client()
  const tool_id = (await user.json('tools')).find(t => t.type === 'knowledge_base').id
  const rows = ['资料', '收藏'].map((name, sort_order) => ({
    id: randomUUID(), tool_id, name, sort_order, created_at, url: 'https://example.test/' + sort_order
  }))
  for (const row of rows) await user.put('knowledge_items/' + row.id, row)
  rows[0].name = '新资料'
  await user.put('knowledge_items/' + rows[0].id, rows[0])
  assert.equal((await user.json('knowledge_items'))[0].name, '新资料')
  const reversed = [...rows].reverse().map((item, sort_order) => ({ ...item, sort_order }))
  await user.put('knowledge_items/order', reversed)
  assert.deepEqual((await user.json('knowledge_items')).map(r => r.id), reversed.map(r => r.id))
  await user.delete('knowledge_items/' + rows[0].id)
  assert.deepEqual((await user.json('knowledge_items')).map(r => r.id), [rows[1].id])
})

test('可先上传草稿附件，再保存备忘录、更新置顶并删除，其他用户不可读取', async () => {
  const owner = client(), other = client()
  const draft = note()
  const item = await owner.json('attachments?note=' + draft.id + '&name=test.png', 'POST', png, 'image/png')
  assert.equal(item.size, png.length)
  draft.attachments = [item]
  draft.content += '\n![图片](asset:' + item.id + ')'
  const path = 'notes/' + draft.id
  await owner.put(path, draft)
  const [saved] = await owner.json('notes')
  assert.equal(saved.content, draft.content)
  assert.equal(saved.pinned, true)
  assert.equal(saved.attachments[0].id, item.id)
  await verifyBlob(await owner.blob(item.path), png)
  await unavailable(await other.blob(item.path))
  assert.deepEqual(await other.json('notes'), [])
  await owner.put(path, { ...draft, title: '复核结果', pinned: false })
  const [updated] = await owner.json('notes')
  assert.equal(updated.title, '复核结果')
  assert.equal(updated.pinned, false)
  await owner.delete(path)
  assert.deepEqual(await owner.json('notes'), [])
  await unavailable(await owner.blob(item.path))
})

test('文件上传、重命名、下载、删除与跨账号隔离', async () => {
  const owner = client(), other = client()
  const data = Buffer.from('示例正文\n第二行')
  const file = await owner.json('vault_files?name=' + encodeURIComponent('原稿.txt'), 'POST', data, 'text/plain')
  assert.equal(file.name, '原稿.txt')
  assert.equal(file.size, data.length)
  const path = 'vault_files/' + file.id
  await owner.put(path, { name: '终稿.txt' })
  const [stored] = await owner.json('vault_files')
  assert.equal(stored.name, '终稿.txt')
  assert.equal(stored.path, file.path)
  await verifyBlob(await owner.blob(stored.path), data)
  assert.deepEqual(await other.json('vault_files'), [])
  await unavailable(await other.blob(file.path))
  await owner.delete(path)
  assert.deepEqual(await owner.json('vault_files'), [])
  await unavailable(await owner.blob(file.path))
})

test('API 配置可回读、修改、删除，D1 不保存明文密钥', async () => {
  const owner = client()
  const row = { ...api(), api_key: randomBytes(24).toString('base64') }
  const path = 'api_configs/' + row.id
  await owner.put(path, row)
  const record = await db.prepare('SELECT * FROM api_configs WHERE id = ?').bind(row.id).first()
  assert.ok(record)
  assert.ok(!JSON.stringify(record).includes(row.api_key))
  assert.equal((await owner.json('api_configs'))[0].api_key, row.api_key)
  assert.deepEqual(await client().json('api_configs'), [])
  await owner.put(path, { ...row, model: 'new-model' })
  const updated = await owner.json('api_configs')
  assert.equal(updated.length, 1)
  assert.equal(updated[0].model, 'new-model')
  await owner.delete(path)
  assert.deepEqual(await owner.json('api_configs'), [])
})

test('图片历史按账号保存，单项删除与清空不影响其他人', async () => {
  const owner = client(), other = client()
  const first = image(), second = image(), third = image()
  await owner.put('image_records/' + first.id, first)
  await owner.put('image_records/' + second.id, second)
  await other.put('image_records/' + third.id, third)
  assert.equal((await owner.json('image_records')).length, 2)
  await owner.delete('image_records/' + first.id)
  const remaining = await owner.json('image_records')
  assert.equal(remaining.length, 1)
  assert.equal(remaining[0].id, second.id)
  assert.equal(remaining[0].result_url, pixel)
  await owner.delete('image_records')
  assert.deepEqual(await owner.json('image_records'), [])
  assert.equal((await other.json('image_records'))[0].id, third.id)
})

test('旧账号的文件和笔记附件可迁入，重复导入不会覆盖后来修改的内容', async () => {
  const owner = client(), user_id = randomUUID()
  const draft = { ...note(), user_id }
  const asset = {
    id: randomUUID(), size: png.length, name: '附件.png', mime: 'image/png'
  }
  asset.path = user_id + '/notes/' + draft.id + '/' + asset.id + '.png'
  draft.attachments = [asset]
  draft.content += '\n![图片](asset:' + asset.id + ')'
  const file = { id: randomUUID(), user_id, size: png.length, name: '旧图.png', mime: 'image/png', storage: 'bucket', created_at }
  file.path = user_id + '/' + file.id + '.png'
  for (const expected of ['inserted', 'skipped']) {
    for (const obj of [asset, file]) {
      const result = await owner.json('import/blob?path=' + encodeURIComponent(obj.path), 'PUT', png, obj.mime)
      assert.equal(result.size, png.length)
      assert.equal(result.status, expected)
    }
    assert.equal(await owner.importRow('vault_files', file), expected)
    assert.equal(await owner.importRow('notes', draft), expected)
  }
  const [saved] = await owner.json('notes')
  assert.equal(saved.content, draft.content)
  assert.equal(Date.parse(saved.created_at), Date.parse(created_at))
  await verifyBlob(await owner.blob(saved.attachments[0].path), png)
  await verifyBlob(await owner.blob((await owner.json('vault_files'))[0].path), png)
  await owner.put('notes/' + saved.id, { ...saved, title: '本站新标题' })
  assert.equal(await owner.importRow('notes', draft), 'skipped')
  assert.equal((await owner.json('notes'))[0].title, '本站新标题')
  const totals = await owner.json('import/status')
  assert.equal(totals.notes, 1)
  assert.equal(totals.vault_files, 1)
})

test('可先迁移接口信息再补密钥，重试不覆盖已有密钥', async () => {
  const owner = client()
  const config = { ...api(), user_id: randomUUID() }
  assert.equal(await owner.importRow('api_configs', config), 'inserted')
  const key = randomBytes(24).toString('base64')
  assert.equal(await owner.importRow('api_configs', { ...config, api_key: key }), 'updated')
  assert.equal(await owner.importRow('api_configs', { ...config, api_key: 'another-value' }), 'skipped')
  const list = await owner.json('api_configs')
  assert.equal(list.length, 1)
  assert.equal(list[0].api_key, key)
})

test('旧工具编号映射到本站知识库，历史图片复用原记录且可重新读取', async () => {
  const owner = client(), user_id = randomUUID()
  const tool = (await owner.json('tools')).find(t => t.type === 'knowledge_base')
  const oldTool = { ...tool, id: randomUUID(), user_id, name: '原知识库' }
  const link = {
    id: randomUUID(), user_id, tool_id: oldTool.id, created_at, sort_order: 0,
    name: '原始书签', url: 'https://example.test/legacy'
  }
  const oldImage = { ...image(), user_id }
  await owner.importRow('tools', oldTool)
  for (const expected of ['inserted', 'skipped']) {
    assert.equal(await owner.importRow('knowledge_items', link), expected)
    assert.equal(await owner.importRow('image_records', oldImage), expected)
  }
  const tools = await owner.json('tools')
  assert.equal(tools.length, 4)
  const [stored] = await owner.json('knowledge_items')
  assert.equal(stored.tool_id, tools.find(t => t.type === 'knowledge_base').id)
  assert.equal(stored.url, link.url)
  assert.equal((await owner.json('image_records'))[0].result_url, pixel)
  const totals = await owner.json('import/status')
  assert.equal(totals.knowledge_items, 1)
  assert.equal(totals.image_records, 1)
})

test('迁移时文件本体未到达，不写入空壳文件记录', async () => {
  const owner = client(), user_id = randomUUID(), id = randomUUID()
  const file = {
    id, user_id, created_at, name: '未上传.txt', mime: 'text/plain',
    size: 12, path: user_id + '/' + id + '.txt', storage: 'bucket'
  }
  const response = await owner.send('import/vault_files', 'POST', file)
  assert.equal(response.status, 409)
  await response.arrayBuffer()
  assert.deepEqual(await owner.json('vault_files'), [])
})

test('独立主账号沿用历史数据，原绑定未改写，账号间互相隔离，迁移临时入口已关闭',async()=>{
  const row=note()
  await db.prepare('INSERT INTO notes(user_id,id,title,content,pinned,attachments,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)')
    .bind('legacy-owner', row.id,row.title,row.content,1,'[]',created_at,created_at).run()
  const send=()=>mf.dispatchFetch(origin+'/api/import/status',{headers:{'X-Transfer-Key':transferKey}})
  const check=await send()
  assert.equal(check.status,401)
  await check.arrayBuffer()
  assert.equal((await client().json('notes')).length,0)
  const viewer=client(ownerId)
  assert.equal((await viewer.json('notes'))[0].content,row.content)
  assert.equal((await viewer.json('session')).id,ownerId)
  assert.equal((await db.prepare("SELECT site_user_id FROM owner_link WHERE slot='legacy-owner'").first()).site_user_id,siteOwnerId)
  assert.equal((await client().json('notes')).length,0)
  const updated={...row,content:'长笔记'.repeat(50000)}
  await viewer.put('notes/'+row.id,updated)
  assert.equal((await viewer.json('notes'))[0].content,updated.content)
  await viewer.delete('notes/'+row.id)
  assert.equal((await viewer.json('notes')).length,0)
})

test('逐个读取线上格式的静态资源，验证内容、脚本类型和入口',async()=>{
  for(const name of await readdir('.sites-runtime/build')){
    const res=await mf.dispatchFetch(origin+'/'+(name==='index.html'?'':name))
    assert.equal(res.status,200)
    if(name.endsWith('js'))assert.match(res.headers.get('content-type'),/javascript/)
    assert.equal(Buffer.compare(Buffer.from(await res.arrayBuffer()),await readFile('.sites-runtime/build/'+name)),0)
  }
})
