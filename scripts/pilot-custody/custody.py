"""Owner workstation only: capture D1 and R2 together, encrypt, reopen and test restore locally.
Remote operations are read/export only. No automatic upload, restore, deploy, or production approval.
Use existing encrypted scratch storage and a separate custody key; do not run on a hosted runner.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import time
from urllib.parse import quote, urlencode, urlsplit
from urllib.request import Request, build_opener, HTTPRedirectHandler
import zipfile

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
ACCOUNT = 'b0ca727d821092e2e14720223ac07edb'
API = 'https://api.cloudflare.com/client/v4/accounts/' + ACCOUNT
RESOURCES = {
    'staging': ('124c227f-2cd6-4373-b02d-cc5f5eafe50e', 'tentaship-commerce-db-staging', 'tentaship-commerce-media-staging'),
    'production': ('77031bf2-c848-41ee-bbae-5827a0195daf', 'tentaship-commerce-db-production', 'tentaship-commerce-media-production'),
}
MAX_MEDIA = 2 * 1024**3
MAX_SQL = 1024**3
MAX_OBJECTS = 12000
TABLES_SQL = "SELECT name FROM sqlite_master WHERE type='table' AND substr(name,1,7)!='sqlite_' AND substr(name,1,4)!='_cf_' ORDER BY name"

def need(ok, code):
    if not ok:
        raise ValueError(code)

def digest(path):
    with open(path, 'rb') as f:
        return hashlib.file_digest(f, 'sha256').hexdigest()

def safe_path(p):
    p = Path(p).resolve()
    need(p != ROOT and ROOT not in p.parents, 'custody paths must be outside the repository')
    return p

class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None

class Cloudflare:
    def __init__(self, token):
        need(bool(token and token.strip()), 'owner custody read token required')
        self.token = token.strip()
        self.opener = build_opener(NoRedirect())

    def request(self, path, body=None):
        url = API + path
        data = None if body is None else json.dumps(body).encode()
        with self.opener.open(Request(url, data=data, headers={
            'Authorization': 'Bearer '+self.token, 'Content-Type': 'application/json', 'Accept': 'application/json'
        }), timeout=90) as res:
            result = json.loads(res.read(32*1024**2))
        need(result.get('success') is True, 'Cloudflare read/export API refused')
        return result

    def query(self, db, sql):
        r = self.request('/d1/database/'+db+'/query', {'sql': sql})['result']
        need(len(r)==1 and r[0].get('success') is True and isinstance(r[0].get('results'),list), 'D1 query failed')
        return r[0]['results']

    def snapshot(self, db):
        need(self.query(db,"SELECT value FROM system_metadata WHERE key='product'")==[{'value':'TCDC'}], 'wrong database product')
        need(not self.query(db,'PRAGMA foreign_key_check'), 'live foreign key errors')
        names=[r['name'] for r in self.query(db,TABLES_SQL)]
        need(names and len(set(names))==len(names) and all(re.fullmatch('[a-z0-9_]+',n) for n in names), 'invalid live table list')
        counts={}
        for i in range(0,len(names),5):
            sql=' UNION ALL '.join(f'SELECT \'{n}\' AS n,count(*) AS c FROM "{n}"' for n in names[i:i+5])
            for r in self.query(db,sql):
                need(r['n'] not in counts and type(r['c']) is int and r['c']>=0,'invalid count')
                counts[r['n']]=r['c']
        need(set(counts)==set(names),'incomplete counts')
        receipts=self.query(db,'SELECT version,sha256 FROM schema_migrations ORDER BY version')
        need(len(receipts) in (46,47),'unexpected migration ledger')
        for r in receipts:
            name=r['version']; need(re.fullmatch(r'\d{4}_[a-z0-9_]+\.sql',name) and (ROOT/'migrations'/name).is_file() and digest(ROOT/'migrations'/name)==r['sha256'],'receipt does not match reviewed source')
        return {'counts':counts,'receipts':receipts}

    def inventory(self,bucket):
        cursor=None; seen=set(); cursors=set(); objects=[]; total=0; pages=0
        while True:
            pages+=1;need(pages<=100,'R2 pagination safety limit')
            query={'per_page':1000}
            if cursor:query['cursor']=cursor
            r=self.request('/r2/buckets/'+bucket+'/objects?'+urlencode(query))
            for o in r['result']:
                k=o['key']
                need(isinstance(k,str) and len(k.encode())<=1024 and all(x not in ('','.','..') for x in k.split('/')) and k not in seen,'invalid/duplicate object key')
                need(type(o['size']) is int and o['size']>=0 and isinstance(o['etag'],str) and bool(o['etag']),'invalid object metadata')
                need(o.get('storage_class','Standard')=='Standard' and not o.get('ssec'),'unsupported storage class or customer-key object')
                seen.add(k);total+=o['size']
                need(total<=MAX_MEDIA and len(seen)<=MAX_OBJECTS,'pilot media budget exceeded')
                objects.append({x:o[x] for x in ('key','size','etag','last_modified','http_metadata','custom_metadata','storage_class') if x in o})
            info=r.get('result_info')
            # Live R2 omits result_info on a short final page; it supplies a cursor on a truncated page.
            if info is None:
                need(len(r['result'])<query['per_page'],'ambiguous final R2 page')
                break
            if info.get('is_truncated') is False:break
            need(info.get('is_truncated') is True and isinstance(info.get('cursor'),str) and info['cursor'] and info['cursor'] not in cursors and bool(r['result']),'invalid R2 pagination')
            cursor=info['cursor'];cursors.add(cursor)
        return sorted(objects,key=lambda x:x['key'])

    def download(self,url,path,maximum,authenticated=False,expected_etag=None):
        u=urlsplit(url);need(u.scheme=='https' and u.hostname and not u.username and not u.password,'invalid export URL')
        headers={'Accept-Encoding':'identity'}
        if authenticated:
            need(url.startswith(API+'/'),'invalid R2 object URL')
            headers['Authorization']='Bearer '+self.token
        count=0;h=hashlib.sha256()
        with self.opener.open(Request(url,headers=headers),timeout=120) as res, open(path,'xb') as out:
            if expected_etag is not None:need(res.headers.get('ETag','').strip('"')==expected_etag,'R2 object changed')
            while chunk:=res.read(1024*1024):
                count+=len(chunk);need(count<=maximum,'download exceeded declared size');h.update(chunk);out.write(chunk)
        return count,h.hexdigest()

    def export(self,db,path):
        body={'output_format':'polling','dump_options':{'compatibility':'d1'}}
        start=time.monotonic();bookmark=None
        while True:
            r=self.request('/d1/database/'+db+'/export',body)['result']
            need(r.get('status') in ('active','complete') and isinstance(r.get('at_bookmark'),str) and bool(r['at_bookmark']),'D1 export failed')
            if bookmark:need(bookmark==r['at_bookmark'],'export bookmark drift')
            bookmark=r['at_bookmark']
            if r['status']=='complete':
                n,_=self.download(r['result']['signed_url'],path,MAX_SQL)
                need(n>0,'empty D1 export');return bookmark
            need(time.monotonic()-start<900,'D1 export polling timeout')
            body['current_bookmark']=bookmark;time.sleep(2)

def restore_check(directory, manifest):
    """Load a fresh local SQLite copy, verify exact schema counts, receipts and every canonical object."""
    need(manifest.get('format')=='tcdc-pilot-custody-v1' and manifest.get('environment') in RESOURCES,'invalid manifest')
    db_id, db_name, bucket=RESOURCES[manifest['environment']]
    need(manifest.get('db_id')==db_id and manifest.get('bucket')==bucket,'resource identity mismatch')
    sql=directory/'database.sql'
    need(sql.is_file() and digest(sql)==manifest['sql_sha256'],'D1 digest mismatch')
    refs={}
    entries=manifest['objects']
    need(isinstance(entries,list) and len(entries)<=MAX_OBJECTS,'invalid object manifest')
    total=0
    for i,o in enumerate(entries):
        name=f'objects/{i:08d}.bin'
        need(o['file']==name and o['key'] not in refs,'duplicate/invalid object entry')
        p=directory/name;need(p.is_file() and p.stat().st_size==o['size'] and digest(p)==o['sha256'],'R2 object integrity mismatch')
        total+=o['size'];need(total<=MAX_MEDIA,'media ceiling exceeded');refs[o['key']]=o
    db=sqlite3.connect(directory/'restore.sqlite')
    try:
        db.enable_load_extension(False)
        db.set_authorizer(lambda action,*_: sqlite3.SQLITE_DENY if action in (sqlite3.SQLITE_ATTACH,sqlite3.SQLITE_DETACH) else sqlite3.SQLITE_OK)
        db.executescript(sql.read_text(encoding='utf-8'))
        need(db.execute("PRAGMA integrity_check").fetchall()==[('ok',)] and not db.execute("PRAGMA foreign_key_check").fetchall(),'SQLite restore integrity failure')
        need(db.execute("SELECT value FROM system_metadata WHERE key='product'").fetchall()==[('TCDC',)],'wrong restored product')
        names=[r[0] for r in db.execute(TABLES_SQL)]
        need(all(re.fullmatch('[a-z0-9_]+',n) for n in names),'invalid restored table name')
        counts={n:db.execute(f'SELECT count(*) FROM "{n}"').fetchone()[0] for n in names}
        receipts=[{'version':v,'sha256':h} for v,h in db.execute('SELECT version,sha256 FROM schema_migrations ORDER BY version')]
        need(counts==manifest['live']['counts'] and receipts==manifest['live']['receipts'],'restored ledger or row counts differ')
        need(len(receipts) in (46,47),'unexpected restored ledger')
        if len(receipts)==47:need('product_media_r2' in names,'0047 media table missing')
        if 'product_media_r2' in names:
            for k,size,sha in db.execute('SELECT r.r2_key,r.size_bytes,o.sha256 FROM product_media_r2 r JOIN product_media_objects o ON o.id=r.id AND o.business_id=r.business_id'):
                need(k in refs and refs[k]['size']==size and refs[k]['sha256']==sha,'canonical R2 reference missing or altered')
    finally:
        db.close()
        (directory/'restore.sqlite').unlink(missing_ok=True)
    return {'tables':len(counts),'rows':sum(counts.values()),'receipts':len(receipts),'objects':len(entries),'media_bytes':total}

def crypt(mode,key,source,target):
    env={k:v for k,v in os.environ.items() if k!='TCDC_CUSTODY_READ_TOKEN'}
    subprocess.run(['node',str(HERE/'crypto-archive.mjs'),mode,str(key),str(source),str(target)],check=True,env=env,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)

def verify_archive(archive,key,work,environment):
    plain=work/'restore.zip'; crypt('open',key,archive,plain)
    extracted=work/'restored';extracted.mkdir(mode=0o700)
    with zipfile.ZipFile(plain) as z:
        info=z.infolist();names=[i.filename for i in info]
        need(len(names)==len(set(names)) and 'manifest.json' in names and 'database.sql' in names and len(names)<=MAX_OBJECTS+2,'invalid archive directory')
        need(all(n in ('manifest.json','database.sql') or re.fullmatch(r'objects/\d{8}\.bin',n) for n in names),'unexpected archive path')
        need(sum(i.file_size for i in info)<=MAX_SQL+MAX_MEDIA+32*1024**2,'archive size exceeded')
        byname={i.filename:i for i in info};need(byname['manifest.json'].file_size<=32*1024**2 and byname['database.sql'].file_size<=MAX_SQL,'archive member too large')
        manifest=json.loads(z.read('manifest.json'));need(manifest['environment']==environment,'wrong environment archive')
        expected={'manifest.json','database.sql'}|{x['file'] for x in manifest['objects']}
        need(set(names)==expected,'archive members differ from manifest')
        for n in names:
            target=extracted/n;target.parent.mkdir(parents=True,exist_ok=True)
            with z.open(n) as source,open(target,'xb') as out:shutil.copyfileobj(source,out,1024*1024)
    return restore_check(extracted,manifest)

def capture(api,environment,key,output,work):
    db_id,db_name,bucket=RESOURCES[environment]
    db=api.request('/d1/database/'+db_id)['result']
    need(db.get('uuid')==db_id and db.get('name')==db_name,'database identity mismatch')
    b=api.request('/r2/buckets/'+bucket)['result'];need(b.get('name')==bucket,'bucket identity mismatch')
    before=api.snapshot(db_id);inventory=api.inventory(bucket)
    data=work/'data';data.mkdir(mode=0o700);(data/'objects').mkdir(mode=0o700)
    bookmark=api.export(db_id,data/'database.sql')
    items=[]
    for i,obj in enumerate(inventory):
        name=f'objects/{i:08d}.bin'
        n,h=api.download(API+'/r2/buckets/'+bucket+'/objects/'+quote(obj['key'],safe='/'),data/name,obj['size'],True,obj['etag'])
        need(n==obj['size'],'R2 object length mismatch');items.append({**obj,'file':name,'sha256':h})
    need(api.inventory(bucket)==inventory and api.snapshot(db_id)==before,'live inventory/ledger/count drift: repeat during quiescence')
    manifest={'format':'tcdc-pilot-custody-v1','environment':environment,'db_id':db_id,'bucket':bucket,
              'export_bookmark':bookmark,'captured_utc':time.strftime('%Y-%m-%dT%H:%M:%SZ',time.gmtime()),
              'live':before,'sql_sha256':digest(data/'database.sql'),'objects':items}
    (data/'manifest.json').write_text(json.dumps(manifest,sort_keys=True),encoding='utf-8')
    restore_check(data,manifest)
    archive=work/'plaintext.zip'
    with zipfile.ZipFile(archive,'x',compression=zipfile.ZIP_STORED,allowZip64=True) as z:
        for n in ['manifest.json','database.sql',*[x['file'] for x in items]]:z.write(data/n,n)
    candidate=work/'candidate.tcdcbk';crypt('seal',key,archive,candidate)
    # Independently reopen and validate authenticated archive before publishing.
    verification=work/'verification';verification.mkdir(mode=0o700)
    evidence=verify_archive(candidate,key,verification,environment)
    # Copy exclusively; check the actual owner-custodied file. Never overwrite an older backup.
    fd,tmp=tempfile.mkstemp(prefix='.tcdc-encrypted-',dir=output.parent)
    staged=Path(tmp)
    try:
        with open(candidate,'rb') as src,os.fdopen(fd,'wb') as dst:
            shutil.copyfileobj(src,dst,1024*1024);dst.flush();os.fsync(dst.fileno())
        need(digest(staged)==digest(candidate),'custodied copy differs')
        os.link(staged,output)  # exclusive publication on the destination filesystem
    finally:
        staged.unlink(missing_ok=True)
    return {**evidence,'encrypted_sha256':digest(output)}

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('mode',choices=['capture','verify'])
    parser.add_argument('--environment',required=True,choices=RESOURCES)
    parser.add_argument('--key',required=True);parser.add_argument('--archive',required=True);parser.add_argument('--scratch',required=True)
    parser.add_argument('--confirm',required=True,help='Exact owner confirmation; use encrypted offline scratch, quiescent pilot for capture')
    args=parser.parse_args()
    expected=('CAPTURE QUIESCENT ' if args.mode=='capture' else 'VERIFY OFFLINE ')+args.environment.upper()
    need(args.confirm==expected,'exact confirmation required')
    key,archive,scratch=map(safe_path,(args.key,args.archive,args.scratch))
    need(key.is_file() and key.stat().st_size==32 and scratch.is_dir() and key!=archive,'invalid key/scratch paths')
    need(not os.environ.get('GITHUB_ACTIONS'),'custody must run on owner workstation, not GitHub Actions')
    need(args.mode!='capture' or not archive.exists(),'archive already exists')
    with tempfile.TemporaryDirectory(prefix='tcdc-custody-',dir=scratch) as tmp:
        work=Path(tmp)
        if args.mode=='capture':
            result=capture(Cloudflare(os.environ.get('TCDC_CUSTODY_READ_TOKEN')),args.environment,key,archive,work)
        else:
            result=verify_archive(archive,key,work,args.environment);result['encrypted_sha256']=digest(archive)
    print(json.dumps({'status':'verified','environment':args.environment,**result},sort_keys=True))

if __name__=='__main__':
    try:
        main()
    except Exception:
        # Never leak signed export URLs, credentials, object keys, SQL, or customer PII in logs.
        print('STOP: custody failed; check credentials, quiescence, archive integrity and private storage. Do not pass the production backup gate.',file=sys.stderr)
        sys.exit(1)
