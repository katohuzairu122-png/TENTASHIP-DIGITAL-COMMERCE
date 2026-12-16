from dataclasses import dataclass
from pathlib import Path
import os

@dataclass(frozen=True)
class Config:
    environment: str
    root: Path
    host: str = '127.0.0.1'
    port: int = 8080

    def __post_init__(self):
        if self.environment not in ('development', 'test', 'staging'):
            raise ValueError('Production and unknown environments are blocked in this package')
        if self.host not in ('127.0.0.1', '::1'):
            raise ValueError('Local prototype must bind loopback only')
        if type(self.port) is not int or not 1 <= self.port <= 65535:
            raise ValueError('Invalid port')

    @classmethod
    def load(cls):
        env = os.getenv('TCDC_ENV', 'development')
        if env not in ('development', 'test', 'staging'):
            raise ValueError('Production and unknown environments are blocked in this package')
        root = Path(os.getenv('TCDC_DATA_DIR', '.data')).resolve() / env
        host = os.getenv('TCDC_HOST', '127.0.0.1')
        if host not in ('127.0.0.1', '::1'):
            raise ValueError('Local prototype must bind loopback only')
        port = int(os.getenv('TCDC_PORT', '8080'))
        if not 1 <= port <= 65535:
            raise ValueError('Invalid port')
        return cls(env, root, host, port)

    @property
    def database(self): return self.root / 'tcdc.sqlite3'
