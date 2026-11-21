"""Deploy webdeploy/ to the Vercel project tuna-republik-pos-app (production) using the saved CLI login.
Usage: python3 deploy.py   (run from anywhere; deploys the files next to this script)"""
import hashlib, json, os, sys, urllib.request, urllib.error

TEAM = 'team_6uUJBwB5MYzOEawG3ATxOMYd'
PROJECT = 'prj_tw2xkf4nXXJ83FGX7QJo3UFmly8u'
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

root = os.path.dirname(os.path.abspath(__file__))
if '--check' in sys.argv:
    s, u = api('GET', '/v2/user'); print('user', s, (u.get('user') or {}).get('username'))
    s, p = api('GET', f'/v9/projects/{PROJECT}?teamId={TEAM}'); print('project', s, p.get('name'))
    sys.exit(0)

files = ['index.html', 'vercel.json'] + [f'app/p{i:02d}.txt' for i in range(1, 13)]
entries = []
for f in files:
    data = open(os.path.join(root, f), 'rb').read()
    sha = hashlib.sha1(data).hexdigest()
    s, r = api('POST', f'/v2/files?teamId={TEAM}', raw=data, headers={'x-vercel-digest': sha, 'Content-Length': str(len(data)), 'Content-Type': 'application/octet-stream'})
    print('upload', f, len(data), s, '' if s == 200 else r)
    if s != 200: sys.exit(1)
    entries.append({'file': f, 'sha': sha, 'size': len(data)})

s, d = api('POST', f'/v13/deployments?teamId={TEAM}&forceNew=1', body={'name': 'tuna-republik-pos-app', 'project': PROJECT, 'target': 'production', 'files': entries})
print('deploy', s, json.dumps({k: d.get(k) for k in ('id', 'url', 'readyState', 'target', 'error')}))
