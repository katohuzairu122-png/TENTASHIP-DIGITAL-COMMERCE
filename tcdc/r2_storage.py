"""Private R2 immutable replica adapter. No network access at import time."""
import re
from .storage import ObjectUnavailable

class R2PrivateObjects:
    MAX_BYTES = 524288

    def __init__(self, client, bucket):
        if not isinstance(bucket, str) or not re.fullmatch(r'[a-z0-9][a-z0-9-]{1,61}[a-z0-9]', bucket):
            raise ValueError('Invalid private bucket')
        self.client = client
        self.bucket = bucket

    @staticmethod
    def _key(key):
        if not isinstance(key, str) or not re.fullmatch(r'[0-9a-f]{64}', key):
            raise ValueError('Invalid opaque replica key')
        return key

    @staticmethod
    def _status(exc):
        response = getattr(exc, 'response', {})
        return response.get('ResponseMetadata', {}).get('HTTPStatusCode') if isinstance(response, dict) else None

    def get(self, key):
        key = self._key(key)
        try:
            response = self.client.get_object(Bucket=self.bucket, Key=key)
        except Exception as exc:
            if self._status(exc) == 404 and exc.response.get('Error', {}).get('Code') == 'NoSuchKey':
                raise KeyError(key) from None
            raise ObjectUnavailable('Private storage unavailable') from None
        body = None
        try:
            body = response['Body']
            size = response['ContentLength']
            if type(size) is not int or not 1 <= size <= self.MAX_BYTES:
                raise ValueError('Invalid object size')
            data = body.read(self.MAX_BYTES + 1)
            if type(data) is not bytes or len(data) != size:
                raise ValueError('Invalid object size')
            return data
        except Exception:
            raise ObjectUnavailable('Private storage unavailable') from None
        finally:
            if body is not None:
                try:
                    body.close()
                except Exception:
                    raise ObjectUnavailable('Private storage unavailable') from None

    def put_if_absent(self, key, data):
        key = self._key(key)
        if type(data) is not bytes or not 1 <= len(data) <= self.MAX_BYTES:
            raise ValueError('Invalid replica bytes')
        try:
            self.client.put_object(Bucket=self.bucket, Key=key, Body=data,
                                   IfNoneMatch='*', ContentType='application/octet-stream')
        except Exception as exc:
            if self._status(exc) not in (409, 412):
                raise ObjectUnavailable('Private storage unavailable') from None
        try:
            existing = self.get(key)
        except KeyError:
            raise ObjectUnavailable('Private storage unavailable') from None
        if existing != data:
            raise ObjectUnavailable('Immutable replica conflict')
