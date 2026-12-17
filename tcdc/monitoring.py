"""Local, aggregate infrastructure observation. No provider or customer telemetry."""
import argparse
from dataclasses import dataclass
import json
import os
from pathlib import Path
import stat
from threading import Lock
from time import monotonic, process_time

from .db import connect, restore_quarantined
from .jobs import Jobs
from .release import schema_ready
from .staging import checked_config
from .environment import validate_settings


class RuntimeMetrics:
    """Fixed-cardinality, process-local counters. Never store request data or paths."""
    def __init__(self):
        self._lock=Lock()
        self._started=monotonic()
        self._cpu=process_time()
        self._counts=dict(requests=0,inflight=0,completed=0,server_errors=0,
                          client_errors=0,aborted=0,response_bytes=0,
                          elapsed_ms=0,max_elapsed_ms=0)

    def wrap(self, app):
        def observed(env,start):
            began=monotonic()
            code=None
            sent=0
            finished=False
            iterable=None
            with self._lock:
                self._counts['requests']+=1
                self._counts['inflight']+=1
            def capture(status,headers,exc_info=None):
                nonlocal code
                code=int(status.split()[0])
                return start(status,headers,exc_info) if exc_info is not None else start(status,headers)
            try:
                iterable=app(env,capture)
                for chunk in iterable:
                    sent+=len(chunk)
                    yield chunk
                finished=True
            finally:
                try:
                    if iterable is not None and hasattr(iterable,'close'):iterable.close()
                finally:
                    elapsed=int((monotonic()-began)*1000)
                    with self._lock:
                        c=self._counts
                        c['inflight']-=1
                        c['completed']+=int(finished)
                        c['aborted']+=int(not finished)
                        c['server_errors']+=int(code is not None and 500<=code<600)
                        c['client_errors']+=int(code is not None and 400<=code<500)
                        c['response_bytes']+=sent
                        c['elapsed_ms']+=elapsed
                        c['max_elapsed_ms']=max(c['max_elapsed_ms'],elapsed)
        return observed

    def snapshot(self):
        with self._lock:
            result=dict(self._counts)
        result.update(uptime_ms=int((monotonic()-self._started)*1000),
                      cpu_ms=int((process_time()-self._cpu)*1000))
        # Linux ru_maxrss reports KiB, not current RSS or billable memory.
        result['peak_rss_bytes']=None
        if os.name=='posix':
            import sys
            if sys.platform.startswith('linux'):
                import resource
                result['peak_rss_bytes']=resource.getrusage(resource.RUSAGE_SELF).ru_maxrss*1024
        return result


@dataclass(frozen=True)
class Thresholds:
    pool_percent:int=80
    ready_jobs:int=100
    oldest_ready_seconds:int=300
    media_bytes:int=64*1024*1024
    database_bytes:int=128*1024*1024
    server_error_percent:int=5
    min_requests:int=20

    def __post_init__(self):
        for name,maximum in (('pool_percent',100),('ready_jobs',1000000),
                             ('oldest_ready_seconds',86400),('media_bytes',2**50),
                             ('database_bytes',2**50),('server_error_percent',100),
                             ('min_requests',1000000)):
            v=getattr(self,name)
            if type(v) is not int or not 1<=v<=maximum:
                raise ValueError('Invalid observation threshold')


def alerts(report, limits=Thresholds()):
    findings=[]
    def add(code,condition):
        if condition:findings.append(code)
    q=report['jobs'];p=report['pool'];m=report['media'];db=report['database'];http=report['runtime']
    add('JOB_BACKLOG',q['ready']>=limits.ready_jobs)
    add('JOB_WAIT_AGE',q['oldest_ready_seconds']>=limits.oldest_ready_seconds)
    add('EXPIRED_LEASES',q['expired']>0)
    add('DEAD_LETTERS',q['dead']>0)
    add('EXHAUSTED_QUEUED',q['exhausted_queued']>0)
    add('MEDIA_USAGE',m['canonical_bytes']>=limits.media_bytes)
    add('DATABASE_USAGE',db['bytes']>=limits.database_bytes)
    if p is not None:
        add('POOL_SATURATION',100*p['leased']>=limits.pool_percent*p['maximum'])
        add('POOL_WAITERS',p['waiting']>0)
        add('POOL_REJECTIONS',p['rejected']>0)
        add('POOL_CLOSED',p['closed'])
    if http is not None:
        add('HTTP_SERVER_ERRORS',http['completed']>=limits.min_requests and
            100*http['server_errors']>=limits.server_error_percent*(http['completed']+http['aborted']))
        add('HTTP_ABORTED',http['aborted']>0)
    return findings


def snapshot(config, *, metrics=None, limits=Thresholds()):
    from .pg_runtime import PgTestConfig
    postgres=isinstance(config,PgTestConfig)
    if postgres:
        if config.environment!='test' or config.pool is None:
            raise ValueError('Explicit pooled test observation required')
    elif config.environment=='staging':
        config=checked_config(config.root)
    else:
        raise ValueError('Explicit synthetic observation required')
    if not schema_ready(config.database) or restore_quarantined(config.database):
        raise ValueError('Observation target unavailable')
    with connect(config.database) as c:
        c.execute('BEGIN')
        if c.execute("SELECT 1 FROM system_metadata WHERE key='restore_quarantine'").fetchone():
            raise ValueError('Observation target quarantined')
        row=c.execute('SELECT COUNT(*),COALESCE(SUM(length(png)),0) FROM product_media_objects').fetchone()
        media={'objects':row[0],'canonical_bytes':row[1]}
        if postgres:
            size=c.execute("""SELECT COALESCE(SUM(pg_total_relation_size(oid)),0)
                FROM pg_class WHERE relnamespace=current_schema()::regnamespace AND relkind IN ('r','m')""").fetchone()[0]
            database={'bytes':size,'scope':'schema_relation_total'}
        else:
            # SQLite file plus transient WAL/SHM, not logical row sizes or provider storage.
            size=0
            for path in (config.database,config.root/'tcdc.sqlite3-wal',config.root/'tcdc.sqlite3-shm'):
                try:s=path.lstat()
                except FileNotFoundError:continue
                if not stat.S_ISREG(s.st_mode) or s.st_nlink!=1:raise ValueError('Unsafe database file')
                size+=s.st_size
            database={'bytes':size,'scope':'sqlite_files'}
    report={'scope':'synthetic_only','environment':config.environment,
            'database':database,'media':media,'jobs':Jobs(config.database).status(),
            'pool':config.pool.snapshot() if postgres else None,
            'runtime':metrics.snapshot() if metrics is not None else None,
            'provider_billing':{'status':'not_connected','actual_minor':None,
                                'currency':None,'spend_authorized':False},
            'thresholds':dict(limits.__dict__)}
    report['alerts']=alerts(report,limits)
    return report


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('workspace',type=Path)
    p.add_argument('--fail-on-alert',action='store_true')
    args=p.parse_args()
    try:
        if os.environ.get('TCDC_ENV')!='staging':raise ValueError('Explicit staging required')
        validate_settings('staging')
        report=snapshot(checked_config(args.workspace))
        print(json.dumps(report,sort_keys=True))
        return 2 if args.fail_on_alert and report['alerts'] else 0
    except Exception:
        p.exit(1,'Infrastructure observation blocked or unavailable\n')


if __name__=='__main__':
    raise SystemExit(main())
