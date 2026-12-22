#!/usr/bin/env python3
import os, json, base64, subprocess, urllib.request, urllib.error
from concurrent.futures import ThreadPoolExecutor, as_completed

TOKEN = os.environ['GH_TOKEN']
OWNER, REPO = 'DeerAnna1', 'My-Tool'
API = 'https://api.github.com'
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

def req(method, path, body=None, retries=3):
    url = f'{API}{path}'
    data = json.dumps(body).encode() if body is not None else None
    for attempt in range(retries):
        try:
            r = urllib.request.Request(url, data=data, method=method, headers={
                'Authorization': f'Bearer {TOKEN}',
                'Accept': 'application/vnd.github+json',
                'Content-Type': 'application/json',
                'User-Agent': 'toolbox-upload'
            })
            with urllib.request.urlopen(r, timeout=60) as resp:
                return json.loads(resp.read().decode())
        except urllib.error.HTTPError as e:
            err = e.read().decode()[:300]
            if attempt == retries - 1:
                raise RuntimeError(f'{method} {path} -> HTTP {e.code}: {err}')
        except Exception as e:
            if attempt == retries - 1:
                raise RuntimeError(f'{method} {path} -> {e}')

# 1. 从 git 获取要上传的文件列表
files = subprocess.check_output(['git', '-C', ROOT, 'ls-files'], text=True).splitlines()
files = [f for f in files if f.strip()]
print(f'待上传文件: {len(files)} 个')

# 2. 并发创建 blobs
def make_blob(path):
    with open(os.path.join(ROOT, path), 'rb') as f:
        content = base64.b64encode(f.read()).decode()
    res = req('POST', f'/repos/{OWNER}/{REPO}/git/blobs', {'content': content, 'encoding': 'base64'})
    return path, res['sha']

blobs = {}
with ThreadPoolExecutor(max_workers=8) as ex:
    futs = {ex.submit(make_blob, p): p for p in files}
    for i, fut in enumerate(as_completed(futs), 1):
        path, sha = fut.result()
        blobs[path] = sha
        if i % 10 == 0 or i == len(files):
            print(f'  blob {i}/{len(files)}')
print(f'blob 创建完成: {len(blobs)} 个')

# 3. 获取 main 当前 commit sha（.gitignore 测试上传产生的）
try:
    ref = req('GET', f'/repos/{OWNER}/{REPO}/git/ref/heads/main')
    parent_sha = ref['object']['sha']
    print(f'base commit: {parent_sha[:8]}')
except Exception as e:
    print(f'获取 base 失败（可能空仓库）: {e}')
    parent_sha = None

# 4. 创建 tree（覆盖全部文件）
entries = [{'path': p, 'mode': '100644', 'type': 'blob', 'sha': blobs[p]} for p in files]
tree = req('POST', f'/repos/{OWNER}/{REPO}/git/trees', {'base_tree': parent_sha, 'tree': entries} if parent_sha else {'tree': entries})
print(f'tree 创建完成: {tree["sha"][:8]}')

# 5. 创建 commit
commit_body = {'message': 'Initial commit: 个人工具箱（知识库/备忘录/宝库/图片制作）', 'tree': tree['sha']}
if parent_sha:
    commit_body['parents'] = [parent_sha]
commit = req('POST', f'/repos/{OWNER}/{REPO}/git/commits', commit_body)
print(f'commit 创建完成: {commit["sha"][:8]}')

# 6. 更新 main 引用
if parent_sha:
    updated = req('PATCH', f'/repos/{OWNER}/{REPO}/git/refs/heads/main', {'sha': commit['sha'], 'force': False})
else:
    updated = req('POST', f'/repos/{OWNER}/{REPO}/git/refs', {'ref': 'refs/heads/main', 'sha': commit['sha']})
print(f'ref 更新完成: {updated["object"]["sha"][:8]}')
print('DONE')
