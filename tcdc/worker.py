"""Bounded, explicitly invoked synthetic background worker; no daemon activation."""
import argparse
from dataclasses import dataclass
import json
import os
from pathlib import Path
import signal
from threading import Event
from time import monotonic, process_time

from .jobs import Jobs
from .release import schema_ready
from .db import restore_quarantined
from .staging import checked_config, status as staging_status
from .environment import validate_settings


@dataclass(frozen=True)
class Limits:
    max_cycles: int = 20
    max_jobs: int = 10
    idle_seconds: int = 2
    max_idle: int = 3
    runtime_seconds: int = 60
    lease_seconds: int = 30

    def __post_init__(self):
        for name, low, high in (('max_cycles',1,100),('max_jobs',1,100),
                                ('idle_seconds',1,10),('max_idle',1,10),
                                ('runtime_seconds',1,300),('lease_seconds',5,60)):
            value = getattr(self,name)
            if type(value) is not int or not low <= value <= high:
                raise ValueError('Invalid worker limit: '+name)


class Worker:
    def __init__(self, config, limits=Limits(), *, stop=None):
        from .pg_runtime import PgTestConfig
        if isinstance(config,PgTestConfig):
            if config.environment!='test' or config.pool is None:
                raise ValueError('Explicit pooled PostgreSQL test worker required')
        elif config.environment=='staging':
            checked_config(config.root)
            if not staging_status(config.root)['local_ready']:
                raise ValueError('Synthetic workspace integrity failed')
        else:
            raise ValueError('Worker requires marked staging or pooled PostgreSQL test')
        if not isinstance(limits,Limits):
            raise ValueError('Explicit worker limits required')
        self.config=config
        self.jobs=Jobs(config.database)
        self.limits=limits
        self.stop=Event() if stop is None else stop

    def run(self):
        counts=dict(cycles=0,claimed=0,completed=0,failed=0,lease_lost=0,idle=0)
        began=monotonic()
        cpu=process_time()
        deadline=began+self.limits.runtime_seconds
        consecutive_idle=0
        reason='limit'
        # No migration, external work, provider operations or hidden scheduling.
        if not schema_ready(self.config.database) or restore_quarantined(self.config.database):
            raise ValueError('Worker database unavailable or quarantined')
        while counts['cycles']<self.limits.max_cycles and counts['claimed']<self.limits.max_jobs:
            if self.stop.is_set():
                reason='stopped';break
            if monotonic()>=deadline:
                reason='runtime_limit';break
            if self.config.environment=='staging':checked_config(self.config.root,verify_schema=False)
            outcome=self.jobs.process_one(self.limits.lease_seconds)
            counts['cycles']+=1
            counts[outcome]+=1
            if outcome=='idle':
                consecutive_idle+=1
                if consecutive_idle>=self.limits.max_idle:
                    reason='idle_limit';break
                self.stop.wait(min(self.limits.idle_seconds,max(0,deadline-monotonic())))
            else:
                counts['claimed']+=1
                consecutive_idle=0
        if self.stop.is_set():
            reason='stopped'
        return dict(counts,reason=reason,elapsed_ms=int((monotonic()-began)*1000),cpu_ms=int((process_time()-cpu)*1000))


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('action',choices=('run','status','dead-summary'))
    p.add_argument('workspace',type=Path)
    p.add_argument('--max-cycles',type=int,default=20)
    p.add_argument('--max-jobs',type=int,default=10)
    p.add_argument('--idle-seconds',type=int,default=2)
    p.add_argument('--max-idle',type=int,default=3)
    p.add_argument('--runtime-seconds',type=int,default=60)
    p.add_argument('--lease-seconds',type=int,default=30)
    args=p.parse_args()
    try:
        if os.environ.get('TCDC_ENV')!='staging' or os.environ.get('TCDC_HOST','127.0.0.1')!='127.0.0.1':
            raise ValueError('Explicit loopback staging required')
        validate_settings('staging')
        cfg=checked_config(args.workspace)
        limits=Limits(args.max_cycles,args.max_jobs,args.idle_seconds,args.max_idle,
                      args.runtime_seconds,args.lease_seconds)
        worker=Worker(cfg,limits)
        if args.action=='run':
            # Signal handler only requests stop. Finish the current bounded no-op
            # transaction; a killed process leaves a recoverable durable lease.
            for sig in (signal.SIGTERM,signal.SIGINT):
                signal.signal(sig,lambda *_:worker.stop.set())
            result=worker.run()
        elif args.action=='status':
            result=worker.jobs.status()
        else:
            result=worker.jobs.dead_summary()
        print(json.dumps(result,sort_keys=True))
    except Exception:
        p.exit(1,'Worker rehearsal blocked or unavailable\n')


if __name__=='__main__':
    main()
