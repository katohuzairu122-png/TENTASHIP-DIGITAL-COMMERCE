"""Structural HTML and locale checks only; not a browser/axe accessibility audit."""
from collections import Counter
from html.parser import HTMLParser
from pathlib import Path
from tcdc.global_ops import LABELS,registry

class Audit(HTMLParser):
    def __init__(self):
        super().__init__();self.ids=[];self.labels=[];self.controls=[];self.label_depth=0;self.lang=None;self.headings=0;self.title=False;self.main=0;self.viewport=False
    def handle_starttag(self,tag,attrs):
        a=dict(attrs)
        if 'id' in a:self.ids.append(a['id'])
        if tag=='html':self.lang=a.get('lang')
        if tag=='h1':self.headings+=1
        if tag=='title':self.title=True
        if tag=='main':self.main+=1
        if tag=='meta' and a.get('name')=='viewport':self.viewport=True
        if tag=='label':
            self.label_depth+=1
            if a.get('for'):self.labels.append(a['for'])
        if tag in ('input','textarea','select') and a.get('type') not in ('hidden','submit','button','reset'):
            self.controls.append((tag,a,self.label_depth>0))
    def handle_endtag(self,tag):
        if tag=='label':self.label_depth=max(0,self.label_depth-1)
    def verify(self):
        assert self.lang and self.headings==1 and self.main==1 and self.title and self.viewport
        assert not [k for k,v in Counter(self.ids).items() if v>1],self.ids
        assert set(self.labels)<=set(self.ids),self.labels
        for tag,a,wrapped in self.controls:
            assert wrapped or a.get('id') in self.labels or a.get('aria-label') or a.get('aria-labelledby'),(tag,a)

for p in sorted(Path('tcdc/static').glob('*.html')):
    audit=Audit();audit.feed(p.read_text());audit.verify();print('PASS static shell',p.name,'controls',len(audit.controls))
for code in LABELS:
    r=registry(code);assert set(r['labels'])==set(LABELS['en']);assert all(isinstance(x,str) and x.strip() for x in r['labels'].values());assert r['direction']==('rtl' if code=='ar' else 'ltr');assert r['translation_status']=='provisional_unreviewed';print('PASS regional dictionary',code,len(r['labels']),'labels',r['direction'])
print('LIMIT static controls and locale key coverage only; no dynamic DOM, screen reader, contrast, layout or translation quality certification')
