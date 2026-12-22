export class UserError extends Error {
  constructor(message,status=400) { super(message); this.status=status }
}
export function check(test,message='数据格式有误',status=400) {
  if(!test) throw new UserError(message,status)
}
export const json=(obj,status=200)=>Response.json(obj,{status,headers:{
  'Cache-Control':'private, no-store', 'X-Content-Type-Options':'nosniff'
}})
export const now=()=>new Date().toISOString()
export function date(value) {
  if(!value) return now()
  check(typeof value==='string' && value.length<=50 && Number.isFinite(Date.parse(value)),'日期格式不正确')
  return value
}
export function str(v,max=1024,allowEmpty=false) {
  check(typeof v==='string' && (allowEmpty || v.trim()) && v.length<=max,'内容为空或长度超出限制')
  return v
}
export function id(v) {
  check(typeof v==='string' && /^[a-zA-Z0-9_-]{1,160}$/.test(v),'记录标识无效')
  return v
}
export function webUrl(value) {
  const raw=str(value,16384)
  let parsed
  try { parsed=new URL(raw) } catch {throw new UserError('网址不正确')}
  check(['https:','http:'].includes(parsed.protocol),'只支持 HTTP 或 HTTPS 网址')
  return raw
}
export function validatePath(v) {
  check(typeof v==='string' && v.length<=710 && v.split('/').every(s=>s && s!=='.' && s!=='..' && /^[a-zA-Z0-9_.-]+$/.test(s)), '文件路径不正确')
  return v
}
export async function body(request) {
  check(request.headers.get('content-type')?.includes('application/json'),'请使用 JSON 请求')
  const max=16*1024*1024
  check(Number(request.headers.get('content-length'))<=max,'记录超过 16 MB',413)
  let payload
  try {payload=await request.json()}catch{throw new UserError('无法读取数据')}
  check(payload && typeof payload==='object')
  return payload
}
export function dbFor(env,user) {
  return {
    owner:user, bucket:env.BUCKET, db:env.DB,
    prefix:'u/'+encodeURIComponent(user)+'/',
    q:(sql,...values)=>env.DB.prepare(sql).bind(...values),
    age:now(),
    secret:env.TOOLBOX_DATA_KEY
  }
}

// 密钥仅在当前用户读取自己的配置时解密。关联数据绑定到用户和记录。
const encoder=new TextEncoder()
const decode=s=>Uint8Array.from(atob(s),x=>x.charCodeAt(0))
const encode=b=>btoa(String.fromCharCode(...new Uint8Array(b)))
export async function protect(ctx,recordId,value,read=false) {
  if(!value) return ''
  check(ctx.secret,'未配置密钥保护，请稍后重试',503)
  const key=await crypto.subtle.importKey('raw',decode(ctx.secret),'AES-GCM',false,['encrypt','decrypt'])
  const additionalData=encoder.encode(JSON.stringify([ctx.owner,recordId]))
  if(read) {
    const [version,nonce,data]=value.split('.')
    check(version==='v1' && nonce && data,'配置格式错误',500)
    const result=await crypto.subtle.decrypt({name:'AES-GCM',iv:decode(nonce),additionalData},key,decode(data))
    return new TextDecoder().decode(result)
  }
  const iv=crypto.getRandomValues(new Uint8Array(12))
  const encrypted=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData},key,encoder.encode(str(value,8192)))
  return 'v1.'+encode(iv)+'.'+encode(encrypted)
}
