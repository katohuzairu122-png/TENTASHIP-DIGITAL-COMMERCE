"""Integrated synthetic named authority acceptance, reusable on SQLite and pooled PG.

Real loopback HTTP; synthetic identities only; no shared database or browser certification.
"""
import base64
import json
import secrets
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
from tcdc.app import create_app
from tcdc.config import Config
from tcdc.db import connect,migrate
from tcdc.identity import Fault,Identity
from tcdc.institutional_identity import InstitutionalIdentity
from tcdc.institutional_mfa import InstitutionalMFA
from tcdc.institutional_authority import SCOPES,READ,WRITE,named_mode
from tcdc.platform import Platform
from tcdc.global_ops import GlobalOps
from tcdc.governance import Governance
from tcdc.licensing import Licensing
from tcdc.subscriptions import Subscriptions
from tcdc.release_gate import disposition
from tcdc.totp import code_at
from ipt03g_local_acceptance import loopback
import http.client

BASE=1800000000
PASSWORD='synthetic-password-123'


def require(condition,label):
    if not condition:raise AssertionError(label)


def fault(code,fn):
    try:fn()
    except Fault as ex:
        require(ex.code==code,'unexpected denial: '+ex.code)
    else:raise AssertionError('expected denial: '+code)


def request(port,path,token=None,data=None):
    headers={}
    if token:headers['Authorization']='Bearer '+token
    if data is not None:headers['Content-Type']='application/json'
    c=http.client.HTTPConnection('127.0.0.1',port,timeout=8)
    try:
        c.request('POST' if data is not None else 'GET',path,
                  body=json.dumps(data) if data is not None else None,headers=headers)
        r=c.getresponse()
        return r.status,json.loads(r.read())
    finally:c.close()


def enroll(ident,mfa,role):
    email='ipt04fg-'+role+'@example.test'
    d=ident.issue(email,'Synthetic '+role,role)
    ident.confirm(d['enrollment'],PASSWORD,role)
    grant=mfa.authorize(d['id'])
    out=mfa.start(email,PASSWORD,grant['authorization'],role)
    seed=base64.b32decode(out['seed_base32'])
    mfa.confirm(email,PASSWORD,out['confirmation'],code_at(seed,BASE//30),role)
    return {'id':d['id'],'email':email,'seed':seed,'actor':'institutional:'+d['id']}


def login(mfa,a,clock):
    return mfa.login(a['email'],PASSWORD,code_at(a['seed'],clock.return_value//30),a['email'])['access_token']


def run(cfg):
    mfa=InstitutionalMFA(cfg,secrets.token_bytes(32))
    ident=InstitutionalIdentity(cfg)
    legacy=Platform(cfg)
    old=legacy.provision('Synthetic legacy','operator',15)
    merchant=Identity(cfg.database)
    u=merchant.register('ipt04fg-merchant@example.test',PASSWORD,'merchant')['id']
    mt=merchant.login('ipt04fg-merchant@example.test',PASSWORD,'merchant')['access_token']
    b=merchant.create_business(u,'Synthetic IPT04FG')['id']
    checks=[]
    with patch('tcdc.institutional_mfa.now',return_value=BASE) as clock:
        accounts={role:enroll(ident,mfa,role) for role in SCOPES}
        clock.return_value=BASE+60
        tokens={role:login(mfa,a,clock) for role,a in accounts.items()}
        operator=tokens['operator'];reviewer=tokens['privacy_reviewer']
        p=Platform(cfg,institutional_mfa=mfa);g=Governance(cfg,institutional_mfa=mfa)
        fault('platform_authentication_required',lambda:p.read(operator,'overview'))
        require(legacy.read(old['access_token'],'overview')['actor']['role']=='operator','pre-transition legacy')
        fault('platform_forbidden',lambda:mfa.activate_authority(tokens['auditor']))
        with connect(cfg.database) as c:require(not named_mode(c),'unauthorized transition')
        result=mfa.activate_authority(operator)
        require(result['mode']=='named_mfa_v1' and result['legacy_revoked']>=1,'transition')
        fault('transition_not_allowed',lambda:mfa.activate_authority(operator))
        fault('legacy_authority_disabled',lambda:legacy.provision('Blocked','operator',1))
        fault('legacy_authority_disabled',lambda:legacy.rotate(old['id'],1))
        fault('platform_authentication_required',lambda:legacy.read(old['access_token'],'overview'))
        fault('platform_authentication_required',lambda:legacy.read(operator,'overview'))
        fault('platform_authentication_required',lambda:p.read(mt,'overview'))
        fault('authentication_required',lambda:merchant.authenticate(operator))
        fault('legacy_authority_disabled',lambda:Licensing(cfg.database).change(b,'issue',0,'local_os','Synthetic'))
        fault('legacy_authority_disabled',lambda:Subscriptions(cfg.database).policy(True,0,'local_os','Synthetic'))
        require(mfa.status(operator)['platform_authority'],'status authority')
        checks.append('one_way_authority_and_credential_separation')
        # Every role, every known scope, and an unknown scope, using actual stored sessions.
        matrix=0
        for role,allowed in SCOPES.items():
            with connect(cfg.database) as c:
                c.execute('BEGIN')
                for scope in sorted(READ|WRITE|{'unregistered.write'}):
                    if scope in allowed:
                        actor=p.actor(c,tokens[role],scope=scope,mutate=scope in WRITE)
                        require(actor['id']==accounts[role]['actor'],'stable actor')
                    else:fault('platform_forbidden',lambda:p.actor(c,tokens[role],scope=scope,mutate=scope in WRITE))
                    matrix+=1
        checks.append('closed_permission_matrix')
        with loopback(lambda _:create_app(cfg,institutional_mfa=mfa)) as port:
            root='/api/v1/platform/'
            def call(path,token,data=None,expected=200):
                status,out=request(port,root+path,token,data)
                require(status==expected,'HTTP '+path+' '+str(status))
                return out
            call('overview',old['access_token'],expected=401)
            call('overview',mt,expected=401)
            call('overview',operator)
            call('overview',tokens['auditor'])
            call('overview',tokens['incident_responder'],expected=403)
            current=call('controls',operator)['revision']
            change={'orders_paused':True,'requests_paused':False,'expected_revision':current,'reason':'Synthetic control'}
            call('controls',tokens['auditor'],change,403)
            # Both writes use the same revision; exactly one must win.
            def task(_):
                try:p.change(operator,'controls',change);return 'ok'
                except Fault as ex:return ex.code
            with ThreadPoolExecutor(2) as ex:
                require(sorted(ex.map(task,[1,2]))==['ok','stale_revision'],'control write race')
            call('controls',operator,{**change,'orders_paused':False,'expected_revision':current+1})
            incident=call('incidents',operator,{'title':'Synthetic named incident','severity':'high','reason':'Synthetic'})
            call('incidents/'+incident['id']+'/updates',tokens['incident_responder'],{'kind':'acknowledged','expected_revision':1,'reason':'Synthetic'})
            call('incidents/'+incident['id']+'/updates',tokens['auditor'],{'kind':'mitigation_recorded','expected_revision':2,'reason':'Synthetic'},403)
            privacy=g.cases(mt,b,{'kind':'access'})
            call('privacy-cases/'+privacy['id'],reviewer,{'state':'in_review','expected_revision':1,'reason':'Synthetic'})
            call('privacy-cases',tokens['incident_responder'],expected=403)
            call('policy-drafts',reviewer,{'kind':'privacy'},403)
            with connect(cfg.database) as c:
                prior=c.execute("SELECT COALESCE(MAX(version),0) FROM policy_drafts WHERE kind='privacy' AND region='GLOBAL'").fetchone()[0]
            draft=call('policy-drafts',operator,{'kind':'privacy','region':'GLOBAL','content':'Synthetic IPT04FG policy draft','expected_revision':prior})
            review={'disposition':'reviewed_not_approved','content_sha256':draft['content_sha256']}
            call('policy-drafts/'+draft['id']+'/reviews',operator,review,403)
            clock.return_value+=60
            next_operator=login(mfa,accounts['operator'],clock)
            call('overview',operator,expected=401)
            operator=next_operator
            call('policy-drafts/'+draft['id']+'/reviews',operator,review,403)
            require(not call('policy-drafts/'+draft['id']+'/reviews',reviewer,review)['activation_enabled'],'policy activated')
            clock.return_value+=60
            reviewer=login(mfa,accounts['privacy_reviewer'],clock)
            call('policy-drafts/'+draft['id']+'/reviews',reviewer,review,409)
            events=call('audit-page/0',tokens['audit_reviewer'])['items']
            # Existing PG acceptance can contain earlier events; filter named ones.
            with connect(cfg.database) as c:
                actors=[tuple(row) for row in c.execute("SELECT actor,action FROM platform_events WHERE actor LIKE 'institutional:%'")]
                require((accounts['operator']['actor'],'policy.draft') in actors,'named author attribution')
                require((accounts['privacy_reviewer']['actor'],'policy.review') in actors,'named reviewer attribution')
                require((accounts['incident_responder']['actor'],'incident.acknowledged') in actors,'named incident attribution')
                require((accounts['operator']['actor'],'authority.named_mfa.enable') in actors,'named transition attribution')
                require(all(a in {v['actor'] for v in accounts.values()} for a,_ in actors),'unexpected named audit actor')
            call('audit-page/0',reviewer,expected=403)
            require(request(port,'/api/v1/me',mt)[0]==200,'merchant continuity')
            call('overview',operator)
            require(request(port,'/api/v1/institutional/logout',operator,{})[0]==200,'logout')
            call('overview',operator,expected=401)
            ident.disable(accounts['privacy_reviewer']['id'],2)
            call('privacy-cases',reviewer,expected=401)
        checks.extend(('real_http_scoped_operations','stable_attribution_and_self_review','revocation_and_merchant_continuity'))
        with loopback(lambda _:create_app(cfg)) as port:
            require(request(port,'/api/v1/platform/audit',tokens['audit_reviewer'])[0]==401,'missing key named mode')
            require(request(port,'/api/v1/platform/audit',old['access_token'])[0]==401,'missing key legacy fallback')
        wrong=InstitutionalMFA(cfg,secrets.token_bytes(32))
        fault('institutional_unavailable',lambda:Platform(cfg,institutional_mfa=wrong).read(tokens['audit_reviewer'],'audit'))
        checks.append('fail_closed_without_custody')
    release=disposition(cfg)
    require(release['decision']=='NO_GO' and len(release['gates'])==13 and all(x['status']=='open' for x in release['gates']),'release authority')
    checks.append('release_governance')
    return {'block':'IPT-04F/G','status':'PASS','scope':'synthetic_named_authority',
            'checks':checks,'permission_cases':matrix,'production_ready':False,'release_gates_open':13}


def main():
    from tcdc.pg_pool import PgPool
    from tcdc.pg_runtime import PgTestConfig
    with TemporaryDirectory(prefix='tcdc-ipt04fg-') as root:
        pool=PgPool(maximum=2)
        try:
            cfg=PgTestConfig('test',Path(root),schema='tcdc_ipt03_pool',pool=pool)
            print(json.dumps(run(cfg),sort_keys=True))
            require(pool.snapshot()['leased']==0,'pool lease leak')
        finally:pool.close()


if __name__=='__main__':main()
