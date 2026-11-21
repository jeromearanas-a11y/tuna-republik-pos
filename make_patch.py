"""Make the next website patch: diff the current web build (base parts + patches 1..N) against the artifact build.

Usage: python3 make_patch.py N WANT_N   ->  writes app/patch{N+1}.txt and prints the new stage's SHA-256 and the patch sha1.
Base parts (p01..p12) are read from BASE (download them from the live site with curl if that folder is gone).
"""
import difflib, hashlib, re, sys, os

HERE = os.path.dirname(os.path.abspath(__file__))
BASE = '/private/tmp/claude-501/-Users-jeromearanas--claude-spares-spare-bAsZmM/9554f1b9-9367-4fe1-a4df-fb712fd54860/scratchpad/vercel-live/app/'
ART = os.path.join(HERE, '..', 'artifact-publish', 'tuna-republik.html')
RX = re.compile(r'@@TRP-FIND@@\n([\s\S]*?)@@TRP-REPLACE@@\n([\s\S]*?)@@TRP-END@@\n')

rd = lambda p: open(p, encoding='utf-8', newline='').read()
sha = lambda s: hashlib.sha256(s.encode()).hexdigest()


def apply(h, t):
    n = 0
    for m in RX.finditer(t):
        f, r = m.group(1), m.group(2)
        i = h.find(f)
        assert i >= 0 and h.find(f, i + 1) < 0, ('hunk does not fit', n)
        h = h[:i] + r + h[i + len(f):]
        n += 1
    return h, n


def main():
    n, want = int(sys.argv[1]), sys.argv[2]
    h = ''.join(rd(BASE + 'p%02d.txt' % i) for i in range(1, 13))
    for name in ['patch'] + ['patch%d' % i for i in range(2, n + 1)]:
        h, _ = apply(h, rd(os.path.join(HERE, 'app', name + '.txt')))
    assert sha(h) == want, 'current web build does not match WANT_%d' % n
    art = rd(ART).split('\n')
    cur = h.split('\n')
    assert art[-1] == '' and cur[-1] == '</body></html>'
    assert art[-2] == '', 'artifact build should end with a blank line'
    tgt = [cur[0]] + art[1:-1] + ['</body></html>']   # web keeps its own head line and closing tags
    target = '\n'.join(tgt)
    sm = difflib.SequenceMatcher(None, cur, tgt, autojunk=True)
    out = ''
    ops = [o for o in sm.get_opcodes() if o[0] != 'equal']
    hh, prev_end = h, 0   # hunks apply one after another, so each find must be unique in the text as patched so far
    k = 0
    while k < len(ops):
        tag, i1, i2, j1, j2 = ops[k]
        next_start = ops[k + 1][1] if k + 1 < len(ops) else len(cur)
        found = None
        for grow in range(0, max(i1 - prev_end, next_start - i2) + 1):   # widen up and down, never into another hunk
            a, b = max(prev_end, i1 - grow), min(next_start, i2 + grow)
            find = '\n'.join(cur[a:b]) + '\n'
            if b > a and hh.count(find) == 1:
                found = (a, b, find)
                break
        if not found and k + 1 < len(ops):   # too close to the next change: merge the two into one hunk
            n2 = ops[k + 1]; ops[k:k + 2] = [('replace', i1, n2[2], j1, n2[4])]; continue
        assert found, ('no unique anchor for hunk', k)
        k += 1
        a, b, find = found
        body = cur[a:i1] + tgt[j1:j2] + cur[i2:b]
        repl = '\n'.join(body) + '\n' if body else ''
        hh = hh.replace(find, repl, 1)
        prev_end = i2
        out += '@@TRP-FIND@@\n' + find + '@@TRP-REPLACE@@\n' + repl + '@@TRP-END@@\n'
    res, k = apply(h, out)
    assert res == target, 'patch does not reproduce the artifact build'
    assert '\\u' not in out, 'no \\u escapes (the Vercel connector decodes them)'
    p = os.path.join(HERE, 'app', 'patch%d.txt' % (n + 1))
    open(p, 'w', encoding='utf-8', newline='').write(out)
    print('hunks', k, 'WANT_%d' % (n + 1), sha(target))
    print('patch%d.txt sha1' % (n + 1), hashlib.sha1(out.encode()).hexdigest(), len(out.encode()), 'backslashes', out.count('\\'))


main()
