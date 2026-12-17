"""Explicit test-only R2 composition. No ambient credential discovery or activation."""
import re
from pathlib import Path
from .environment import read_secret_file, safe_path
from .media_custody import MediaReplica
from .r2_storage import R2PrivateObjects

def build_r2_app(config, *, client_factory, account_id, bucket, workspace_id,
                 credential_file):
    """Construct the existing WSGI app using an explicitly injected SDK factory.

    A dedicated private synthetic bucket and stable workspace ID are required.
    The factory must construct a trusted S3 client, not accept user input.
    """
    if config.environment != 'test':
        raise ValueError('R2 runtime is synthetic-test only')
    for value in (account_id, workspace_id):
        if not isinstance(value, str) or not re.fullmatch(r'[a-f0-9]{32}', value):
            raise ValueError('Invalid isolated R2 configuration')
    if not isinstance(bucket, str) or not re.fullmatch(r'tcdc-test-[a-z0-9]{16,40}', bucket):
        raise ValueError('Dedicated synthetic bucket required')
    path = safe_path(credential_file)
    if not Path(credential_file).is_absolute() or path.is_relative_to(safe_path(config.root)):
        raise ValueError('Credential file must be outside workspace')
    raw = read_secret_file(path)
    import json
    try:
        value = json.loads(raw)
        if not isinstance(value, dict) or set(value) != {'access_key_id','secret_access_key'}:
            raise ValueError()
        if any(not isinstance(v,str) or not re.fullmatch(r'[A-Za-z0-9+/=_-]{16,128}',v) for v in value.values()):
            raise ValueError()
    except (ValueError, TypeError):
        raise ValueError('Invalid R2 credential file') from None
    try:
        client = client_factory(endpoint_url=f'https://{account_id}.r2.cloudflarestorage.com',
                                region_name='auto', access_key_id=value['access_key_id'],
                                secret_access_key=value['secret_access_key'])
    except Exception:
        raise ValueError('R2 client construction failed') from None
    replica = MediaReplica(config, r2_objects=R2PrivateObjects(client,bucket),
                           workspace_id=workspace_id)
    from .app import create_app
    return create_app(config, media_replica=replica)
