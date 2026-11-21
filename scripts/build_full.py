"""Rebuild the full Tuna Republik POS app (one HTML file) at any patch level, straight from this repository.

Usage (from the repository root):
  python3 scripts/build_full.py            -> newest patch level, checked against the loader's SHA-256
  python3 scripts/build_full.py 150        -> the app as it was after patch150 (any level 0..newest)
  python3 scripts/build_full.py --verify   -> rebuild the newest level and only report whether it matches

The result goes to dist/tuna-republik-pNNN.html (dist/ is not committed). It is the same page the website
loader builds in the browser: app/p01..p12.txt joined, then app/patch.txt, patch2.txt … patchN.txt applied.
Open it from a local web server, or use it as a readable record of exactly what that version contained.
"""
import hashlib, os, re, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RX = re.compile(r'@@TRP-FIND@@\n([\s\S]*?)@@TRP-REPLACE@@\n([\s\S]*?)@@TRP-END@@\n')
rd = lambda p: open(os.path.join(ROOT, p), encoding='utf-8', newline='').read()


def apply(h, text, name):
    for k, m in enumerate(RX.finditer(text)):
        f, r = m.group(1), m.group(2)
        i = h.find(f)
        if i < 0 or h.find(f, i + 1) >= 0:
            sys.exit(f'{name}: change {k + 1} does not fit')
        h = h[:i] + r + h[i + len(f):]
    return h


def patch_names(n):
    return ['app/patch.txt'] + [f'app/patch{i}.txt' for i in range(2, n + 1)] if n >= 1 else []


def newest():
    return max(int(m.group(1) or 1) for f in os.listdir(os.path.join(ROOT, 'app')) if (m := re.fullmatch(r'patch(\d*)\.txt', f)))


def loader_wants():
    """SHA-256 values the live loader (index.html) expects, keyed by patch level."""
    src = rd('index.html')
    return {int(n): w for n, w in re.findall(r"upto\((\d+)\), want: '([0-9a-f]{64})'", src)}


def main():
    args = [a for a in sys.argv[1:] if not a.startswith('--')]
    n = int(args[0]) if args else newest()
    html = ''.join(rd(f'app/p{i:02d}.txt') for i in range(1, 13))
    for p in patch_names(n):
        html = apply(html, rd(p), p)
    digest = hashlib.sha256(html.encode()).hexdigest()
    want = loader_wants().get(n)
    status = 'MATCHES the live loader' if want == digest else ('DOES NOT MATCH the live loader' if want else 'no loader checksum for this level')
    print(f'patch level {n}: sha256 {digest} ({status}), {len(html.encode())} bytes')
    if '--verify' in sys.argv:
        sys.exit(0 if want == digest else 1)
    os.makedirs(os.path.join(ROOT, 'dist'), exist_ok=True)
    out = os.path.join(ROOT, 'dist', f'tuna-republik-p{n:03d}.html')
    open(out, 'w', encoding='utf-8', newline='').write(html)
    print('written', os.path.relpath(out, ROOT))
    if want and want != digest:
        sys.exit(1)


main()
