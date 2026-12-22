#!/usr/bin/env python3
"""Read-only report: English literals wrapped for translation vs. the message catalogue (TCDC-68).

Counts only what is wrapped with L('...') in the localized pages; it is a coverage indicator, not a
translation-quality or WCAG statement. Exit 1 if a wrapped literal has no fr/ar translation.
"""
import json, re, sys, pathlib
root = pathlib.Path(__file__).resolve().parent.parent / 'tcdc' / 'static'
cat = (root / 'i18n-messages.js').read_text(encoding='utf-8')
rows = []
for m in re.finditer(r'TCDC_I18N\.messages\((\[.*?\])\);', cat, re.S):
    rows += json.loads(m.group(1))
known = {r[0] for r in rows}
missing = []
for name in ('pcom-identity.js', 'requests.js'):
    src = (root / name).read_text(encoding='utf-8')
    used = {u.replace("\\'", "'") for u in re.findall(r"\bL\('((?:[^'\\\n]|\\.)*)'", src)}
    miss = sorted(u for u in used if u not in known)
    missing += miss
    print(f'{name}: wrapped={len(used)} untranslated={len(miss)}')
print(f'catalogue messages={len(rows)}')
for m in missing:
    print('MISSING:', m)
sys.exit(1 if missing else 0)
