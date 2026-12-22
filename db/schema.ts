import { sqliteTable, text, integer, primaryKey, uniqueIndex, index } from 'drizzle-orm/sqlite-core'

const row = () => ({user_id: text().notNull(), id: text().notNull()})
const created = () => text("created_at").notNull()
export const tools = sqliteTable('tools', {
  ...row(), type:text().notNull(), name:text().notNull(), icon:text().notNull(),
  sort_order:integer().notNull(), source_id:text(), customized:integer().notNull().default(0)
}, t=>[primaryKey({columns:[t.user_id,t.id]}),uniqueIndex('tool_type').on(t.user_id,t.type)])

export const knowledge = sqliteTable('knowledge_items', {
  ...row(), tool_id:text().notNull(), name:text().notNull(), url:text().notNull(),
  sort_order:integer().notNull(), created_at:created()
}, t=>[primaryKey({columns:[t.user_id,t.id]}),index('knowledge_order').on(t.user_id,t.sort_order)])

export const notes = sqliteTable('notes', {
  ...row(), title:text().notNull(), content:text().notNull(), content_path:text(),
  pinned:integer({mode:'boolean'}).notNull(), attachments:text().notNull(),
  created_at:created(), updated_at:text().notNull()
}, t=>[primaryKey({columns:[t.user_id,t.id]}),index('note_date').on(t.user_id,t.updated_at)])

export const vault = sqliteTable('vault_files', {
  ...row(), name:text().notNull(), mime:text().notNull(), size:integer().notNull(),
  path:text().notNull(), storage:text().notNull().default('bucket'), created_at:created()
}, t=>[primaryKey({columns:[t.user_id,t.id]}),uniqueIndex('vault_path').on(t.user_id,t.path)])

export const configs = sqliteTable('api_configs', {
  ...row(), provider:text().notNull(), name:text().notNull(), api_key:text().notNull(),
  base_url:text().notNull(), model:text().notNull(), created_at:created()
}, t=>[primaryKey({columns:[t.user_id,t.id]})])

export const images = sqliteTable('image_records', {
  ...row(), style_name:text().notNull(), engine:text().notNull(), original_url:text().notNull(),
  result_url:text().notNull(), content_path:text(), created_at:created()
}, t=>[primaryKey({columns:[t.user_id,t.id]}),index('image_date').on(t.user_id,t.created_at)])

// 首次访问后仅依据平台在本站签发的稳定账号标识绑定迁移数据。
export const ownerLink = sqliteTable('owner_link', {
  slot:text().primaryKey(), site_user_id:text().notNull().unique()
})

// space 是已有业务表 user_id 和私有对象目录的稳定标识，与登录邮箱解耦。
export const authUsers = sqliteTable('auth_users', {
  id:text().primaryKey(), space:text().notNull().unique(), email:text().notNull().unique(),
  password_hash:text().notNull(), recovery_hash:text(), created_at:integer().notNull()
})
export const authSessions = sqliteTable('auth_sessions', {
  token_hash:text().primaryKey(), user_id:text().notNull().references(()=>authUsers.id,{onDelete:'cascade'}),
  expires_at:integer().notNull()
},t=>[index('auth_session_user').on(t.user_id),index('auth_session_expiry').on(t.expires_at)])
export const authLimits = sqliteTable('auth_limits', {
  id:text().primaryKey(), attempts:integer().notNull(), expires_at:integer().notNull()
},t=>[index('auth_limit_expiry').on(t.expires_at)])
