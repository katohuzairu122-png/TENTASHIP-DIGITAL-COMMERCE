from .institutional_identity_api import dispatch as institutional_dispatch
from .discovery import dispatch as discovery_dispatch
from .pcom_operations import dispatch as pcom_operations_dispatch
from .pcom_services import dispatch as pcom_services_dispatch
from .pcom_checkout import dispatch as pcom_checkout_dispatch
import json, uuid, re
from pathlib import Path
from .storefront import dispatch as storefront_dispatch
from .qr import dispatch as qr_dispatch
from .commerce import dispatch as commerce_dispatch
from .orders import dispatch as order_dispatch
from .transactions import dispatch as transaction_dispatch
from .requests import dispatch as request_dispatch
from .finance import dispatch as finance_dispatch
from .merchant import dispatch as merchant_dispatch
from .analytics import dispatch as analytics_dispatch
from .industry import dispatch as industry_dispatch
from .operations import dispatch as operations_dispatch
from .licensing import dispatch as licence_dispatch
from .subscriptions import dispatch as subscription_dispatch
from .platform import dispatch as platform_dispatch
from .global_ops import dispatch as global_dispatch
from .governance import dispatch as governance_dispatch
from .integrations import dispatch as integration_dispatch
from .integration_controls import dispatch as integration_controls_dispatch
from wsgiref.simple_server import make_server
from .config import Config
from .db import migrate, restore_quarantined
from .release import schema_ready
from .pcom import dispatch as pcom_dispatch
from .pcom_storefront import dispatch as pcom_storefront_dispatch
from .pcom_identity import dispatch as pcom_identity_dispatch
from .identity_api import dispatch
from .identity_security_api import dispatch as security_dispatch
from .catalogue_api import dispatch as catalogue_dispatch
from .inventory_api import dispatch as inventory_dispatch
from .media import dispatch as media_dispatch

HTML='''<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Tentaship Commerce | Development</title><style>body{font:1rem system-ui,sans-serif;margin:0;background:#f2f6f5;color:#14342e}main{max-width:42rem;margin:8vh auto;padding:1.5rem}section{background:white;border:1px solid #c9d8d4;border-radius:12px;padding:1.5rem}h1{font-size:clamp(1.6rem,5vw,2.4rem)}a{color:#005f51}</style><main><section><p>TENTASHIP / TCDC</p><h1>Catalogue &amp; Digital Commerce</h1><p>Independent development foundation. Public browsing will not require an account.</p><p>Local identity and business API available. Local catalogue publishing and inventory APIs available. Local opt-in order requests are available. Offline tender declarations are available; live payments are disabled.</p><p><a href="/merchant/personal">Start Personal Commerce</a> · <a href="/merchant">Business management console</a> · <a href="/merchant/design">Merchant storefront editor</a> · <a href="/merchant/orders">Order inbox</a> · <a href="/track-order">Track order</a> · <a href="/merchant/finance">Finance records</a></p><a href="/api/v1/health">API health</a></section></main></html>'''

def create_app(config, *, media_replica=None, institutional_mfa=None):
    if institutional_mfa is not None:
        from .institutional_mfa import InstitutionalMFA
        if not isinstance(institutional_mfa,InstitutionalMFA):raise ValueError('Explicit institutional MFA service required')
        institutional_mfa.assert_config(config)
    if media_replica is not None:
        from .media_custody import MediaReplica
        if not isinstance(media_replica,MediaReplica): raise ValueError('Explicit media replica required')
        media_replica.assert_config(config)
    if restore_quarantined(config.database): raise ValueError("Offline restore is quarantined; serving blocked")
    def app(environ,start_response):
        request_id=uuid.uuid4().hex
        path=environ.get('PATH_INFO',''); method=environ.get('REQUEST_METHOD','GET')
        status='200 OK'; content_type='application/json; charset=utf-8'; extra=[]
        from .institutional_mfa_api import dispatch as mfa_dispatch
        result=mfa_dispatch(institutional_mfa,environ,path,method)
        if result is None: result=institutional_dispatch(config,environ,path,method)
        if result is None: result=security_dispatch(config,environ,path,method)
        if result is None: result=pcom_operations_dispatch(config,environ,path,method)
        if result is None: result=discovery_dispatch(config,environ,path,method)
        if result is None: result=pcom_identity_dispatch(config,environ,path,method)
        if result is None: result=pcom_dispatch(config,environ,path,method,institutional_mfa=institutional_mfa)
        if result is None: result=pcom_services_dispatch(config,environ,path,method)
        if result is None: result=pcom_checkout_dispatch(config,environ,path,method)
        if result is None: result=pcom_storefront_dispatch(config,environ,path,method)
        if result is None: result=dispatch(config,environ,path,method)
        if result is None: result=catalogue_dispatch(config,environ,path,method)
        if result is None: result=media_dispatch(config,environ,path,method,replica=media_replica)
        if result is None: result=inventory_dispatch(config,environ,path,method)
        if result is None: result=storefront_dispatch(config,environ,path,method)
        if result is None: result=qr_dispatch(config,environ,path,method)
        if result is None: result=transaction_dispatch(config,environ,path,method)
        if result is None: result=order_dispatch(config,environ,path,method)
        if result is None: result=request_dispatch(config,environ,path,method)
        if result is None: result=finance_dispatch(config,environ,path,method)
        if result is None: result=merchant_dispatch(config,environ,path,method)
        if result is None: result=analytics_dispatch(config,environ,path,method)
        if result is None: result=industry_dispatch(config,environ,path,method)
        if result is None: result=operations_dispatch(config,environ,path,method)
        if result is None: result=licence_dispatch(config,environ,path,method)
        if result is None: result=subscription_dispatch(config,environ,path,method)
        if result is None: result=governance_dispatch(config,environ,path,method,institutional_mfa=institutional_mfa)
        if result is None: result=platform_dispatch(config,environ,path,method,institutional_mfa=institutional_mfa)
        if result is None: result=global_dispatch(config,environ,path,method,institutional_mfa=institutional_mfa)
        if result is None: result=integration_controls_dispatch(config,environ,path,method)
        if result is None: result=integration_dispatch(config,environ,path,method)
        if result is None: result=commerce_dispatch(config,environ,path,method)
        if result is not None:
            status,data,extra=result
            if isinstance(data,str): content_type='text/html; charset=utf-8'
            for key,value in extra:
                if key=='X-TCDC-Content-Type': content_type=value
            extra=[(k,v) for k,v in extra if k!='X-TCDC-Content-Type']
        elif method not in ('GET','HEAD'):
            status='405 Method Not Allowed'; data={'error':'method_not_allowed'}; extra=[('Allow','GET, HEAD')]
        elif path=='/track-request' or re.fullmatch(r'/requests/(store|q)/[a-f0-9]{32}',path):
            content_type='text/html; charset=utf-8'; data=(Path(__file__).parent/'static'/'requests.html').read_text(encoding='utf-8')
        elif path=='/assets/requests.js':
            content_type='text/javascript; charset=utf-8'; data=(Path(__file__).parent/'static'/'requests.js').read_text(encoding='utf-8')
        elif path in ('/assets/i18n.js','/assets/i18n-attendance.js','/assets/i18n-shell.js','/assets/i18n-messages.js'):
            content_type='text/javascript; charset=utf-8'; data=(Path(__file__).parent/'static'/path.rsplit('/',1)[1]).read_text(encoding='utf-8')
        elif path in ('/merchant/personal','/assets/pcom-identity.js'):
            filename='pcom-identity.js' if path.endswith('.js') else 'pcom-identity.html'
            content_type='text/javascript; charset=utf-8' if filename.endswith('.js') else 'text/html; charset=utf-8'
            data=(Path(__file__).parent/'static'/filename).read_text(encoding='utf-8')
        elif path in ('/merchant/design','/assets/storefront.css','/assets/editor.js','/merchant/orders','/track-order','/assets/orders.js','/assets/track.js','/assets/customer-shell.js'):
            filename,content_type={'/merchant/design':('editor.html','text/html; charset=utf-8'),'/assets/storefront.css':('storefront.css','text/css; charset=utf-8'),'/assets/editor.js':('editor.js','text/javascript; charset=utf-8'),'/merchant/orders':('orders.html','text/html; charset=utf-8'),'/track-order':('track.html','text/html; charset=utf-8'),'/assets/orders.js':('orders.js','text/javascript; charset=utf-8'),'/assets/track.js':('track.js','text/javascript; charset=utf-8'),'/assets/customer-shell.js':('customer-shell.js','text/javascript; charset=utf-8')}[path]
            data=(Path(__file__).parent/'static'/filename).read_text(encoding='utf-8')
        elif path in ('/merchant/operations','/assets/operations.js'):
            filename='operations.js' if path.endswith('.js') else 'operations.html'
            content_type='text/javascript; charset=utf-8' if filename.endswith('.js') else 'text/html; charset=utf-8'
            data=(Path(__file__).parent/'static'/filename).read_text(encoding='utf-8')
        elif path in ('/transactions','/assets/transactions.js'):
            filename='transactions.js' if path.endswith('.js') else 'transactions.html'
            content_type='text/javascript; charset=utf-8' if filename.endswith('.js') else 'text/html; charset=utf-8'
            data=(Path(__file__).parent/'static'/filename).read_text(encoding='utf-8')
        elif path in ('/merchant/images','/assets/images.js'):
            filename='images.js' if path.endswith('.js') else 'images.html'
            content_type='text/javascript; charset=utf-8' if filename.endswith('.js') else 'text/html; charset=utf-8'
            data=(Path(__file__).parent/'static'/filename).read_text(encoding='utf-8')
        elif path in ('/account-security','/assets/account-security.js'):
            filename='account-security.js' if path.endswith('.js') else 'account-security.html'
            content_type='text/javascript; charset=utf-8' if filename.endswith('.js') else 'text/html; charset=utf-8'
            data=(Path(__file__).parent/'static'/filename).read_text(encoding='utf-8')
        elif path in ('/merchant','/assets/merchant.js','/assets/merchant.css'):
            filename,content_type={'/merchant':('merchant.html','text/html; charset=utf-8'),'/assets/merchant.js':('merchant.js','text/javascript; charset=utf-8'),'/assets/merchant.css':('merchant.css','text/css; charset=utf-8')}[path]
            data=(Path(__file__).parent/'static'/filename).read_text(encoding='utf-8')
        elif path in ('/merchant/finance','/track-finance','/assets/finance.js'):
            filename='finance.js' if path.endswith('.js') else 'finance.html'
            content_type='text/javascript; charset=utf-8' if filename.endswith('.js') else 'text/html; charset=utf-8'
            data=(Path(__file__).parent/'static'/filename).read_text(encoding='utf-8')
        elif path in ('/platform/governance', '/platform/governance/incidents', '/platform/governance/privacy', '/platform/governance/policies', '/platform/governance/audit', '/assets/governance.js'):
            filename='governance.js' if path.endswith('.js') else 'governance.html'
            content_type='text/javascript; charset=utf-8' if filename.endswith('.js') else 'text/html; charset=utf-8'
            data=(Path(__file__).parent/'static'/filename).read_text(encoding='utf-8')
        elif path in ('/platform', '/platform/publication-reviews', '/platform/verification', '/platform/businesses', '/platform/reports', '/platform/customer-cases', '/platform/announcements', '/platform/promotions', '/platform/media', '/platform/settings', '/platform/incidents', '/platform/administrators', '/platform/audit', '/platform/infrastructure', '/platform/profile', '/platform/lifecycle', '/assets/platform.js'):
            filename='platform.js' if path.endswith('.js') else 'platform.html'
            content_type='text/javascript; charset=utf-8' if filename.endswith('.js') else 'text/html; charset=utf-8'
            data=(Path(__file__).parent/'static'/filename).read_text(encoding='utf-8')
        elif path in ('/','/discover','/assets/discovery.js'):
            filename='discovery.js' if path.endswith('.js') else 'discovery.html'
            content_type='text/javascript; charset=utf-8' if filename.endswith('.js') else 'text/html; charset=utf-8'
            data=(Path(__file__).parent/'static'/filename).read_text(encoding='utf-8')
        elif path=='/api/v1/health': data={'service':'TCDC','status':'ok'}
        elif path=='/api/v1/ready':
            ready=schema_ready(config.database)
            if not ready: status='503 Service Unavailable'
            data={'status':'ready' if ready else 'unavailable'}
        else: status='404 Not Found'; data={'error':'not_found'}
        body=data if isinstance(data,bytes) else (data if isinstance(data,str) else json.dumps(data)).encode()
        start_response(status,[('Content-Type',content_type),('Content-Length',str(len(body))),('Cache-Control','no-store'),('X-Content-Type-Options','nosniff'),('X-Frame-Options','DENY'),('Referrer-Policy','no-referrer'),('Content-Security-Policy',"default-src 'none'; img-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"),('X-Request-ID',request_id)]+extra)
        return [b'' if method=='HEAD' else body]
    from .pg_pool import PoolUnavailable
    from .pg_runtime import PgTarget
    if isinstance(config.database, PgTarget) and config.database.pool is not None:
        def pooled_app(environ, start_response):
            try:
                return app(environ, start_response)
            except PoolUnavailable:
                body=b'{"error":"database_unavailable"}'
                start_response('503 Service Unavailable', [('Content-Type','application/json'),
                    ('Content-Length',str(len(body))),('Cache-Control','no-store'),
                    ('X-Content-Type-Options','nosniff')])
                return [b'' if environ.get('REQUEST_METHOD')=='HEAD' else body]
        return pooled_app
    return app

def main():
    config=Config.load()
    if config.environment=='staging':
        raise ValueError('Generic staging server blocked; use python -m tcdc.staging serve with an initialized workspace')
    migrate(config.database)
    with make_server(config.host,config.port,create_app(config)) as server: server.serve_forever()
if __name__=='__main__': main()
