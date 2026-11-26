"""Build tr-discount/index.html from app.tmpl.html: fills in the POS's public Supabase key (from ../app/cloud4.js).
The default logo is logo.jpg next to it. Usage: python3 tr-discount/build.py"""
import os, re
here = os.path.dirname(os.path.abspath(__file__))
s = open(os.path.join(here, 'app.tmpl.html'), encoding='utf-8').read()
key = re.search(r"const KEY = '([^']+)'", open(os.path.join(here, '..', 'app', 'cloud4.js'), encoding='utf-8').read()).group(1)
assert s.count('__KEY__') == 1
open(os.path.join(here, 'index.html'), 'w', encoding='utf-8').write(s.replace('__KEY__', key))
print('built index.html')
