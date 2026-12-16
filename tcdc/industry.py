"""Versioned industry starter packages. Suggestions never grant commercial authority."""
import json, re
from .identity import Identity, Fault, uid, name_value, write, audit
from .catalogue import Catalogue, PROFILES, MAX_CATALOGUES
from .storefront import normalize
from .catalogue_api import body

VERSION=1
# id, name, roadmap block, underlying profile, template, categories, attribute hints, workflow guidance
PACKAGES=(
 ('restaurant','Restaurants','15A','restaurant','menu',('Starters','Main dishes','Desserts','Drinks'),('Ingredients','Allergens','Portion'),('order_request','table_booking')),
 ('cafe','Cafés and bakeries','15A','restaurant','menu',('Coffee','Tea','Bakery','Cold drinks'),('Ingredients','Allergens','Size'),('order_request','product_reservation')),
 ('hotel','Hotels and hospitality','15A','hospitality','menu',('Guest services','Food and beverages','Amenities','Room offers'),('Service duration','Capacity','Conditions'),('order_request','room_booking')),
 ('fashion','Clothing and fashion','15B','fashion','grid',('Tops','Bottoms','Outerwear','Accessories'),('Size','Colour','Material','Fit'),('order_request','product_reservation','appointment')),
 ('jewellery','Jewellery','15B','jewellery','editorial',('Rings','Necklaces','Bracelets','Watches'),('Material','Purity','Weight','Dimensions'),('quotation','appointment','product_reservation')),
 ('supermarket','Supermarkets','15C','retail','grid',('Fresh food','Pantry','Beverages','Household'),('Pack size','Ingredients','Unit'),('order_request','product_reservation')),
 ('electronics','Electronics','15C','retail','grid',('Phones','Computers','Accessories','Audio'),('Model','Capacity','Warranty','Compatibility'),('order_request','quotation')),
 ('general_retail','General retail','15C','retail','grid',('Featured products','Home','Accessories','Essentials'),('Material','Dimensions','Brand'),('order_request','product_reservation')),
 ('furniture','Furniture','15D','retail','editorial',('Living room','Bedroom','Office','Outdoor'),('Dimensions','Finish','Material'),('quotation','order_request')),
 ('construction','Construction suppliers','15D','wholesale','grid',('Building materials','Tools','Hardware','Finishes'),('Grade','Dimensions','Unit','Minimum quantity'),('quotation','order_request')),
 ('wholesale','Wholesale','15D','wholesale','grid',('Bulk products','Supplies','Packaging','Equipment'),('Pack size','Minimum quantity','Lead time'),('quotation','order_request')),
 ('professional','Professional services','15E','services','menu',('Consultations','Standard services','Custom services'),('Duration','Scope','Requirements'),('appointment','quotation')),
 ('salon','Salons and appointment businesses','15E','services','menu',('Hair','Beauty','Grooming','Treatments'),('Duration','Service options','Preparation'),('appointment','quotation')),
)

def packages():
    return [{'id':p[0],'name':p[1],'block':p[2],'profile':p[3],'version':VERSION,'template':p[4],'categories':list(p[5]),'attribute_hints':list(p[6]),'suggested_workflows':list(p[7]),'enabled_modes':['display']} for p in PACKAGES]

class Industry:
    def __init__(self,path): self.path=path
    def create(self,u,b,data):
        if set(data)!={'package_id','package_version','name'} or type(data['package_version']) is not int: raise Fault(400,'invalid_package_request')
        p=next((p for p in packages() if p['id']==data['package_id']),None)
        if not p: raise Fault(400,'invalid_package')
        if data['package_version']!=VERSION: raise Fault(409,'stale_package_version')
        name=name_value(data['name']); k=uid(); cat=Catalogue(self.path)
        with write(self.path) as c:
            cat.auth(c,u,b)
            from .licensing import gate
            gate(c,b,quota="catalogues")
            if c.execute('SELECT COUNT(*) FROM catalogues WHERE business_id=?',(b,)).fetchone()[0]>=MAX_CATALOGUES: raise Fault(409,'local_capacity_limit')
            # Same catalogue/group/design records used by the existing engines; all or nothing.
            c.execute('INSERT INTO catalogues(id,business_id,name,industry) VALUES (?,?,?,?)',(k,b,name,p['profile']))
            audit(c,b,u,'catalogue.create',k)
            for label in p['categories']:
                g=uid(); c.execute('INSERT INTO catalogue_groups VALUES (?,?,?,?,?)',(g,b,k,'category',label)); audit(c,b,u,'catalogue.group.create',g)
            design=normalize({'template':p['template']})
            c.execute('INSERT INTO storefront_designs VALUES (?,?,?)',(b,k,json.dumps(design)))
            audit(c,b,u,'storefront.design.replace',k)
            audit(c,b,u,'industry.package.'+p['id']+'.v'+str(VERSION),k)
            return {**cat.get(c,b,k),'package_id':p['id'],'package_version':VERSION,'categories_created':len(p['categories']),'enabled_modes':['display']}

PRIVATE=re.compile(r'/api/v1/businesses/([a-f0-9]{32})/industry-packages')
def dispatch(config,e,path,method):
    public=path=='/api/v1/industry-packages'; private=PRIVATE.fullmatch(path)
    if not public and not private: return None
    allowed=('GET','HEAD') if public else ('POST',)
    if method not in allowed: return '405 Method Not Allowed',{'error':'method_not_allowed'},[('Allow',', '.join(allowed))]
    try:
        if public: return '200 OK',{'items':packages()},[]
        auth=e.get('HTTP_AUTHORIZATION',''); u=Identity(config.database).authenticate(auth[7:] if auth.startswith('Bearer ') else None)['id']
        return '201 Created',Industry(config.database).create(u,private[1],body(e)),[]
    except Fault as ex:
        phrases={400:'Bad Request',401:'Unauthorized',403:'Forbidden',404:'Not Found',409:'Conflict',415:'Unsupported Media Type',429:'Too Many Requests'}
        return f'{ex.status} {phrases[ex.status]}',{'error':ex.code},[]
