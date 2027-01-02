"""Local, versioned presentation configuration; no arbitrary CSS or remote media."""
import json,re,html
from .db import connect
from .identity import Identity,Fault,write,audit
from .catalogue import Catalogue
from .products import text,CURRENCIES

TEMPLATES=('grid','menu','editorial')
PALETTES={'teal':'#005b50','navy':'#233b65','plum':'#692b58','charcoal':'#30343b','terracotta':'#983d28'}
DEFAULT={'template':'grid','palette':'teal','brand_name':'','tagline':'','show_prices':True,'show_descriptions':True}

def normalize(v):
    if not isinstance(v,dict) or set(v)-set(DEFAULT)-{'business_link'}: raise Fault(400,'invalid_design')
    d={**DEFAULT,**{k:v[k] for k in DEFAULT if k in v}}
    if not isinstance(d['template'],str) or d['template'] not in TEMPLATES or not isinstance(d['palette'],str) or d['palette'] not in PALETTES: raise Fault(400,'invalid_design')
    for key,limit in [('brand_name',100),('tagline',180)]: d[key]=text(d[key],limit,True)
    if any(type(d[k]) is not bool for k in ('show_prices','show_descriptions')): raise Fault(400,'invalid_design')
    return d

def draft_design(c,b,k):
    r=c.execute('SELECT design FROM storefront_designs WHERE business_id=? AND catalogue_id=?',(b,k)).fetchone()
    return json.loads(r[0]) if r else None

class Storefront:
    def __init__(self,path): self.path=path
    def get(self,u,b,k):
        cat=Catalogue(self.path)
        with connect(self.path) as c:
            c.execute('BEGIN'); cat.auth(c,u,b); r=cat.get(c,b,k)
            return {'revision':r['revision'],'design':draft_design(c,b,k) or DEFAULT.copy(),'draft':cat.snapshot(c,b,k)}
    def replace(self,u,b,k,data):
        cat=Catalogue(self.path)
        with write(self.path) as c:
            cat.auth(c,u,b); r=cat.editable(c,b,k)
            if set(data)!={'expected_revision','design'} or type(data['expected_revision']) is not int: raise Fault(400,'revision_required')
            if data['expected_revision']!=r['revision']: raise Fault(409,'stale_revision')
            if not isinstance(data['design'],dict) or 'business_link' in data['design']: raise Fault(400,'invalid_design')
            d=normalize(data['design'])
            previous=draft_design(c,b,k) or {}
            if 'business_link' in previous: d['business_link']=previous['business_link']
            c.execute('INSERT INTO storefront_designs VALUES (?,?,?) ON CONFLICT(business_id,catalogue_id) DO UPDATE SET design=excluded.design',(b,k,json.dumps(d)))
            cat.bump(c,b,k); audit(c,b,u,'storefront.design.replace',k)
            return {'revision':r['revision']+1,'design':d}

def esc(v): return html.escape(str(v),quote=True)
def money(p):
    if not p: return 'Price on request'
    n=p['discount_minor'] if p['discount_minor'] is not None else p['amount_minor']; digits=CURRENCIES[p['currency']]; scale=10**digits
    return f"{p['currency']} {n//scale}"+(f".{n%scale:0{digits}d}" if digits else '')

def render(snap,commerce_url=None,*,item_base=None,store_home=None):
    from .media import image_markup
    d=normalize(snap.get('storefront',DEFAULT)); name=esc(snap['name']); brand=esc(d['brand_name'] or snap['name']); groups=[g for g in snap['groups'] if g['kind']=='category']; entries=snap['entries']; sections=[]
    def card(e):
        detail=e.get('details') or {}; desc=esc(detail.get('description','')); kind=esc(e['kind'].title()); price=esc(money(detail.get('price')))
        options=''.join('<li>'+esc(', '.join(f'{k}: {v}' for k,v in a['options'].items()))+'</li>' for a in detail.get('variants',[]))
        specs=''.join('<dt>'+esc(k)+'</dt><dd>'+esc(v)+'</dd>' for k,v in detail.get('specifications',{}).items())
        item_link='<p><a href="'+esc(item_base+e['id'])+'">Open item link</a></p>' if item_base else ''
        return '<article class="item">'+image_markup(detail)+'<p class="eyebrow">'+kind+'</p><h3>'+esc(e['name'])+'</h3>'+('<p class="price">'+price+'</p>' if d['show_prices'] else '')+('<p>'+desc+'</p>' if d['show_descriptions'] and desc else '')+('<details><summary>Available options</summary><ul>'+options+'</ul></details>' if options else '')+('<details><summary>Specifications</summary><dl>'+specs+'</dl></details>' if specs else '')+item_link+'</article>'
    for g in groups+[{'id':None,'name':'Other items'}]:
        items=[e for e in entries if e['category_id']==g['id']]
        if items: sections.append((g['id'] or 'other',g['name'],items))
    navigation=''.join('<a href="#cat-'+esc(i)+'">'+esc(n)+'</a>' for i,n,_ in sections)
    content=''.join('<section id="cat-'+esc(i)+'"><h2>'+esc(n)+'</h2><div class="items">'+''.join(card(e) for e in es)+'</div></section>' for i,n,es in sections)
    collections=[]
    for g in snap['groups']:
        if g['kind']!='collection': continue
        ids={l['entry_id'] for l in snap['collection_entries'] if l['collection_id']==g['id']}
        if ids: collections.append('<section><h2>'+esc(g['name'])+'</h2><div class="items">'+''.join(card(e) for e in entries if e['id'] in ids)+'</div></section>')
    home_link='<p><a href="'+esc(store_home)+'">Full storefront</a></p>' if store_home else ''
    commerce_link='<p><a href="'+esc(commerce_url)+'">Search, compare and prepare basket</a></p>' if commerce_url else ''
    return f'''<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>{name} | {brand}</title><link rel="stylesheet" href="/assets/storefront.css"></head><body class="{d['template']} {d['palette']}"><a class="skip" href="#main">Skip to catalogue</a><header class="hero"><div class="wrap"><p class="eyebrow">{brand}</p><h1>{name}</h1><p>{esc(d['tagline'])}</p><p>{esc(snap.get('qr_context',''))}</p><p class="mode">Browse-only catalogue</p></div></header><main id="main" class="wrap" tabindex="-1"><nav aria-label="Catalogue categories">{navigation}</nav>{home_link}{commerce_link}{content}{''.join(collections)}<p class="note">Ordering and online payments are not enabled. Ask the business about availability and purchases.</p></main><footer class="wrap">Powered by Tentaship Catalogue &amp; Digital Commerce · Version {esc(snap.get('version','preview'))}</footer></body></html>'''

PRIVATE=re.compile(r'/api/v1/businesses/([a-f0-9]{32})/catalogues/([a-f0-9]{32})/storefront')
PUBLIC=re.compile(r'/store/([a-f0-9]{32})')
def dispatch(config,e,path,method):
    m=PRIVATE.fullmatch(path); public=PUBLIC.fullmatch(path)
    if not m and not public: return None
    allowed=('GET','PUT') if m else ('GET','HEAD')
    if method not in allowed: return '405 Method Not Allowed',{'error':'method_not_allowed'},[('Allow',', '.join(allowed))]
    try:
        if public: return '200 OK',render(Catalogue(config.database).public(public[1]),'/commerce/store/'+public[1]),[]
        auth=e.get('HTTP_AUTHORIZATION',''); u=Identity(config.database).authenticate(auth[7:] if auth.startswith('Bearer ') else None)['id']; svc=Storefront(config.database)
        from .catalogue_api import body
        return '200 OK',svc.get(u,*m.groups()) if method=='GET' else svc.replace(u,*m.groups(),body(e)),[]
    except Fault as ex:
        phrases={400:'Bad Request',401:'Unauthorized',403:'Forbidden',404:'Not Found',409:'Conflict',415:'Unsupported Media Type',429:'Too Many Requests'}
        return f'{ex.status} {phrases[ex.status]}',{'error':ex.code},[]
