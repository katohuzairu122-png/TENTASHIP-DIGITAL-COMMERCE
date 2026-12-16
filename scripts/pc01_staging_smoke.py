"""Rehearse local CLI and HTTP; no provider connections or real data."""
import json, os, socket, subprocess, sys, tempfile, time, urllib.request
from pathlib import Path

def cli(*args,expected=0):
    p=subprocess.run([sys.executable,'-m','tcdc.staging',*map(str,args)],capture_output=True,text=True,timeout=10)
    assert p.returncode==expected,(p.stdout,p.stderr)
    return p

with tempfile.TemporaryDirectory() as tmp:
    root=Path(tmp)/'fresh'
    result=json.loads(cli('init',root).stdout);assert result['local_ready'] and not result['release_ready'];print('PASS explicit fresh staging init')
    cli('init',root,expected=1);print('PASS reinitialization refused')
    result=json.loads(cli('status',root).stdout);assert result['quick_check_pass'] and result['foreign_keys_pass'];print('PASS database integrity and foreign key checks')
    cli('status',Path(tmp)/'missing',expected=1);print('PASS unmarked workspace refused')
    with socket.socket() as s:s.bind(('127.0.0.1',0));port=s.getsockname()[1]
    server=subprocess.Popen([sys.executable,'-m','tcdc.staging','serve',str(root),'--port',str(port)],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
    try:
        for _ in range(50):
            try:
                with urllib.request.urlopen(f'http://127.0.0.1:{port}/api/v1/ready',timeout=1) as r:assert json.load(r)['status']=='ready';break
            except OSError:
                if server.poll() is not None:raise RuntimeError('server exited')
                time.sleep(.1)
        else:raise RuntimeError('server not ready')
        print('PASS HTTP /api/v1/ready')
        for path in ['/api/v1/health','/merchant','/platform']:
            with urllib.request.urlopen(f'http://127.0.0.1:{port}'+path,timeout=5) as r:assert r.status==200 and r.headers['Cache-Control']=='no-store';assert r.read()
            print('PASS HTTP '+path)
    finally:
        server.terminate();server.wait(timeout=5)
    env=dict(os.environ,TCDC_ENV='production');p=subprocess.run([sys.executable,'-m','tcdc','serve'],env=env,capture_output=True,text=True,timeout=5);assert p.returncode!=0 and 'blocked' in p.stderr
    print('PASS inherited production environment refused')
