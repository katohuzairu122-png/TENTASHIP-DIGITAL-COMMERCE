"""Real loopback HTTP and process lifecycle acceptance; no shared services."""
import http.client
import json
import os
from pathlib import Path
import socket
import subprocess
import sys
import tempfile
import time

from tcdc.staging import initialize
from tcdc.db import connect


def request(port, path, method='GET', headers=None, body=None):
    conn = http.client.HTTPConnection('127.0.0.1', port, timeout=3)
    try:
        conn.request(method, path, body=body, headers=headers or {})
        res = conn.getresponse()
        return res.status, res.read()
    finally:
        conn.close()


def main():
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp) / 'synthetic'
        initialize(root)
        with socket.socket() as sock:
            sock.bind(('127.0.0.1', 0))
            port = sock.getsockname()[1]
        env = dict(os.environ, TCDC_ENV='staging', TCDC_HOST='127.0.0.1')
        env.pop('GUNICORN_CMD_ARGS', None)
        cmd = [sys.executable, '-m', 'tcdc.runtime', str(root), '--port', str(port)]
        for changes, args in [
            ({'TCDC_ENV':'production'}, []),
            ({'TCDC_HOST':'0.0.0.0'}, []),
            ({'GUNICORN_CMD_ARGS':'--bind 0.0.0.0:8080'}, []),
            ({}, ['--workers','5']),
        ]:
            result = subprocess.run(cmd+args, env=dict(env, **changes), capture_output=True, timeout=10)
            assert result.returncode != 0, 'unsafe configuration accepted'
        missing = subprocess.run([sys.executable, '-m', 'tcdc.runtime', str(root/'missing')],
                                 env=env, capture_output=True, timeout=10)
        assert missing.returncode != 0 and not (root/'missing').exists()
        # Test normal two-worker shutdown separately from quarantine injection.
        with tempfile.TemporaryFile() as output:
            proc = subprocess.Popen(cmd, env=env, stdout=output, stderr=output)
            try:
                deadline=time.monotonic()+20
                while time.monotonic()<deadline:
                    assert proc.poll() is None
                    try:
                        if request(port,'/health/ready')[0]==200:break
                    except (OSError,http.client.HTTPException):pass
                    time.sleep(.1)
                else:raise AssertionError('two-worker runtime not ready')
                proc.terminate()
                assert proc.wait(timeout=20)==0,'unclean ordinary SIGTERM shutdown'
            finally:
                if proc.poll() is None:proc.kill();proc.wait(timeout=5)
        # A single worker makes quarantine injection deterministic: readiness proves
        # the sole worker completed boot before the database is quarantined.
        with tempfile.TemporaryFile() as output:
            proc = subprocess.Popen(cmd+['--workers','1'], env=env, stdout=output, stderr=output)
            try:
                deadline = time.monotonic()+20
                while time.monotonic() < deadline:
                    assert proc.poll() is None, 'server exited during startup'
                    try:
                        if request(port, '/health/ready')[0] == 200:
                            break
                    except (OSError, http.client.HTTPException):
                        pass
                    time.sleep(.1)
                else:
                    raise AssertionError('runtime not ready')
                assert request(port,'/health/live') == (200,b'{"status":"alive"}')
                assert request(port,'/health/ready','HEAD') == (200,b'')
                assert request(port,'/api/v1/health')[0] == 200
                assert request(port,'/merchant/personal')[0] == 200
                assert request(port,'/health/live',headers={'X-Forwarded-Proto':'https'})[0] == 400
                assert request(port,'/health/live',headers={'Forwarded':'for=192.0.2.1'})[0] == 400
                assert request(port,'/health/live',headers={'Host':'example.invalid'})[0] == 400
                assert request(port,'/api/v1/health','POST',headers={'Content-Length':'1048577'})[0] == 413
                assert request(port,'/health/live','POST',body=b'')[0] == 405
                with connect(root/'tcdc.sqlite3') as db:
                    db.execute("INSERT INTO system_metadata(key,value) VALUES ('restore_quarantine','1')")
                assert request(port,'/health/ready')[0] == 503
                assert request(port,'/health/live')[0] == 200
                assert request(port,'/merchant/personal')[0] == 503
                proc.terminate()
                assert proc.wait(timeout=20) == 0, 'unclean SIGTERM shutdown'
                output.seek(0)
                logged=output.read().decode(errors='replace')
                summaries=[json.loads(line.split('TCDC aggregate runtime ',1)[1]) for line in logged.splitlines() if 'TCDC aggregate runtime ' in line]
                assert summaries and any(s['requests']>0 and s['server_errors']>0 for s in summaries), 'missing aggregate runtime evidence'
                blocked = subprocess.run(cmd, env=env, capture_output=True, timeout=10)
                assert blocked.returncode != 0, 'quarantined restart accepted'
                print('PASS real HTTP health, readiness, domain routes, host/proxy/body limits, quarantine readiness, SIGTERM and restart refusal')
            finally:
                if proc.poll() is None:
                    proc.kill()
                    proc.wait(timeout=5)
                output.seek(0)
                if sys.exc_info()[0] is not None:
                    print(output.read().decode(errors='replace')[-12000:])


if __name__ == '__main__':
    main()
