import {identity,authRoute} from './identity.js'
import assets from '../.sites-runtime/assets.json'
import {body,check,dbFor,id,json,UserError} from './util.js'
import {upload,importBlob,download} from './files.js'
import {list,order,remove,save,totals} from './records.js'

function page(path,method){
  const key=path==='/'?'/index.html':path
  if(!Object.hasOwn(assets,key))return new Response('Not found',{status:404})
  const [type,base64]=assets[key]
  const headers={'Content-Type':type,'X-Content-Type-Options':'nosniff',
    'Referrer-Policy':'no-referrer', 'X-Robots-Tag':'noindex, nofollow, noarchive',
    'Content-Security-Policy':"base-uri 'none'; object-src 'none'; form-action 'self'; frame-ancestors 'self' https://chatgpt.com https://*.chatgpt.com; script-src 'self'; worker-src 'self' blob:",
    'Cache-Control':key==='/index.html'?'private, no-store':'private, max-age=86400'}
  if(method==='HEAD')return new Response(null,{headers})
  const compressed=Uint8Array.from(atob(base64),c=>c.charCodeAt(0))
  const stream=new Response(compressed).body.pipeThrough(new DecompressionStream('gzip'))
  return new Response(stream,{headers})
}
async function dispatch(request,env){
  const url=new URL(request.url), method=request.method
  if(!url.pathname.startsWith('/api/'))return page(url.pathname,method)
  if(method!=='GET'){
    const origin=request.headers.get('origin'), source=request.headers.get('Sec-Fetch-Site')
    check(request.headers.get('X-Toolbox')==='1' && (!source || source==='same-origin') &&
      (!origin || origin===url.origin),'请求来源不正确',403)
  }
  const route=url.pathname.slice(5).split('/')
  check(route.length<=2,'地址不存在',404)
  const [table,key]=route
  if(table==='auth')return authRoute(request,env,key)
  const {id:account,email,space}=await identity(request,env)
  const ctx=dbFor(env,space)
  if(method==='GET'){
    if(table==='session'&&!key)return json({id:account,email})
    if(table==='blob')return download(ctx,url.searchParams)
    if(table==='import'&&key==='status')return json(await totals(ctx))
    check(!key,'地址不存在',404)
    return json(await list(ctx,table))
  }
  if(table==='import'){
    if(key==='blob'&&method==='PUT')return importBlob(ctx,request,url.searchParams)
    check(method==='POST','导入操作不正确',405)
    return json({status:await save(ctx,key,await body(request),true)})
  }
  if(method==='POST' && !key && ['vault_files','attachments'].includes(table))return upload(ctx,request,url.searchParams,table==='attachments')
  if(method==='PUT'){
    const row=await body(request)
    if(table==='tools'&&!key || table==='knowledge_items'&&key==='order')await order(ctx,table,row)
    else {
      check(!row.id||row.id===key,'编号不匹配')
      await save(ctx,table,{...row,id:id(key)})
    }
  } else if(method==='DELETE')await remove(ctx,table,key)
  else throw new UserError('不支持此操作',405)
  return json({ok:true})
}
export default {async fetch(request,env) {
  try{return await dispatch(request,env)}
  catch(e){
    if(e instanceof UserError)return json({error:e.message},e.status)
    console.error('Toolbox operation failed',request.method,new URL(request.url).pathname.split('/')[2],e?.name)
    return json({error:'云端服务暂时无法完成此操作，请稍后重试'},500)
  }
}}
