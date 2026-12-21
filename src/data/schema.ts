/**
 * 数据库初始化脚本（Supabase SQL Editor 执行一次，可重复执行/幂等）
 * 独立成模块：不依赖 supabase-js，应用内可随时复制查看
 *
 * 宝库文件存放策略：文件本体走 Supabase Storage（私有桶 vault），
 * 数据库只存元数据，路径固定为 "{user_id}/{file_id}.{ext}"，
 * Storage 策略据此保证「只能读写自己目录」，与数据库 RLS 形成双层隔离。
 */
export const SCHEMA_SQL = `-- ===== 个人工具箱 · 数据库初始化脚本 =====
-- 用法：Supabase 控制台 → SQL Editor → 新建查询 → 粘贴全部 → Run
-- 本脚本可重复执行（幂等）：多跑几次也不会报错，只会刷新策略

-- ---------- 1. 数据表 ----------

create table if not exists public.tools (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  type text not null,
  name text not null,
  icon text,
  sort_order int not null default 0
);

create table if not exists public.knowledge_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  tool_id text not null,
  name text not null,
  url text not null,
  sort_order int not null default 0,
  created_at timestamptz not null default now()
);

-- 宝库：文件元数据（文件本体存在 Storage 的 vault 桶里）
create table if not exists public.vault_files (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  mime text not null default 'application/octet-stream',
  size bigint not null default 0,
  storage text not null default 'bucket',
  path text,
  created_at timestamptz not null default now()
);

-- 兼容更早版本建过的表：补齐缺失列
alter table public.vault_files add column if not exists path text;
alter table public.vault_files add column if not exists storage text not null default 'bucket';

create index if not exists vault_files_user_created_idx
  on public.vault_files (user_id, created_at desc);

-- 备忘录：Markdown 正文 + 置顶 + 附件清单（附件本体同样存在 vault 桶的 notes 子目录）
create table if not exists public.notes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null default '',
  content text not null default '',
  pinned boolean not null default false,
  attachments jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 兼容更早版本：补齐缺失列
alter table public.notes add column if not exists pinned boolean not null default false;
alter table public.notes add column if not exists attachments jsonb not null default '[]'::jsonb;
alter table public.notes add column if not exists updated_at timestamptz not null default now();

create index if not exists notes_user_updated_idx
  on public.notes (user_id, updated_at desc);

create table if not exists public.api_configs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null,
  name text not null,
  api_key text not null,
  base_url text not null,
  model text,
  created_at timestamptz not null default now()
);

create table if not exists public.image_records (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  style_name text not null,
  engine text not null,
  original_url text not null,
  result_url text not null,
  created_at timestamptz not null default now()
);

-- ---------- 2. 行级安全：每个人只能读写自己的数据 ----------

alter table public.tools enable row level security;
alter table public.knowledge_items enable row level security;
alter table public.vault_files enable row level security;
alter table public.notes enable row level security;
alter table public.api_configs enable row level security;
alter table public.image_records enable row level security;

drop policy if exists "own tools" on public.tools;
create policy "own tools" on public.tools
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "own knowledge" on public.knowledge_items;
create policy "own knowledge" on public.knowledge_items
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "own vault files" on public.vault_files;
create policy "own vault files" on public.vault_files
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "own notes" on public.notes;
create policy "own notes" on public.notes
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "own api configs" on public.api_configs;
create policy "own api configs" on public.api_configs
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "own image records" on public.image_records;
create policy "own image records" on public.image_records
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- ---------- 3. 宝库存储桶（私有）+ 目录级隔离策略 ----------
-- 若下面两段报错（个别项目权限不同），请手动操作：
--   Storage → New bucket → 名称填 vault → 保持 Private 不勾选 public

do $$
begin
  insert into storage.buckets (id, name, public)
  values ('vault', 'vault', false)
  on conflict (id) do nothing;
exception when others then
  raise notice '存储桶创建被跳过（可手动新建）：%', sqlerrm;
end $$;

do $$
begin
  execute 'drop policy if exists "vault own objects" on storage.objects';
  execute 'create policy "vault own objects" on storage.objects for all to authenticated '
       || 'using (bucket_id = ''vault'' and (storage.foldername(name))[1] = auth.uid()::text) '
       || 'with check (bucket_id = ''vault'' and (storage.foldername(name))[1] = auth.uid()::text)';
exception when others then
  raise notice 'storage 策略创建被跳过：%', sqlerrm;
end $$;
`
