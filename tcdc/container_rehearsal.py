"""CF-01 synthetic container packaging only; never a production launcher."""
import os
import tempfile
from pathlib import Path
from .staging import initialize, checked_config
from .runtime import bounded_app, options, response
from .environment import validate_settings

def main():
    if os.environ.get('TCDC_ENV') != 'staging' or os.environ.get('CF_TCDC_SYNTHETIC') != '1':
        raise SystemExit('Explicit synthetic container rehearsal required')
    validate_settings('staging')
    from gunicorn.app.base import BaseApplication
    with tempfile.TemporaryDirectory(prefix='tcdc-synthetic-') as tmp:
        workspace=Path(tmp)/'workspace'
        initialize(workspace)
        settings=options(8080,1)
        # The container bridge requires an internal non-loopback listener.
        # Never publish this rehearsal to a public route. Allow only health probes
        # and explicitly marked synthetic requests via the local acceptance harness.
        settings.update(bind='0.0.0.0:8080',graceful_timeout=15)
        class Rehearsal(BaseApplication):
            def load_config(self):
                for k,v in settings.items():self.cfg.set(k,v)
            def load(self):
                app=bounded_app(checked_config(workspace,8080))
                def isolated(env,start):
                    if env.get('REMOTE_ADDR')!='127.0.0.1':
                        return response(env,start,'403 Forbidden',{'error':'synthetic_loopback_only'})
                    return app(env,start)
                return isolated
        Rehearsal().run()
if __name__=='__main__':main()
