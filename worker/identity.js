import { hashSync, compareSync } from 'bcryptjs'
import {check, json, UserError} from './util.js'

const OWNER = 'legacy-owner'
const COOKIE = '__Host-tb'
const AGE = 14 * 86400
const COST = 11
const encoder = new TextEncoder()
const hex = data => Array.from(new Uint8Array(data), b => b.toString(16).padStart(2,'0')).join('')
const random = n => hex(crypto.getRandomValues(new Uint8Array(n)))
const digest = async text => hex(await crypto.subtle.digest('SHA-256',encoder.encode(text)))
const query = (env,sql,...params) => env.DB.prepare(sql).bind(...params)
const expired = '请重新登录工具箱'
const wrong = '邮箱或密码不正确'
const unavailable = '该账号无法激活，请核对主账号或直接登录'
const retryLater = '尝试次数过多，请 10 分钟后再试'

function emailOf(email) {
  check(typeof email==='string' && email.length<=254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()),'请输入有效的邮箱地址')
  return email.trim().toLowerCase()
}
function passwordOf(password,fresh=false) {
  check(typeof password==='string' && password.length<=256 && [...password].length<=128 &&
    (fresh ? [...password].length>=12 && !!password.trim() : password.length>0),
    fresh?'新密码需为 12 至 128 个字符':'请输入密码')
  return password
}

// 运行时密钥独立于 D1。先做带密钥的预处理，使长密码和多字节字符不受 bcrypt 的 72 字节上限影响。
async function passwordInput(env,password) {
  check(env.TOOLBOX_AUTH_PEPPER?.length>=40,'登录服务配置不完整',503)
  const mac=await crypto.subtle.importKey('raw',encoder.encode(env.TOOLBOX_AUTH_PEPPER),
    {name:'HMAC',hash:'SHA-384'},false,['sign'])
  const tag=await crypto.subtle.sign('HMAC',mac,encoder.encode(password))
  return btoa(String.fromCharCode(...new Uint8Array(tag)))
}
async function encodePassword(env,password) {
  return hashSync(await passwordInput(env,password),COST)
}
async function matches(env,password,stored) {
  const input=await passwordInput(env,password)
  if(!stored) {
    // 即使邮箱不存在，也执行同等成本的口令处理。
    hashSync(input,COST)
    return false
  }
  return compareSync(input,stored)
}
function cookie(response,token='') {
  response.headers.append('Set-Cookie',COOKIE+'='+token+'; Path=/; Max-Age='+(token?AGE:0)+'; HttpOnly; Secure; SameSite=Strict')
  return response
}
async function sessionHash(req) {
  const token=req.headers.get('Cookie')?.match(/(?:^|;\s*)__Host-tb=([a-f0-9]{64})(?:;|$)/)?.[1]
  return token?digest(token):null
}
export async function identity(req,env) {
  const hash=await sessionHash(req)
  check(hash,expired,401)
  const user=await query(env,`SELECT u.id,u.space,u.email FROM auth_sessions s JOIN auth_users u ON u.id=s.user_id
    WHERE s.token_hash=? AND s.expires_at>?`,hash,Date.now()).first()
  check(user,expired,401)
  return user
}
async function begin(req,env,user) {
  const token=random(32), hash=await digest(token), now=Date.now()
  const previous=await sessionHash(req)
  const result=await env.DB.batch([
    query(env,'DELETE FROM auth_sessions WHERE expires_at<=?',now),
    query(env,'DELETE FROM auth_sessions WHERE token_hash=?',previous),
    // 避免验证与发放会话之间的改密竞态。
    query(env,`INSERT INTO auth_sessions(token_hash,user_id,expires_at)
      SELECT ?,id,? FROM auth_users WHERE id=? AND password_hash=?`,hash,now+AGE*1000,user.id,user.password_hash),
    query(env,`DELETE FROM auth_sessions WHERE token_hash IN (SELECT token_hash FROM auth_sessions
      WHERE user_id=? AND token_hash<>? ORDER BY expires_at DESC LIMIT -1 OFFSET 11)`,user.id,hash)
  ])
  check(result[2].meta.changes===1,expired,401)
  return cookie(json({id:user.id,email:user.email}),token)
}

// 在执行口令验证前原子占用次数，防止并行提交越过限制。
async function throttle(req,env,group,email) {
  const ip=req.headers.get('CF-Connecting-IP') || ''
  const now=Date.now(), end=now+600000
  const ipKey=await digest('source:'+ip)
  const key=await digest(group+':'+email)
  const take=id=>query(env,`INSERT INTO auth_limits(id,attempts,expires_at) VALUES(?,1,?)
    ON CONFLICT(id) DO UPDATE SET attempts=attempts+1 RETURNING attempts`,id,end)
  const [,source]=await env.DB.batch([query(env,'DELETE FROM auth_limits WHERE expires_at<=?',now),take(ipKey)])
  check(source.results[0].attempts<=(ip?50:160),retryLater,429)
  const row=await take(key).first()
  check(row.attempts<=10,retryLater,429)
  return key
}
async function clearAttempts(env,key) {
  await query(env,'DELETE FROM auth_limits WHERE id=?',key).run()
}
async function linkedOwner(req,env) {
  const id=req.headers.get('oai-authenticated-user-id')
  if(!id) return false
  return !!await query(env,'SELECT 1 FROM owner_link WHERE slot=? AND site_user_id=?',OWNER,id).first()
}
async function unclaimed(env) {
  return !!env.TOOLBOX_OWNER_EMAIL && !!env.TOOLBOX_OWNER_ID &&
    !await query(env,'SELECT 1 FROM auth_users WHERE space=?',OWNER).first()
}

// 仅在首次激活时核对旧登录凭据。邮箱本身、客户端声明的编号都不构成证明。
async function verifyOwner(req,env,email,token) {
  check(await unclaimed(env),unavailable,409)
  if(await linkedOwner(req,env)) return
  check(email===env.TOOLBOX_OWNER_EMAIL && typeof token==='string' && /^[A-Za-z0-9._-]{64,8192}$/.test(token),unavailable,403)
  // Only the operator can select the verification endpoint. Never accept a client-supplied host.
  const legacyConfig={url:env.TOOLBOX_LEGACY_URL?.trim().replace(/\/+$/,''),anonKey:env.TOOLBOX_LEGACY_ANON_KEY}
  check(legacyConfig.url?.startsWith('https://') && legacyConfig.anonKey,unavailable,503)
  let response
  try {
    response=await fetch(legacyConfig.url+'/auth/v1/user',{
      headers:{apikey:legacyConfig.anonKey,Authorization:'Bearer '+token},
      redirect:'manual',signal:AbortSignal.timeout(10000)
    })
  } catch {throw new UserError('原账号验证服务暂时无法访问，请稍后重试',503)}
  check(response.ok,unavailable,403)
  const proof=await response.json()
  check(proof.id===env.TOOLBOX_OWNER_ID && proof.email?.toLowerCase()===email &&
    proof.email_confirmed_at && !proof.is_anonymous,unavailable,403)
}
async function create(req,env,payload,owner) {
  const email=emailOf(payload.email), password=passwordOf(payload.password,true)
  const key=await throttle(req,env,'create',email)
  if(owner) await verifyOwner(req,env,email,payload.legacyToken)
  else {
    check(env.TOOLBOX_REGISTRATION==='open' && env.TOOLBOX_OWNER_EMAIL,'本站未开放注册',403)
    check(email!==env.TOOLBOX_OWNER_EMAIL,'此邮箱不可用于注册，请使用其他邮箱或登录',409)
  }
  const id=crypto.randomUUID(), space=owner?OWNER:'local:'+id
  const password_hash=await encodePassword(env,password)
  const res=await query(env,`INSERT OR IGNORE INTO auth_users(id,space,email,password_hash,created_at)
    VALUES(?,?,?,?,?)`,id,space,email,password_hash,Date.now()).run()
  check(res.meta.changes===1,'此邮箱或账号已启用，请直接登录',409)
  await clearAttempts(env,key)
  return begin(req,env,{id,email,password_hash})
}
async function login(req,env,data) {
  const email=emailOf(data.email), password=passwordOf(data.password)
  const key=await throttle(req,env,'password',email)
  const user=await query(env,'SELECT id,email,password_hash FROM auth_users WHERE email=?',email).first()
  check(await matches(env,password,user?.password_hash),wrong,401)
  await clearAttempts(env,key)
  return begin(req,env,user)
}
async function replacePassword(env,user,password,expectedRecovery=null) {
  const hash=await encodePassword(env,password)
  const [result]=await env.DB.batch([
    query(env,`UPDATE auth_users SET password_hash=?, recovery_hash=NULL WHERE id=? AND password_hash=?
      AND (? IS NULL OR recovery_hash=?)`,hash,user.id,user.password_hash,expectedRecovery,expectedRecovery),
    query(env,`DELETE FROM auth_sessions WHERE user_id=? AND EXISTS
      (SELECT 1 FROM auth_users WHERE id=? AND password_hash=?)`,user.id,user.id,hash)
  ])
  check(result.meta.changes===1,'登录信息已更新，请重试',409)
}
async function accountAction(req,env,action,data) {
  const {id,email}=await identity(req,env)
  const key=await throttle(req,env,'password',email)
  const current=passwordOf(data.currentPassword)
  const user=await query(env,'SELECT id,password_hash FROM auth_users WHERE id=?',id).first()
  check(await matches(env,current,user?.password_hash),'当前密码不正确',403)
  await clearAttempts(env,key)
  if(action==='recovery-code') {
    const code=random(20).match(/.{8}/g).join('-')
    const result=await query(env,'UPDATE auth_users SET recovery_hash=? WHERE id=? AND password_hash=?',
      await digest(code.replaceAll('-','')),id,user.password_hash).run()
    check(result.meta.changes===1,expired,401)
    return json({code})
  }
  const password=passwordOf(data.password,true)
  check(current!==password,'请设置与当前密码不同的新密码')
  await replacePassword(env,user,password)
  return cookie(json({ok:true}))
}
async function recover(req,env,data) {
  const email=emailOf(data.email), password=passwordOf(data.password,true)
  const key=await throttle(req,env,'reset',email)
  const invalid='邮箱或恢复码不正确，或恢复码已失效'
  const code=typeof data.code==='string'?data.code.replace(/[-\s]/g,'').toLowerCase():''
  check(/^[0-9a-f]{40}$/.test(code),invalid)
  const hash=await digest(code)
  const user=await query(env,'SELECT id,password_hash FROM auth_users WHERE email=? AND recovery_hash=?',email,hash).first()
  check(user,invalid,403)
  await replacePassword(env,user,password,hash)
  await clearAttempts(env,key)
  await clearAttempts(env,await digest('password:'+email))
  return cookie(json({ok:true}))
}

async function smallBody(req) {
  check(req.headers.get('Content-Type')?.split(';')[0]==='application/json' && req.body,'请使用 JSON 请求')
  const reader=req.body.getReader(), data=new Uint8Array(16384)
  let n=0
  for(;;) {
    const {value,done}=await reader.read()
    if(done)break
    check(n+value.byteLength<=data.length,'请求过长',413)
    data.set(value,n)
    n+=value.byteLength
  }
  try {
    const value=JSON.parse(new TextDecoder().decode(data.subarray(0,n)))
    if(value && typeof value==='object' && !Array.isArray(value))return value
  } catch {}
  throw new UserError('登录信息格式不正确')
}
export async function authRoute(req,env,action) {
  if(req.method==='GET' && action==='options') {
    const setup=await unclaimed(env)
    const linked=setup && await linkedOwner(req,env)
    return json({setup,linked,registration:env.TOOLBOX_REGISTRATION==='open',
      ...(linked?{email:env.TOOLBOX_OWNER_EMAIL}:{})})
  }
  check(req.method==='POST','不支持此操作',405)
  if(action==='logout') {
    const hash=await sessionHash(req)
    if(hash) await query(env,'DELETE FROM auth_sessions WHERE token_hash=?',hash).run()
    return cookie(json({ok:true}))
  }
  const payload=await smallBody(req)
  switch(action) {
    case 'login':return login(req,env,payload)
    case 'activate':return create(req,env,payload,true)
    case 'register':return create(req,env,payload,false)
    case 'recover':return recover(req,env,payload)
    case 'change-password':case 'recovery-code':return accountAction(req,env,action,payload)
    default:throw new UserError('地址不存在',404)
  }
}
