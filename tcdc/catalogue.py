"""Tenant-scoped catalogue drafts and immutable publication snapshots. Local only."""
import json, sqlite3
from .db import connect
from .identity import Identity, Fault, uid, now, name_value, write, audit

# Presentation/configuration hints only, never payment or ordering authority.
PROFILES={
 'general': ('Products','Services',['display']),
 'restaurant': ('Menu items','Services',['display','order_request','reservation']),
 'fashion': ('Clothing','Fittings',['display','order_request','reservation']),
 'jewellery': ('Jewellery','Viewings',['display','quotation','appointment']),
 'retail': ('Products','Services',['display','order_request']),
 'wholesale': ('Materials','Services',['display','quotation']),
 'services': ('Products','Services',['display','appointment','quotation']),
 'hospitality': ('Items','Services',['display','order_request','reservation']),
}
MAX_CATALOGUES=100; MAX_GROUPS=100; MAX_ENTRIES=200; MAX_LINKS=1000; MAX_VERSIONS=100

def profiles():
    return [{'id':k,'product_label':v[0],'service_label':v[1],'suggested_modes':v[2],'enabled_modes':['display']} for k,v in PROFILES.items()]

def industry_value(value):
    if not isinstance(value,str) or value not in PROFILES: raise Fault(400,'invalid_industry')
    return value

def enum(value,allowed,code):
    if not isinstance(value,str) or value not in allowed: raise Fault(400,code)
    return value

class Catalogue:
    def __init__(self,path): self.path=path
    def auth(self,c,u,b): Identity.membership(c,b,u,('owner','manager'))
    def get(self,c,b,k):
        r=c.execute('SELECT id,name,industry,revision,status,public_version FROM catalogues WHERE business_id=? AND id=?',(b,k)).fetchone()
        if not r: raise Fault(404,'not_found')
        return dict(r)
    def editable(self,c,b,k,commercial=True):
        r=self.get(c,b,k)
        if r['status']=='archived': raise Fault(409,'catalogue_archived')
        if commercial:
            from .licensing import gate
            gate(c,b)
        return r
    def bump(self,c,b,k): c.execute('UPDATE catalogues SET revision=revision+1 WHERE business_id=? AND id=?',(b,k))
    def limit(self,c,table,b,k,maximum):
        # table is selected exclusively by trusted domain code.
        n=c.execute(f'SELECT COUNT(*) FROM {table} WHERE business_id=? AND catalogue_id=?',(b,k)).fetchone()[0]
        if n>=maximum: raise Fault(409,'local_capacity_limit')
    def list(self,u,b):
        with connect(self.path) as c:
            self.auth(c,u,b)
            return [dict(r) for r in c.execute('SELECT id,name,industry,revision,status,public_version FROM catalogues WHERE business_id=? ORDER BY id',(b,))]
    def create(self,u,b,data):
        name=name_value(data.get('name')); industry=industry_value(data.get('industry','general')); k=uid()
        with write(self.path) as c:
            self.auth(c,u,b)
            from .licensing import gate
            gate(c,b,quota="catalogues")
            if c.execute('SELECT COUNT(*) FROM catalogues WHERE business_id=?',(b,)).fetchone()[0]>=MAX_CATALOGUES: raise Fault(409,'local_capacity_limit')
            c.execute('INSERT INTO catalogues(id,business_id,name,industry) VALUES (?,?,?,?)',(k,b,name,industry)); audit(c,b,u,'catalogue.create',k)
            return self.get(c,b,k)
    def snapshot(self,c,b,k):
        r=self.get(c,b,k)
        groups=[dict(x) for x in c.execute('SELECT id,kind,name FROM catalogue_groups WHERE business_id=? AND catalogue_id=? ORDER BY name,id',(b,k))]
        entries=[dict(x) for x in c.execute('SELECT id,kind,name,category_id FROM catalogue_entries WHERE business_id=? AND catalogue_id=? ORDER BY name,id',(b,k))]
        details={x['entry_id']:json.loads(x['details']) for x in c.execute('SELECT entry_id,details FROM product_details WHERE business_id=? AND catalogue_id=?',(b,k))}
        for entry in entries:
            if entry['id'] in details: entry['details']=details[entry['id']]
        links=[dict(x) for x in c.execute('SELECT collection_id,entry_id FROM catalogue_collection_entries WHERE business_id=? AND catalogue_id=? ORDER BY collection_id,entry_id',(b,k))]
        result={'id':k,'name':r['name'],'industry':r['industry'],'groups':groups,'entries':entries,'collection_entries':links,'enabled_modes':['display']}
        from .storefront import draft_design
        design=draft_design(c,b,k)
        if design is not None: result['storefront']=design
        return result
    def detail(self,u,b,k):
        with connect(self.path) as c:
            c.execute('BEGIN'); self.auth(c,u,b); r=self.get(c,b,k); return {**r,'draft':self.snapshot(c,b,k)}
    def update(self,u,b,k,data):
        with write(self.path) as c:
            self.auth(c,u,b); r=self.editable(c,b,k)
            if 'expected_revision' in data and (type(data['expected_revision']) is not int or data['expected_revision']!=r['revision']): raise Fault(409,'stale_revision')
            name=name_value(data.get('name',r['name'])); industry=industry_value(data.get('industry',r['industry']))
            c.execute('UPDATE catalogues SET name=?,industry=? WHERE business_id=? AND id=?',(name,industry,b,k)); self.bump(c,b,k); audit(c,b,u,'catalogue.update',k)
            return self.get(c,b,k)
    def group(self,u,b,k,data):
        kind=enum(data.get('kind'),('category','collection'),'invalid_group_kind'); name=name_value(data.get('name')); g=uid()
        with write(self.path) as c:
            self.auth(c,u,b); self.editable(c,b,k); self.limit(c,'catalogue_groups',b,k,MAX_GROUPS)
            try: c.execute('INSERT INTO catalogue_groups VALUES (?,?,?,?,?)',(g,b,k,kind,name))
            except sqlite3.IntegrityError: raise Fault(409,'duplicate_group')
            self.bump(c,b,k); audit(c,b,u,'catalogue.group.create',g)
        return {'id':g,'kind':kind,'name':name}
    def require_group(self,c,b,k,g,kind):
        if not isinstance(g,str) or not c.execute('SELECT 1 FROM catalogue_groups WHERE business_id=? AND catalogue_id=? AND id=? AND kind=?',(b,k,g,kind)).fetchone(): raise Fault(400,'invalid_group_reference')
    def entry(self,u,b,k,data):
        kind=enum(data.get('kind'),('product','service'),'invalid_entry_kind'); name=name_value(data.get('name')); cat=data.get('category_id'); e=uid()
        with write(self.path) as c:
            self.auth(c,u,b); self.editable(c,b,k); self.limit(c,'catalogue_entries',b,k,MAX_ENTRIES)
            from .pcom_operations import entry_gate
            entry_gate(c,b)
            if cat is not None: self.require_group(c,b,k,cat,'category')
            c.execute('INSERT INTO catalogue_entries VALUES (?,?,?,?,?,?)',(e,b,k,kind,name,cat)); self.bump(c,b,k); audit(c,b,u,'catalogue.entry.create',e)
        return {'id':e,'kind':kind,'name':name,'category_id':cat}
    def link(self,u,b,k,data):
        g=data.get('collection_id'); e=data.get('entry_id')
        with write(self.path) as c:
            self.auth(c,u,b); self.editable(c,b,k); self.require_group(c,b,k,g,'collection')
            if not isinstance(e,str) or not c.execute('SELECT 1 FROM catalogue_entries WHERE business_id=? AND catalogue_id=? AND id=?',(b,k,e)).fetchone(): raise Fault(400,'invalid_entry_reference')
            if not c.execute('SELECT 1 FROM catalogue_collection_entries WHERE business_id=? AND catalogue_id=? AND collection_id=? AND entry_id=?',(b,k,g,e)).fetchone():
                self.limit(c,'catalogue_collection_entries',b,k,MAX_LINKS)
                c.execute('INSERT INTO catalogue_collection_entries VALUES (?,?,?,?)',(b,k,g,e)); self.bump(c,b,k); audit(c,b,u,'catalogue.collection.link',e)
        return {'collection_id':g,'entry_id':e}
    def change_item(self,u,b,k,action,target,data,delete=False):
        table='catalogue_groups' if action=='groups' else 'catalogue_entries'
        with write(self.path) as c:
            self.auth(c,u,b); cat=self.editable(c,b,k)
            if 'expected_revision' in data and (type(data['expected_revision']) is not int or data['expected_revision']!=cat['revision']): raise Fault(409,'stale_revision')
            r=c.execute(f'SELECT * FROM {table} WHERE business_id=? AND catalogue_id=? AND id=?',(b,k,target)).fetchone()
            if not r: raise Fault(404,'not_found')
            if delete:
                if action=='entries' and c.execute('SELECT 1 FROM inventory_items WHERE business_id=? AND catalogue_id=? AND entry_id=?',(b,k,target)).fetchone(): raise Fault(409,'inventory_identity_in_use')
                if action=='groups' and r['kind']=='category' and c.execute('SELECT 1 FROM catalogue_entries WHERE business_id=? AND catalogue_id=? AND category_id=?',(b,k,target)).fetchone(): raise Fault(409,'category_in_use')
                field='collection_id' if action=='groups' else 'entry_id'
                c.execute(f'DELETE FROM catalogue_collection_entries WHERE business_id=? AND catalogue_id=? AND {field}=?',(b,k,target))
                c.execute(f'DELETE FROM {table} WHERE business_id=? AND catalogue_id=? AND id=?',(b,k,target))
                result={'status':'removed'}
            else:
                name=name_value(data.get('name',r['name']))
                if action=='groups':
                    try: c.execute('UPDATE catalogue_groups SET name=? WHERE business_id=? AND catalogue_id=? AND id=?',(name,b,k,target))
                    except sqlite3.IntegrityError: raise Fault(409,'duplicate_group')
                    result={'id':target,'kind':r['kind'],'name':name}
                else:
                    cat=data.get('category_id',r['category_id']); kind=enum(data.get('kind',r['kind']),('product','service'),'invalid_entry_kind')
                    if kind!='product' and c.execute('SELECT 1 FROM inventory_items WHERE business_id=? AND catalogue_id=? AND entry_id=?',(b,k,target)).fetchone(): raise Fault(409,'inventory_identity_in_use')
                    if cat is not None: self.require_group(c,b,k,cat,'category')
                    c.execute('UPDATE catalogue_entries SET name=?,kind=?,category_id=? WHERE business_id=? AND catalogue_id=? AND id=?',(name,kind,cat,b,k,target)); result={'id':target,'kind':kind,'name':name,'category_id':cat}
            self.bump(c,b,k); audit(c,b,u,'catalogue.'+action+('.remove' if delete else '.update'),target)
            return result
    def unlink(self,u,b,k,data):
        g=data.get('collection_id'); e=data.get('entry_id')
        with write(self.path) as c:
            self.auth(c,u,b); self.editable(c,b,k); self.require_group(c,b,k,g,'collection')
            if not isinstance(e,str): raise Fault(400,'invalid_entry_reference')
            n=c.execute('DELETE FROM catalogue_collection_entries WHERE business_id=? AND catalogue_id=? AND collection_id=? AND entry_id=?',(b,k,g,e)).rowcount
            if n: self.bump(c,b,k); audit(c,b,u,'catalogue.collection.unlink',e)
        return {'status':'removed'}
    def publish(self,u,b,k,data):
        expected=data.get('expected_revision')
        if type(expected) is not int or expected<1: raise Fault(400,'revision_required')
        with write(self.path) as c:
            self.auth(c,u,b); r=self.editable(c,b,k)
            from .licensing import gate
            gate(c,b)
            from .pcom import require_capability
            require_capability(c,b,"publication")
            from .pcom import require_publication_approval
            require_publication_approval(c,b)
            if expected!=r['revision']: raise Fault(409,'stale_revision')
            snap=self.snapshot(c,b,k)
            if not snap['entries']: raise Fault(409,'empty_catalogue')
            if r['status']=='published' and r['public_version'] is not None:
                previous=c.execute('SELECT snapshot FROM catalogue_versions WHERE business_id=? AND catalogue_id=? AND version=?',(b,k,r['public_version'])).fetchone()
                if previous and json.loads(previous['snapshot'])==snap: return r
            self.limit(c,'catalogue_versions',b,k,MAX_VERSIONS)
            v=c.execute('SELECT COALESCE(MAX(version),0)+1 FROM catalogue_versions WHERE business_id=? AND catalogue_id=?',(b,k)).fetchone()[0]
            c.execute('INSERT INTO catalogue_versions VALUES (?,?,?,?,?,?)',(b,k,v,json.dumps(snap,ensure_ascii=True,separators=(',',':')),now(),u))
            c.execute("UPDATE catalogues SET status='published',public_version=? WHERE business_id=? AND id=?",(v,b,k)); self.bump(c,b,k); audit(c,b,u,'catalogue.publish',k)
            return self.get(c,b,k)
    def withdraw(self,u,b,k,archive=False):
        with write(self.path) as c:
            self.auth(c,u,b); self.editable(c,b,k,commercial=False)
            c.execute('UPDATE catalogues SET status=?,public_version=NULL WHERE business_id=? AND id=?',('archived' if archive else 'draft',b,k)); self.bump(c,b,k); audit(c,b,u,'catalogue.archive' if archive else 'catalogue.unpublish',k)
            return self.get(c,b,k)
    def versions(self,u,b,k):
        with connect(self.path) as c:
            self.auth(c,u,b); self.get(c,b,k)
            return [{'version':r['version'],'published_at':r['published_at']} for r in c.execute('SELECT version,published_at FROM catalogue_versions WHERE business_id=? AND catalogue_id=? ORDER BY version DESC',(b,k))]
    def public(self,k):
        with connect(self.path) as c:
            r=c.execute("SELECT v.snapshot,v.version FROM catalogues c JOIN catalogue_versions v ON v.business_id=c.business_id AND v.catalogue_id=c.id AND v.version=c.public_version WHERE c.id=? AND c.status='published'",(k,)).fetchone()
            if not r: raise Fault(404,'not_found')
            return {**json.loads(r['snapshot']),'version':r['version']}
