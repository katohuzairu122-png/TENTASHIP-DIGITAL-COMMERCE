"""Private media custody boundary; database bytes remain authoritative."""
import hashlib
import hmac
import re
import os
from pathlib import Path
from .storage import LocalPrivateObjects, ObjectUnavailable

MAX_MEDIA = 524288
IDENTIFIER = re.compile(r'[0-9a-f]{32}')
DIGEST = re.compile(r'[0-9a-f]{64}')


def verified_bytes(data, digest):
    if not isinstance(data, (bytes, bytearray, memoryview)):
        raise ObjectUnavailable('Invalid media record')
    data = bytes(data)
    if (not 1 <= len(data) <= MAX_MEDIA or not data.startswith(b'\x89PNG\r\n\x1a\n')
            or not isinstance(digest, str) or not DIGEST.fullmatch(digest)
            or not hmac.compare_digest(hashlib.sha256(data).hexdigest(), digest)):
        raise ObjectUnavailable('Media integrity verification failed')
    return data


class MediaReplica:
    """Explicit synthetic read-through replica, never a source of authorization."""
    def __init__(self, config, *, r2_objects=None, workspace_id=None):
        if config.environment != 'test':
            raise ValueError('Object replica is synthetic-test only')
        from .pg_runtime import PgTarget
        target = config.database
        self.namespace = target.schema if isinstance(target, PgTarget) else 'sqlite'
        self.target = target
        root = Path(os.path.abspath(config.root))
        if any(p.is_symlink() for p in (root,*root.parents)):
            raise ValueError('Unsafe synthetic workspace')
        self.root = root.resolve()
        if not self.root.is_dir():
            raise ValueError('Existing synthetic workspace required')
        if r2_objects is None:
            if workspace_id is not None:
                raise ValueError('Unexpected external replica namespace')
            self.objects = LocalPrivateObjects(self.root / ('private-media-' + self.namespace))
        else:
            from .r2_storage import R2PrivateObjects
            if not isinstance(r2_objects, R2PrivateObjects):
                raise ValueError('Explicit R2 adapter required')
            if not isinstance(workspace_id, str) or not IDENTIFIER.fullmatch(workspace_id):
                raise ValueError('Explicit isolated replica namespace required')
            self.namespace = 'r2:' + workspace_id + ':' + self.namespace
            self.objects = r2_objects

    def assert_config(self, config):
        if (config.environment != 'test' or config.root.resolve() != self.root
                or config.database != self.target):
            raise ValueError('Replica workspace mismatch')

    def key(self, business, media):
        if not all(isinstance(i, str) and IDENTIFIER.fullmatch(i) for i in (business, media)):
            raise ObjectUnavailable('Invalid media identity')
        return hashlib.sha256(('tcdc:test:'+self.namespace+':'+business+':'+media).encode()).hexdigest()

    def read_verified(self, business, media, data, digest):
        authoritative = verified_bytes(data, digest)
        key = self.key(business, media)
        try:
            copy = self.objects.get(key)
        except KeyError:
            self.objects.put_if_absent(key, authoritative)
            try:
                copy = self.objects.get(key)
            except KeyError:
                raise ObjectUnavailable('Private storage unavailable') from None
        return verified_bytes(copy, digest)


def verify_inventory(rows):
    """Stream canonical records without printing identities or image data."""
    count = size = 0
    for data, digest in rows:
        payload = verified_bytes(data, digest)
        count += 1
        size += len(payload)
    return {'objects': count, 'bytes': size}
