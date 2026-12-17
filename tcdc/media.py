"""Local bounded raster uploads; only current published attachments are public."""
import base64,binascii,hashlib,io,json,re,struct
from PIL import Image, ImageOps
from .identity import Identity,Fault,write,uid,now,audit
from .db import connect
from .http_json import read_json
from .catalogue import Catalogue
from .products import Products,normalize,text
from .media_custody import verified_bytes
from .storage import ObjectUnavailable

LOCAL=re.compile(r'/media/([a-f0-9]{32})')
UPLOAD=re.compile(r'/api/v1/businesses/([a-f0-9]{32})/catalogues/([a-f0-9]{32})/entries/([a-f0-9]{32})/images')
PRIVATE=re.compile(r'/api/v1/businesses/([a-f0-9]{32})/images/([a-f0-9]{32})')
MAX=524288

def raster(raw):
    if not 0<len(raw)<=MAX: raise Fault(400,'image_size_limit')
    try:
        with Image.open(io.BytesIO(raw),formats=['PNG','JPEG']) as src:
            if src.width*src.height>4_000_000 or getattr(src,'n_frames',1)!=1: raise Fault(400,'image_dimensions_or_animation')
            src.load(); im=ImageOps.exif_transpose(src).convert('RGB'); im.thumbnail((1024,1024))
            clean=Image.new('RGB',im.size); clean.paste(im); out=io.BytesIO(); clean.save(out,format='PNG'); result=out.getvalue()
    except (OSError,ValueError,Image.DecompressionBombError,OverflowError,SyntaxError,struct.error): raise Fault(400,'invalid_raster')
    if len(result)>MAX: raise Fault(400,'encoded_image_size_limit')
    return result,clean.width,clean.height

def validate_refs(c,b,k,e,details):
    for m in details['media']:
        match=LOCAL.fullmatch(m['url'])
        if match and not c.execute('SELECT 1 FROM product_media_objects WHERE id=? AND business_id=? AND catalogue_id=? AND entry_id=?',(match[1],b,k,e)).fetchone(): raise Fault(400,'invalid_local_image_reference')

def upload(path,u,b,k,e,d):
    if set(d)!={'expected_revision','alt','base64'} or type(d['expected_revision']) is not int or not isinstance(d['base64'],str) or len(d['base64'])>4*((MAX+2)//3): raise Fault(400,'invalid_upload')
    alt=text(d['alt'],200)
    # Check authorization before expensive image decoding; recheck in write transaction.
    cat=Catalogue(path)
    with connect(path) as c: cat.auth(c,u,b);cat.get(c,b,k);Products(path).require(c,b,k,e)
    try: raw=base64.b64decode(d['base64'],validate=True)
    except (ValueError,binascii.Error): raise Fault(400,'invalid_base64')
    png,w,h=raster(raw)
    with write(path) as c:
        cat.auth(c,u,b);r=cat.editable(c,b,k);Products(path).require(c,b,k,e)
        if r['revision']!=d['expected_revision']: raise Fault(409,'stale_revision')
        if c.execute('SELECT COUNT(*) FROM product_media_objects WHERE business_id=?',(b,)).fetchone()[0]>=100: raise Fault(409,'image_quota')
        row=c.execute('SELECT details FROM product_details WHERE business_id=? AND catalogue_id=? AND entry_id=?',(b,k,e)).fetchone()
        details=json.loads(row[0]) if row else normalize({})
        if len(details['media'])>=8: raise Fault(409,'entry_media_limit')
        i=uid();url='/media/'+i;details['media'].append({'kind':'image','url':url,'alt':alt})
        encoded=json.dumps(details,ensure_ascii=True,separators=(',',':'))
        if len(encoded)>16000: raise Fault(400,'details_too_large')
        c.execute('INSERT INTO product_media_objects VALUES (?,?,?,?,?,?,?,?,?)',(i,b,k,e,png,w,h,hashlib.sha256(png).hexdigest(),now()))
        c.execute('INSERT INTO product_details VALUES (?,?,?,?) ON CONFLICT(business_id,catalogue_id,entry_id) DO UPDATE SET details=excluded.details',(b,k,e,encoded))
        cat.bump(c,b,k);audit(c,b,u,'product.image.upload',i)
        return {'id':i,'url':url,'width':w,'height':h,'revision':r['revision']+1}

def read(path,i,u=None,b=None,*,replica=None):
    with connect(path) as c:
        c.execute('BEGIN')
        if u is not None: Catalogue(path).auth(c,u,b)
        row=c.execute('SELECT * FROM product_media_objects WHERE id=?',(i,)).fetchone()
        if not row or (u is not None and row['business_id']!=b): raise Fault(404,'not_found')
        if u is None:
            snap=c.execute("SELECT v.snapshot FROM catalogues k JOIN catalogue_versions v ON v.business_id=k.business_id AND v.catalogue_id=k.id AND v.version=k.public_version WHERE k.business_id=? AND k.id=? AND k.status='published'",(row['business_id'],row['catalogue_id'])).fetchone()
            if not snap or not any(e['id']==row['entry_id'] and any(m['url']=='/media/'+i for m in (e.get('details') or {}).get('media',[])) for e in json.loads(snap[0])['entries']): raise Fault(404,'not_found')
        data=verified_bytes(row['png'],row['sha256'])
        if replica is None: return data
        # Database authorization and snapshot are authoritative. Replica work occurs
        # after releasing the read transaction, never while holding a writer lock.
        business=row['business_id']; digest=row['sha256']
    return replica.read_verified(business,i,data,digest)

def dispatch(cfg,e,path,method,*,replica=None):
    m=UPLOAD.fullmatch(path);p=PRIVATE.fullmatch(path);pub=LOCAL.fullmatch(path)
    if not (m or p or pub): return None
    allowed=('POST',) if m else ('GET','HEAD')
    if method not in allowed: return '405 Method Not Allowed',{'error':'method_not_allowed'},[('Allow',', '.join(allowed))]
    try:
        u=None
        if not pub:
            a=e.get('HTTP_AUTHORIZATION','');u=Identity(cfg.database).authenticate(a[7:] if a.startswith('Bearer ') else None)['id']
        if m:
            d=read_json(e,710000)
            return '201 Created',upload(cfg.database,u,*m.groups(),d),[]
        return '200 OK',read(cfg.database,pub[1] if pub else p[2],u,p[1] if p else None,replica=replica),[('X-TCDC-Content-Type','image/png')]
    except ObjectUnavailable:
        return '503 Service Unavailable',{'error':'media_unavailable'},[]
    except Fault as ex:
        return f'{ex.status} '+{400:'Bad Request',401:'Unauthorized',403:'Forbidden',404:'Not Found',409:'Conflict',415:'Unsupported Media Type'}[ex.status],{'error':ex.code},[]

def image_markup(details):
    from .storefront import esc
    return ''.join('<img class="product-image" loading="lazy" decoding="async" src="'+esc(m['url'])+'" alt="'+esc(m['alt'])+'">' for m in details.get('media',[]) if m['kind']=='image' and LOCAL.fullmatch(m['url']))
