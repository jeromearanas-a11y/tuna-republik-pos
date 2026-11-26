"""Deploy the stand-alone TR Discount app (this folder) to the Vercel project tr-discount (production, tr-discount.vercel.app)
using the saved Vercel CLI login, like ../deploy.py. Files: index.html, logo.jpg, robots.txt, vercel.json and ../app/supabase.js.
Usage: python3 tr-discount/deploy.py        (index.html is built from app.tmpl.html first: see README.txt)"""
import hashlib, json, os, sys, urllib.request, urllib.error
TEAM = 'team_6uUJBwB5MYzOEawG3ATxOMYd'
PROJECT = 'prj_I5ZIgeCZbdxCue7qyPvpXiQdLE04'
AUTH = os.path.expanduser('~/.vercel/auth.json')
alt = os.path.expanduser('~/Library/Application Support/com.vercel.cli/auth.json')
token = json.load(open(AUTH if os.path.exists(AUTH) and 'token' in open(AUTH).read() else alt))['token']
def api(method, path, body=None, headers=None, raw=None):
    req = urllib.request.Request('https://api.vercel.com' + path, method=method, data=raw if raw is not None else (json.dumps(body).encode() if body is not None else None))
    req.add_header('Authorization', 'Bearer ' + token)
    if raw is None and body is not None: req.add_header('Content-Type', 'application/json')
    for k, v in (headers or {}).items(): req.add_header(k, v)
    try:
        with urllib.request.urlopen(req) as r: return r.status, json.loads(r.read() or b'{}')
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read() or b'{}')
here = os.path.dirname(os.path.abspath(__file__))
files = {'index.html': 'index.html', 'logo.jpg': 'logo.jpg', 'robots.txt': 'robots.txt', 'vercel.json': 'vercel.json', 'supabase.js': '../app/supabase.js'}
entries = []
for name, src in files.items():
    data = open(os.path.join(here, src), 'rb').read()
    sha = hashlib.sha1(data).hexdigest()
    s, r = api('POST', f'/v2/files?teamId={TEAM}', raw=data, headers={'x-vercel-digest': sha, 'Content-Length': str(len(data)), 'Content-Type': 'application/octet-stream'})
    print('upload', name, len(data), sha, s, '' if s == 200 else r)
    if s != 200: sys.exit(1)
    entries.append({'file': name, 'sha': sha, 'size': len(data)})
s, d = api('POST', f'/v13/deployments?teamId={TEAM}&forceNew=1', body={'name': 'tr-discount', 'project': PROJECT, 'target': 'production', 'files': entries, 'projectSettings': {'framework': None}})
print('deploy', s, json.dumps({k: d.get(k) for k in ('id', 'url', 'readyState', 'target', 'alias', 'error')}))
