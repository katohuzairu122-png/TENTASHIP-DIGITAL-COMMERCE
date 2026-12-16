"""Bounded Gunicorn rehearsal of the existing WSGI application.

No production activation, automatic migration, external binding or arbitrary
database selection. Run only on a fresh marked synthetic staging workspace.
"""
import argparse
import json
import os
import re
from pathlib import Path

from .app import create_app
from .staging import checked_config, status
from .db import restore_quarantined
from .release import schema_ready
from .environment import validate_settings
from .monitoring import RuntimeMetrics

MAX_BODY = 1_048_576
FORWARDED = ('HTTP_FORWARDED', 'HTTP_X_REAL_IP', 'HTTP_X_ORIGINAL_URL',
             'HTTP_X_REWRITE_URL', 'HTTP_X_URL_SCHEME', 'HTTP_X_SCHEME')


def response(environ, start, code, payload):
    body = json.dumps(payload, separators=(',', ':')).encode()
    start(code, [('Content-Type', 'application/json'), ('Content-Length', str(len(body))),
                 ('Cache-Control', 'no-store'), ('X-Content-Type-Options', 'nosniff')])
    return [b'' if environ.get('REQUEST_METHOD') == 'HEAD' else body]


def bounded_app(cfg, *, metrics=None):
    domain = create_app(cfg)

    def app(env, start):
        if (env.get('REMOTE_ADDR') != '127.0.0.1'
                or env.get('wsgi.url_scheme') != 'http'
                or any(key in FORWARDED or key.startswith('HTTP_X_FORWARDED')
                       for key in env)):
            return response(env, start, '400 Bad Request', {'error': 'untrusted_transport'})
        host = env.get('HTTP_HOST', '')
        if host not in ('127.0.0.1', f'127.0.0.1:{cfg.port}'):
            return response(env, start, '400 Bad Request', {'error': 'untrusted_host'})
        length = env.get('CONTENT_LENGTH', '')
        if env.get('HTTP_TRANSFER_ENCODING') or (
                length != '' and (not isinstance(length, str)
                                  or not re.fullmatch(r'[0-9]{1,9}', length))):
            return response(env, start, '400 Bad Request', {'error': 'invalid_length'})
        if length and int(length) > MAX_BODY:
            return response(env, start, '413 Payload Too Large', {'error': 'body_limit'})
        if env.get('REQUEST_METHOD') in ('POST', 'PUT', 'PATCH', 'DELETE') and not length:
            return response(env, start, '411 Length Required', {'error': 'length_required'})
        if env.get('PATH_INFO') in ('/health/live', '/health/ready'):
            if env.get('REQUEST_METHOD') not in ('GET', 'HEAD'):
                return response(env, start, '405 Method Not Allowed', {'error': 'method_not_allowed'})
            if env['PATH_INFO'] == '/health/live':
                return response(env, start, '200 OK', {'status': 'alive'})
            try:
                ready = checked_config(cfg.root,cfg.port).database == cfg.database
            except Exception:
                ready = False
            return response(env, start, '200 OK' if ready else '503 Service Unavailable',
                            {'status': 'ready' if ready else 'unavailable'})
        # Quarantined or inaccessible recovery material must never reach a domain route.
        try:
            unavailable = checked_config(cfg.root,cfg.port,verify_schema=False).database != cfg.database
        except Exception:
            unavailable = True
        if unavailable:
            return response(env, start, '503 Service Unavailable', {'error': 'runtime_unavailable'})
        return domain(env, start)
    return metrics.wrap(app) if metrics is not None else app


def options(port, workers):
    if type(port) is not int or not 1024 <= port <= 65535:
        raise ValueError('Rehearsal port must be 1024–65535')
    if type(workers) is not int or not 1 <= workers <= 4:
        raise ValueError('Worker count must be 1–4')
    return dict(bind=f'127.0.0.1:{port}', workers=workers, worker_class='sync',
                threads=1, timeout=30, graceful_timeout=15, backlog=32,
                limit_request_line=4094, limit_request_fields=64,
                limit_request_field_size=8190, max_requests=1000,
                max_requests_jitter=100, forwarded_allow_ips='',
                secure_scheme_headers={}, accesslog=None, preload_app=False,
                reload=False, daemon=False)


def serve(workspace, port, workers):
    if os.environ.get('TCDC_ENV') != 'staging':
        raise ValueError('Runtime accepts only explicit synthetic staging mode')
    validate_settings('staging')
    if os.environ.get('TCDC_HOST', '127.0.0.1') != '127.0.0.1':
        raise ValueError('Non-loopback binding prohibited')
    settings = options(port, workers)
    checked_config(workspace, port)
    if not status(workspace)['local_ready']:
        raise ValueError('Workspace integrity check failed')
    from gunicorn.app.base import BaseApplication

    worker_metrics={}

    def worker_exit(server,worker):
        metrics=worker_metrics.get('current')
        if metrics is not None:
            worker.log.info('TCDC aggregate runtime %s',json.dumps(metrics.snapshot(),sort_keys=True))

    settings['worker_exit']=worker_exit

    class Rehearsal(BaseApplication):
        def load_config(self):
            for name, value in settings.items():
                self.cfg.set(name, value)

        def load(self):
            # Check on each worker startup, without a migration or a shared DB.
            worker_metrics['current']=RuntimeMetrics()
            return bounded_app(checked_config(workspace, port),metrics=worker_metrics['current'])

    Rehearsal().run()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('workspace', type=Path)
    parser.add_argument('--port', type=int, default=8082)
    parser.add_argument('--workers', type=int, default=2)
    args = parser.parse_args()
    try:
        serve(args.workspace, args.port, args.workers)
    except (ValueError, OSError):
        parser.exit(1, 'Runtime rehearsal blocked by configuration or workspace validation\n')


if __name__ == '__main__':
    main()
