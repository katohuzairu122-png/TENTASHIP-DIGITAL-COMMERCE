"""Synthetic-only encrypted, bounded offline snapshot transport.

Uses the existing immutable object interface; never restores into a live database.
A separately retained authenticated manifest reference and encryption key are required.
"""
import hashlib
import json
import secrets
import tempfile
from pathlib import Path
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from .backup import snapshot, rehearse
from .storage import ObjectUnavailable
from .r2_storage import R2PrivateObjects
from .environment import safe_path

CHUNK = 500000
MAX_TOTAL = 32 * 1024 * 1024
MAX_CHUNKS = 68

def _check(cfg, objects, key):
    if cfg.environment != 'test' or not isinstance(objects, R2PrivateObjects):
        raise ValueError('Synthetic R2 recovery only')
    if type(key) is not bytes or len(key) != 32:
        raise ValueError('Explicit 256-bit backup key required')

def _seal(cipher, raw, aad):
    nonce = secrets.token_bytes(12)
    return nonce + cipher.encrypt(nonce, raw, aad)

def _open(cipher, data, aad):
    try:
        return cipher.decrypt(data[:12], data[12:], aad)
    except Exception:
        raise ObjectUnavailable('Backup authentication failed') from None

def _put(objects, data):
    ref = hashlib.sha256(data).hexdigest()
    objects.put_if_absent(ref, data)
    return ref

def _get(objects, ref):
    try:
        data = objects.get(ref)
    except KeyError:
        raise ObjectUnavailable('Backup object missing') from None
    if hashlib.sha256(data).hexdigest() != ref:
        raise ObjectUnavailable('Backup object integrity failed')
    return data

def export_snapshot(cfg, objects, key, *, scratch):
    _check(cfg,objects,key)
    parent = safe_path(scratch)
    if parent.is_relative_to(safe_path(cfg.root)):
        raise ValueError('Scratch must be outside runtime')
    cipher = AESGCM(key)
    with tempfile.TemporaryDirectory(dir=parent) as tmp:
        root = Path(tmp)/'snapshot'
        snapshot(cfg,root)
        db = root/'snapshot.sqlite3'
        size = db.stat().st_size
        if not 1 <= size <= MAX_TOTAL:
            raise ValueError('Snapshot exceeds rehearsal bound')
        manifest = (root/'manifest.json').read_bytes()
        if len(manifest)>65536:
            raise ValueError('Snapshot manifest exceeds rehearsal bound')
        refs = []
        context = secrets.token_hex(16)
        with db.open('rb') as stream:
            for index, chunk in enumerate(iter(lambda:stream.read(CHUNK),b'')):
                refs.append(_put(objects,_seal(cipher,chunk,f'tcdc-backup:{context}:{index}'.encode())))
        record = json.dumps({'version':1,'context':context,'size':size,
                             'chunks':refs,'manifest':manifest.decode('utf-8')},
                            separators=(',',':')).encode()
        # Publish the manifest last; incomplete uploads have no usable reference.
        return _put(objects,_seal(cipher,record,b'tcdc-backup-manifest-v1'))

def restore_snapshot(cfg, objects, key, reference, destination, *, scratch):
    _check(cfg,objects,key)
    parent = safe_path(scratch)
    if parent.is_relative_to(safe_path(cfg.root)):
        raise ValueError('Scratch must be outside runtime')
    dest = safe_path(destination)
    if dest.exists() or dest.is_relative_to(safe_path(cfg.root)):
        raise ValueError('Fresh offline restore path required')
    cipher = AESGCM(key)
    try:
        record = json.loads(_open(cipher,_get(objects,reference),b'tcdc-backup-manifest-v1'))
        size, refs, context = record['size'],record['chunks'],record['context']
        if (record['version'] != 1 or type(size) is not int or not 1 <= size <= MAX_TOTAL
                or not isinstance(refs,list) or not 1 <= len(refs) <= MAX_CHUNKS
                or len(refs) != (size+CHUNK-1)//CHUNK or not isinstance(context,str)
                or len(context)!=32 or any(c not in '0123456789abcdef' for c in context)
                or not isinstance(record['manifest'],str) or len(record['manifest'].encode())>65536):
            raise ValueError()
    except (ValueError, TypeError, KeyError):
        raise ObjectUnavailable('Invalid backup manifest') from None
    with tempfile.TemporaryDirectory(dir=parent) as tmp:
        root = Path(tmp)
        with (root/'snapshot.sqlite3').open('xb') as out:
            remaining = size
            for index,ref in enumerate(refs):
                chunk = _open(cipher,_get(objects,ref),f'tcdc-backup:{context}:{index}'.encode())
                if len(chunk) != min(CHUNK,remaining):
                    raise ObjectUnavailable('Invalid backup chunk')
                out.write(chunk)
                remaining -= len(chunk)
        (root/'manifest.json').write_text(record['manifest'],encoding='utf-8')
        # Reuse established checksum, schema, credential rotation and quarantine checks.
        return rehearse(cfg,root,dest)
