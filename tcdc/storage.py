import os, re, uuid
from pathlib import Path

class PrivateStorage:
    MAX_BYTES = 1024*1024
    def __init__(self, root: Path):
        self.root=root; root.mkdir(parents=True,exist_ok=True,mode=0o700)
    def _path(self,key):
        if not re.fullmatch('[0-9a-f]{32}',key): raise ValueError('Invalid opaque object key')
        return self.root/key
    def put(self,data: bytes):
        if not isinstance(data,bytes) or len(data)>self.MAX_BYTES: raise ValueError('Invalid object')
        key=uuid.uuid4().hex; path=self._path(key)
        tmp=self.root/('.tmp-'+key)
        try:
            with os.fdopen(os.open(tmp,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600),'wb') as f:
                f.write(data); f.flush(); os.fsync(f.fileno())
            os.replace(tmp,path)
        finally: tmp.unlink(missing_ok=True)
        return key
    def get(self,key): return self._path(key).read_bytes()
