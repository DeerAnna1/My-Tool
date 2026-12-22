import {check, id, validatePath, str, json, now} from './util.js'
import {sanitizeFileName,MAX_VAULT_FILE_SIZE} from '../src/utils/vault.ts'

const FALLBACK='application/octet-stream'
const NOTE_MAX=25*1024*1024
function mime(value) {
  if(typeof value==='string')value=value.split(';')[0].trim()
  return typeof value==='string' && /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/i.test(value) ? value : FALLBACK
}
function name(value) {return sanitizeFileName(str(value,1024))}
function checkSize(actual,limit) {
  check(Number.isSafeInteger(actual)&&actual>0,'上传的文件为空或缺少长度')
  check(actual<=limit,'文件超过 '+limit/(1024*1024)+' MB',413)
}

export async function upload(ctx,req,params,isNote) {
  const size=Number(req.headers.get('Content-Length'))
  checkSize(size,isNote?NOTE_MAX:MAX_VAULT_FILE_SIZE)
  const fileId=crypto.randomUUID()
  const path=isNote?'notes/'+id(params.get('note'))+'/'+fileId:'files/'+fileId
  const meta={id:fileId,path,size,name:name(params.get('name')),mime:mime(req.headers.get('content-type'))}
  const key=ctx.prefix+path
  await ctx.bucket.put(key,req.body,{httpMetadata:{contentType:meta.mime}})
  if(!isNote){
    meta.created_at=now()
    try {
      await ctx.q('INSERT INTO vault_files (user_id,id,path,size,name,mime,created_at) VALUES (?,?,?,?,?,?,?)',
        ctx.owner,fileId,path,size,meta.name,meta.mime,meta.created_at).run()
    } catch (error) {
      await ctx.bucket.delete(key)
      throw error
    }
  }
  return json(meta)
}

// 将旧路径保存在本站用户的独立前缀下，任何请求都不能选择目标用户。
function imported(path) {
  validatePath(path)
  check(path.includes('/'),'缺少原始文件目录')
  return 'import/'+path
}
export async function importBlob(ctx,req,params){
  const path=imported(params.get('path'))
  const key=ctx.prefix+path
  const size=Number(req.headers.get('Content-Length'))
  checkSize(size,MAX_VAULT_FILE_SIZE)
  const old=await ctx.bucket.head(key)
  if(old){
    check(old.size===size,'已存在同路径但长度不同的文件，请核对原文件',409)
    return json({status:'skipped',size})
  }
  const created=await ctx.bucket.put(key,req.body,{onlyIf:{etagDoesNotMatch:'*'},httpMetadata:{contentType:mime(req.headers.get('content-type'))}})
  if(!created)check((await ctx.bucket.head(key))?.size===size,'上传冲突，请重试',409)
  return json({status:created?'inserted':'skipped',size})
}

async function metadata(ctx,item,legacy,noteId){
  const path=legacy ? imported(item.path) : validatePath(item.path)
  const size=Number(item.size)
  checkSize(size,MAX_VAULT_FILE_SIZE)
  if(!legacy)check(path.startsWith('notes/'+noteId+'/') || path.startsWith('import/') && path.includes('/notes/'+noteId+'/'),'附件不属于这条笔记')
  if(legacy){
    const object=await ctx.bucket.head(ctx.prefix+path)
    check(object && object.size===size,'原文件未完整上传，请重试',409)
  }
  return {id:id(item.id), name:name(item.name), mime:mime(item.mime),size,path}
}
export async function importVault(ctx,row) {
  const meta=await metadata(ctx,row,true)
  meta.created_at=row.created_at
  return meta
}
export async function attachments(ctx,row,legacy) {
  const list=row.attachments??[]
  check(Array.isArray(list),'附件格式有误')
  const files=[]
  for(const item of list)files.push(await metadata(ctx,item,legacy,row.id))
  return JSON.stringify(files)
}
export async function download(ctx,params){
  const path=validatePath(params.get('path'))
  check(/^(notes|files|import)\//.test(path),'文件不存在',404)
  const object=await ctx.bucket.get(ctx.prefix+path)
  check(object,'文件不存在',404)
  return new Response(object.body,{headers:{
    'Content-Type':mime(object.httpMetadata?.contentType),
    'Content-Length':String(object.size),
    'Content-Disposition':'attachment',
    'Cache-Control':'private, no-store',
    'X-Content-Type-Options':'nosniff',
    'Content-Security-Policy':"default-src 'none'; sandbox"
  }})
}
export async function removeObjects(ctx,paths){
  const keys=paths.filter(Boolean).map(p=>ctx.prefix+validatePath(p))
  for(let i=0;i<keys.length;i+=100)await ctx.bucket.delete(keys.slice(i,i+100))
}
