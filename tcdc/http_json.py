"""Shared bounded JSON request decoder. Never coerce duplicate or ambiguous input."""
import json
import math
import re
from .identity import Fault


def _pairs(items):
    result = {}
    for key, value in items:
        if key in result:
            raise ValueError('duplicate member')
        result[key] = value
    return result


def _constant(value):
    raise ValueError('non-finite number')


def _validate(value, depth=0):
    if depth > 64:
        raise ValueError('nesting limit')
    if isinstance(value, str):
        value.encode('utf-8', errors='strict')
    elif isinstance(value, dict):
        for k, v in value.items():
            _validate(k, depth + 1)
            _validate(v, depth + 1)
    elif isinstance(value, list):
        for v in value:
            _validate(v, depth + 1)
    elif type(value) is float and not math.isfinite(value):
        raise ValueError('non-finite number')
    elif type(value) is int and not -(2**63) <= value <= 2**63 - 1:
        raise ValueError('integer outside signed 64-bit range')


def read_json(environ, maximum=16384, length_error='invalid_length'):
    if environ.get('CONTENT_TYPE', '').split(';')[0].strip().lower() != 'application/json':
        raise Fault(415, 'json_required')
    length = environ.get('CONTENT_LENGTH', '')
    if not isinstance(length, str) or not re.fullmatch(r'[0-9]{1,9}', length):
        raise Fault(400, length_error)
    size = int(length)
    if not 1 <= size <= maximum:
        raise Fault(400, length_error)
    try:
        raw = environ['wsgi.input'].read(size)
        if len(raw) != size:
            raise ValueError('truncated request')
        data = json.loads(raw.decode('utf-8', errors='strict'), object_pairs_hook=_pairs, parse_constant=_constant)
        if not isinstance(data, dict):
            raise ValueError('object required')
        _validate(data)
        return data
    except (ValueError, UnicodeError, RecursionError, OverflowError):
        raise Fault(400, 'invalid_json') from None
