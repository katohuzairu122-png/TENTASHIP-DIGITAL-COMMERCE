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


# Provider-neutral immutable replica contract. The database remains authoritative.
from contextlib import contextmanager
import stat
from typing import Protocol


class ObjectUnavailable(RuntimeError):
    """No storage path or provider detail should cross the HTTP boundary."""


class ImmutableObjects(Protocol):
    def get(self, key: str) -> bytes: ...
    def put_if_absent(self, key: str, data: bytes) -> None: ...


class LocalPrivateObjects:
    """POSIX-only private replica adapter for isolated tests.

    The caller supplies a trusted synthetic workspace; not a shared filesystem.
    No list, public URL, overwrite or canonical deletion operation.
    """
    MAX_BYTES = 524288

    def __init__(self, root):
        if os.name != 'posix' or not hasattr(os, 'O_NOFOLLOW'):
            raise ValueError('Private object rehearsal requires POSIX no-follow support')
        self.root = Path(os.path.abspath(root))
        if any(p.is_symlink() for p in (self.root, *self.root.parents)):
            raise ObjectUnavailable('Unsafe private storage directory')
        self.root.mkdir(mode=0o700, exist_ok=True)
        with self._directory():
            pass

    @contextmanager
    def _directory(self):
        fd = None
        try:
            fd = os.open(self.root, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
            info = os.fstat(fd)
            if info.st_uid != os.geteuid() or stat.S_IMODE(info.st_mode) != 0o700:
                raise ObjectUnavailable('Unsafe private storage directory')
            yield fd
        except OSError as exc:
            raise ObjectUnavailable('Private storage unavailable') from None
        finally:
            if fd is not None:
                os.close(fd)

    @staticmethod
    def _key(key):
        if not isinstance(key, str) or not re.fullmatch(r'[0-9a-f]{64}', key):
            raise ValueError('Invalid opaque replica key')
        return key

    def _read(self, fd, key):
        raw = os.open(key, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=fd)
        with os.fdopen(raw, 'rb') as stream:
            info = os.fstat(stream.fileno())
            if (not stat.S_ISREG(info.st_mode) or info.st_nlink != 1
                    or info.st_uid != os.geteuid() or stat.S_IMODE(info.st_mode) != 0o600
                    or not 1 <= info.st_size <= self.MAX_BYTES):
                raise ObjectUnavailable('Unsafe private object')
            data = stream.read(self.MAX_BYTES + 1)
            if len(data) != info.st_size or len(data) > self.MAX_BYTES:
                raise ObjectUnavailable('Invalid private object size')
            return data

    def get(self, key):
        key = self._key(key)
        with self._directory() as fd:
            try:
                return self._read(fd, key)
            except FileNotFoundError:
                raise KeyError(key) from None

    def put_if_absent(self, key, data):
        key = self._key(key)
        if type(data) is not bytes or not 1 <= len(data) <= self.MAX_BYTES:
            raise ValueError('Invalid replica bytes')
        with self._directory() as fd:
            tmp = '.tmp-' + uuid.uuid4().hex
            created = False
            try:
                raw = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW,
                              0o600, dir_fd=fd)
                created = True
                with os.fdopen(raw, 'wb') as stream:
                    stream.write(data)
                    stream.flush()
                    os.fsync(stream.fileno())
                # Atomically publish without replacing an existing immutable object.
                try:
                    os.link(tmp, key, src_dir_fd=fd, dst_dir_fd=fd, follow_symlinks=False)
                except FileExistsError:
                    pass
            finally:
                if created:
                    try:
                        os.unlink(tmp, dir_fd=fd)
                    except FileNotFoundError:
                        pass
            os.fsync(fd)
            # Concurrent publication can temporarily give the inode two links.
            # Fail closed during that interval rather than relaxing read checks.
            if self._read(fd, key) != data:
                raise ObjectUnavailable('Immutable replica conflict')
