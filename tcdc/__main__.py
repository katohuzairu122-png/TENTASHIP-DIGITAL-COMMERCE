import argparse
from .config import Config
from .db import migrate
from .jobs import Jobs
from .app import main
p=argparse.ArgumentParser(); p.add_argument('command',choices=['serve','migrate','worker-once','enqueue-demo']); a=p.parse_args()
if a.command=='serve': main()
else:
    c=Config.load()
    if c.environment=='staging':
        p.exit(1,'Generic staging mutation blocked; use the explicit staging rehearsal commands\n')
    migrate(c.database); q=Jobs(c.database)
    if a.command=='worker-once': print('processed' if q.run_once() else 'idle')
    elif a.command=='enqueue-demo': print(q.enqueue('foundation.noop',{}))
    else: print('migrations applied')
