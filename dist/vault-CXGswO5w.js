const x=`-- ===== 个人工具箱 · 数据库初始化脚本 =====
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
`;const w=1073741824,l=["jpg","jpeg","png","gif","webp","bmp","svg","ico","avif","heic"],s=["xlsx","xls","csv","ods"],r=["docx"],d=["md","markdown","mdx"],c=["html","htm"],p=["mp3","wav","ogg","m4a","flac","aac","weba"],f=["mp4","webm","ogv","mov","mkv","avi"],m=["zip","rar","7z","tar","gz","bz2"],_=["txt","log","ini","conf","cfg","properties","env","srt","vtt"],b=["json","xml","yml","yaml","toml","js","mjs","cjs","ts","tsx","jsx","vue","py","java","c","cpp","h","hpp","cs","go","rs","rb","php","swift","kt","scala","lua","r","dart","sql","sh","bash","zsh","bat","ps1","css","scss","less","sass"];function g(e){const t=/\.([a-z0-9]+)$/i.exec(e.trim());return t?t[1].toLowerCase():""}function v(e,t=""){const n=g(e),o=t.toLowerCase(),i=u=>u.includes(n);return i(l)||!n&&o.startsWith("image/")?"image":n==="pdf"||o==="application/pdf"?"pdf":i(r)||o.includes("wordprocessingml")?"word":i(d)?"markdown":i(s)||o.includes("spreadsheet")||o.includes("excel")?"sheet":i(c)?"html":i(p)||!n&&o.startsWith("audio/")?"audio":i(f)||!n&&o.startsWith("video/")?"video":i(m)?"archive":i(b)?"code":i(_)||!n&&o.startsWith("text/")?"text":!n&&(o.includes("json")||o.includes("xml"))?"code":"unsupported"}function k(e){return!e.name||!e.name.trim()?"文件名为空，无法上传":e.size===0?"不能上传空文件":e.size>52428800?`文件不能超过 ${a(52428800)}（当前 ${a(e.size)}）`:null}function y(e){return{image:"图片",pdf:"PDF",word:"Word 文档",markdown:"Markdown",sheet:"表格",text:"文本",code:"代码",html:"网页",audio:"音频",video:"视频",archive:"压缩包",unsupported:"文件"}[e]}function T(e){return{image:"Picture",pdf:"Document",word:"Tickets",markdown:"Notebook",sheet:"Grid",text:"Document",code:"Notebook",html:"Monitor",audio:"Headset",video:"VideoPlay",archive:"Box",unsupported:"Files"}[e]}function a(e){if(!e||e<0)return"0 B";if(e<1024)return`${e} B`;const t=["KB","MB","GB"];let n=e/1024,o=0;for(;n>=1024&&o<t.length-1;)n/=1024,o++;return`${n<10?n.toFixed(1):Math.round(n)} ${t[o]}`}function E(e){try{const t=new Date(e),n=o=>String(o).padStart(2,"0");return`${t.getFullYear()}-${n(t.getMonth()+1)}-${n(t.getDate())} ${n(t.getHours())}:${n(t.getMinutes())}`}catch{return e}}function $(e){try{const t=new Date(e),n=o=>String(o).padStart(2,"0");return`${t.getFullYear()}-${n(t.getMonth()+1)}-${n(t.getDate())} ${n(t.getHours())}:${n(t.getMinutes())}:${n(t.getSeconds())}`}catch{return e}}function h(e){return e.replace(/[\\/:*?"<>|\u0000-\u001f]/g,"_").trim()||"未命名文件"}async function j(e){const t=await e.arrayBuffer();for(const n of["utf-8","gbk","big5"])try{return new TextDecoder(n,{fatal:!0}).decode(t)}catch{}return new TextDecoder("utf-8").decode(t)}function L(e,t){const n=URL.createObjectURL(e),o=document.createElement("a");o.href=n,o.download=h(t),document.body.appendChild(o),o.click(),document.body.removeChild(o),setTimeout(()=>URL.revokeObjectURL(n),4e3)}function z(e){const t=URL.createObjectURL(e);window.open(t,"_blank","noopener"),setTimeout(()=>URL.revokeObjectURL(t),6e4)}export{x as S,w as V,a,E as b,T as c,j as d,g as e,$ as f,v as g,L as h,y as k,z as o,h as s,k as v};
