"""TOTP calculation/verification primitive for the future institutional factor lifecycle.

Primitive only; institutional_mfa owns enrollment, encrypted custody and session issuance. No production authorization.
RFC 6238: 30-second counter, HMAC-SHA1 default, 6 digits; explicit test vectors.
The caller MUST atomically persist the returned counter as a replay fence before
issuing any session. Never use this helper alone as an authentication decision.
"""
import hashlib
import hmac
import re
import struct
import secrets


def new_seed():
    # Raw 160-bit seed; callers must encrypt before persistent storage.
    return secrets.token_bytes(20)


def code_at(seed, counter, *, digits=6, algorithm='sha1'):
    if (not isinstance(seed,bytes) or not 20<=len(seed)<=64 or
            type(counter) is not int or not 0<=counter<2**64 or
            type(digits) is not int or digits not in (6,8) or
            algorithm not in ('sha1','sha256','sha512')):
        raise ValueError('Invalid TOTP parameters')
    mac=hmac.new(seed,struct.pack('>Q',counter),getattr(hashlib,algorithm)).digest()
    offset=mac[-1]&15
    value=int.from_bytes(mac[offset:offset+4],'big')&0x7fffffff
    return str(value%10**digits).zfill(digits)


def matching_counter(seed, submitted, *, timestamp, last_counter=-1):
    """Return an unconsumed candidate counter, not an authentication grant.

    Fixed 30s step, +/-1 step tolerance, strictly newer than durable last counter.
    Compute every admissible comparison; never coerce input or accept Unicode digits.
    """
    if type(timestamp) is not int or not 0<=timestamp<2**63:
        raise ValueError('Invalid TOTP time')
    if type(last_counter) is not int or not -1<=last_counter<2**64:
        raise ValueError('Invalid replay fence')
    if not isinstance(submitted,str) or not re.fullmatch(r'[0-9]{6}',submitted):
        return None
    current=timestamp//30
    matches=[]
    for counter in range(max(0,current-1),current+2):
        equal=hmac.compare_digest(code_at(seed,counter),submitted)
        if equal and counter>last_counter:matches.append(counter)
    return max(matches) if matches else None
