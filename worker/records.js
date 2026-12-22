import {check, date, now, id, str, webUrl, protect} from './util.js'
import {DEFAULT_TOOLS} from '../src/data/types.ts'
import {sanitizeFileName} from '../src/utils/vault.ts'
import {attachments,importVault,removeObjects} from './files.js'

const sorts={
  tools:'sort_order', knowledge_items:'sort_order,created_at', notes:'updated_at DESC',
  vault_files:'created_at DESC', api_configs:'created_at', image_records:'created_at DESC LIMIT 24'
}
const tables=Object.keys(sorts)
function tableName(value) {
  check(tables.includes(value),'无此数据表',404)
  return value
}
function position(value){return Number.isSafeInteger(value)?value:0}
const countChanges=result=>Number(result.meta.changes)>0
async function seedTools(ctx) {
  await ctx.db.batch(DEFAULT_TOOLS.map(t=>ctx.q(
    'INSERT OR IGNORE INTO tools(user_id,id,type,name,icon,sort_order) VALUES(?,?,?,?,?,?)',
    ctx.owner,t.id,t.type,t.name,t.icon,t.sort_order)))
}
export async function totals(ctx) {
  const values=await ctx.db.batch(tables.map(t=>ctx.q('SELECT count(*) AS n FROM '+t+' WHERE user_id=?',ctx.owner)))
  return Object.fromEntries(tables.map((t,i)=>[t,values[i].results[0].n]))
}
export async function list(ctx,table){
  const stmt=ctx.q('SELECT * FROM '+tableName(table)+' WHERE user_id=? ORDER BY '+sorts[table],ctx.owner)
  let {results}=await stmt.all()
  if(table==='tools' && results.length<DEFAULT_TOOLS.length){
    await seedTools(ctx)
    results=(await stmt.all()).results
  }
  for(const row of results){
    delete row.user_id
    delete row.customized
    delete row.source_id
    if(table==='notes'){
      row.pinned=!!row.pinned
      row.attachments=JSON.parse(row.attachments)
    }
    if(row.content_path){
      const o=await ctx.bucket.get(ctx.prefix+row.content_path)
      check(o,'缺少大文件正文，请稍后重试',503)
      const content=await o.json()
      if(table==='notes')row.content=content.content
      if(table==='image_records')Object.assign(row,content)
    }
    delete row.content_path
    if(table==='api_configs')row.api_key=await protect(ctx,row.id,row.api_key,true)
  }
  return results
}
export async function order(ctx,table,rows){
  check(Array.isArray(rows) && rows.length<=10000,'排序列表无效')
  const ids=rows.map(r=>id(r.id))
  check(new Set(ids).size===ids.length,'排序列表有重复')
  if(table==='tools'){
    const valid=(await list(ctx,table)).map(x=>x.id)
    check(ids.length===valid.length && ids.every(v=>valid.includes(v)),'工具列表已更新，请刷新')
  }else check(table==='knowledge_items')
  if(!ids.length)return
  const sql='UPDATE '+table+' SET sort_order=cast(j.key as integer)'+(table==='tools'?',customized=1':'')+
    ' FROM json_each(?) j WHERE user_id=? AND '+table+'.id=j.value'
  await ctx.q(sql,JSON.stringify(ids),ctx.owner).run()
}
async function importTool(ctx,row){
  const tool=DEFAULT_TOOLS.find(t=>t.type===row.type)
  check(tool,'未知工具类型')
  const result=await ctx.q('INSERT INTO tools (user_id,id,type,name,icon,sort_order,source_id) VALUES(?,?,?,?,?,?,?) '+
    'ON CONFLICT(user_id,type) DO UPDATE SET name=excluded.name,icon=excluded.icon,sort_order=excluded.sort_order,source_id=excluded.source_id '+
    'WHERE tools.customized=0 AND tools.source_id IS NULL',ctx.owner,tool.id,tool.type,str(row.name||tool.name),str(row.icon||tool.icon),position(row.sort_order),id(row.id)).run()
  return countChanges(result)?'inserted':'skipped'
}
function picture(value) {
  check(typeof value==='string' && (/^data:image\/(?:jpeg|png|webp|gif|jpg);base64,/i.test(value)||/^https?:\/\//i.test(value)),'无效图片')
  return value
}
async function fields(ctx,table,row,legacy){
  const created_at=date(row.created_at)
  switch(table){
    case 'knowledge_items':
      return {tool_id:DEFAULT_TOOLS.find(t=>t.type==='knowledge_base').id, name:str(row.name,4096),url:webUrl(row.url),sort_order:position(row.sort_order),created_at}
    case 'notes':
      return {title:str(row.title??'',16384,true),content:str(row.content??'',16000000,true),content_path:null,pinned:row.pinned?1:0,
        attachments:await attachments(ctx,row,legacy),created_at,updated_at:legacy?date(row.updated_at||created_at):now()}
    case 'api_configs':
      check(['openai','stability','custom'].includes(row.provider),'不支持此服务商')
      return {provider:row.provider,name:str(row.name),api_key:await protect(ctx,row.id,row.api_key),base_url:row.base_url?webUrl(row.base_url):'',model:str(row.model||'',1024,true),created_at}
    case 'image_records':
      check(['local','ai'].includes(row.engine),'图片类型有误')
      return {style_name:str(row.style_name,4096,true),engine:row.engine,original_url:picture(row.original_url),result_url:picture(row.result_url),content_path:null,created_at}
    case 'vault_files':
      check(legacy)
      return importVault(ctx,{...row,created_at})
  }
}
async function separateLargeContent(ctx,table,record){
  if(table!=='notes' && table!=='image_records')return
  const keys=table==='notes'?['content']:['original_url','result_url']
  const payload=JSON.stringify(Object.fromEntries(keys.map(k=>[k,record[k]])))
  if(new TextEncoder().encode(payload).length<192000)return
  record.content_path='large/'+crypto.randomUUID()
  await ctx.bucket.put(ctx.prefix+record.content_path,payload,{httpMetadata:{contentType:'application/json'}})
  for(const key of keys)record[key]=''
}
export async function save(ctx,table,row,legacy=false){
  tableName(table)
  const key=id(row.id)
  if(table==='tools'){
    check(legacy)
    return importTool(ctx,row)
  }
  const old=await ctx.q('SELECT * FROM '+table+' WHERE user_id=? AND id=?',ctx.owner,key).first()
  if(legacy && old){
    if(table==='api_configs' && !old.api_key && row.api_key) {
      // 只允许给同一目标端点的空配置补密钥，避免将原密钥交给已修改的网址。
      check(old.base_url===(row.base_url||'') && old.provider===row.provider,'服务地址已更改，未导入原密钥',409)
      const encrypted=await protect(ctx,key,row.api_key)
      const done=await ctx.q("UPDATE api_configs SET api_key=? WHERE user_id=? AND id=? AND api_key='' AND base_url=? AND provider=?",encrypted,ctx.owner,key,old.base_url,old.provider).run()
      return countChanges(done)?'updated':'skipped'
    }
    return 'skipped'
  }
  if(table==='vault_files' && !legacy) {
    check(old,'文件不存在',404)
    await ctx.q('UPDATE vault_files SET name=? WHERE user_id=? AND id=?',sanitizeFileName(str(row.name,1024)),ctx.owner,key).run()
    return 'updated'
  }
  const record=await fields(ctx,table,row,legacy)
  await separateLargeContent(ctx,table,record)
  const names=Object.keys(record).filter(k=>k!=='id')
  const setters=names.filter(k=>k!=='created_at').map(k=>k+'=excluded.'+k).join(',')
  const sql='INSERT INTO '+table+' (user_id,id,'+names.join(',')+') VALUES(?,?'+',?'.repeat(names.length)+') ON CONFLICT(user_id,id) DO '+(legacy?'NOTHING':'UPDATE SET '+setters)
  const result=await ctx.q(sql,ctx.owner,key,...names.map(k=>record[k])).run()
  if(!countChanges(result)){
    if(record.content_path)await removeObjects(ctx,[record.content_path])
    return 'skipped'
  }
  if(old?.content_path)await removeObjects(ctx,[old.content_path])
  return old?'updated':'inserted'
}
export async function remove(ctx,table,key) {
  tableName(table)
  check(table!=='tools')
  if(!key)check(table==='image_records')
  const args=key?[ctx.owner,id(key)]:[ctx.owner]
  const cols=table==='notes'?'content_path,attachments':table==='image_records'?'content_path':table==='vault_files'?'path':'id'
  const {results}=await ctx.q('DELETE FROM '+table+' WHERE user_id=?'+(key?' AND id=?':'')+' RETURNING '+cols,...args).all()
  const paths=results.flatMap(r=>[r.path,r.content_path,...(r.attachments?JSON.parse(r.attachments).map(a=>a.path):[])])
  await removeObjects(ctx,paths)
}
