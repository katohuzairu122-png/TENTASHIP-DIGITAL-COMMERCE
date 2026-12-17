"""Explicit, process-owned bounded pool for the disposable PostgreSQL runtime.

No ambient activation, prewarming, background polling, external DSN or provider.
A pool is owned by one process, shared by its threads, and explicitly closed.
"""
from collections import deque
from contextlib import contextmanager
import os
import secrets
import hmac
from .environment import pg_secret, secret_stamp
from threading import Condition
from time import monotonic

from . import pg_rehearsal as pg


class PoolUnavailable(RuntimeError):
    """Capacity or connection failure; never auto-retry a commercial mutation."""


class PgPool:
    def __init__(self, *, maximum=4, wait_seconds=2, idle_seconds=30, max_waiters=8):
        self._credential_key = secrets.token_bytes(32)
        self._credential_stamp = secret_stamp(pg_secret(),self._credential_key)
        if (type(maximum) is not int or not 1 <= maximum <= 8
                or type(wait_seconds) is not int or not 1 <= wait_seconds <= 5
                or type(idle_seconds) is not int or not 1 <= idle_seconds <= 120
                or type(max_waiters) is not int or not 1 <= max_waiters <= 16):
            raise ValueError('Invalid bounded pool configuration')
        self.maximum, self.wait_seconds = maximum, wait_seconds
        self.idle_seconds, self.max_waiters = idle_seconds, max_waiters
        self._pid = os.getpid()
        self._cv = Condition()
        self._idle = deque()
        self._total = self._leased = self._waiting = 0
        self._closed = False
        self._counts = dict(created=0, reused=0, discarded=0, rejected=0, peak=0,
                            completed_leases=0, lease_ms=0, acquisition_ms=0)

    def _owner(self):
        if os.getpid() != self._pid:
            raise PoolUnavailable('Pool cannot cross a process boundary')

    @staticmethod
    def _dispose(raw):
        try:
            raw.close()
        except Exception:
            pass

    def _expire(self):
        # Called under the condition. No timer or background DB traffic.
        now = monotonic()
        while self._idle and now-self._idle[0][1] >= self.idle_seconds:
            raw, _ = self._idle.popleft()
            self._dispose(raw)
            self._total -= 1
            self._counts['discarded'] += 1

    def _acquire(self):
        self._owner()
        try:
            unchanged=hmac.compare_digest(self._credential_stamp,secret_stamp(pg_secret(),self._credential_key))
        except ValueError:
            self.close()
            raise PoolUnavailable('Credential unavailable; recreate pool explicitly') from None
        if not unchanged:
            self.close()
            raise PoolUnavailable('Credential changed; recreate pool explicitly')
        deadline = monotonic()+self.wait_seconds
        waited = False
        with self._cv:
            while True:
                if self._closed:
                    raise PoolUnavailable('Pool closed')
                if waited and monotonic() >= deadline:
                    self._counts['rejected'] += 1
                    raise PoolUnavailable('Database capacity temporarily unavailable')
                self._expire()
                if self._idle:
                    raw, _ = self._idle.pop()
                    self._leased += 1
                    self._counts['reused'] += 1
                    return raw
                if self._total < self.maximum:
                    self._total += 1
                    self._leased += 1
                    self._counts['peak'] = max(self._counts['peak'], self._total)
                    break
                remaining = deadline-monotonic()
                if remaining <= 0 or self._waiting >= self.max_waiters:
                    self._counts['rejected'] += 1
                    raise PoolUnavailable('Database capacity temporarily unavailable')
                self._waiting += 1
                waited = True
                try:
                    self._cv.wait(remaining)
                finally:
                    self._waiting -= 1
        # The underlying fixed loopback connector has its own 5s connect timeout.
        raw = None
        try:
            raw = pg.connect()
            if not hmac.compare_digest(self._credential_stamp,secret_stamp(pg_secret(),self._credential_key)):
                self.close()
                raise PoolUnavailable('Credential changed during connection')
            raw.prepare_threshold = None
        except BaseException as exc:
            if raw is not None:
                self._dispose(raw)
            with self._cv:
                self._total -= 1
                self._leased -= 1
                self._counts['rejected'] += 1
                self._cv.notify_all()
            if isinstance(exc, Exception):
                raise PoolUnavailable('Database connection unavailable') from None
            raise
        with self._cv:
            self._counts['created'] += 1
            if self._closed:
                self._dispose(raw)
                self._total -= 1
                self._leased -= 1
                self._counts['discarded'] += 1
                self._cv.notify_all()
                raise PoolUnavailable('Pool closed')
        return raw

    def _release(self, raw, reusable, lease_ms, acquisition_ms):
        # Always reset session state before reuse. Any uncertain state is discarded.
        if reusable:
            try:
                from psycopg.pq import TransactionStatus
                if raw.closed or raw.info.transaction_status != TransactionStatus.IDLE:
                    reusable = False
                else:
                    raw.execute('DISCARD ALL', prepare=False)
                    raw.execute('SET statement_timeout = 30000', prepare=False)
                    raw.execute('SET lock_timeout = 10000', prepare=False)
                    raw.execute('SET idle_in_transaction_session_timeout = 10000', prepare=False)
            except Exception:
                reusable = False
        with self._cv:
            self._counts['completed_leases'] += 1
            self._counts['lease_ms'] += lease_ms
            self._counts['acquisition_ms'] += acquisition_ms
            self._leased -= 1
            if reusable and not self._closed:
                self._idle.append((raw, monotonic()))
            else:
                self._dispose(raw)
                self._total -= 1
                self._counts['discarded'] += 1
            self._cv.notify_all()

    @contextmanager
    def lease(self):
        requested = monotonic()
        raw = self._acquire()
        granted = monotonic()
        reusable = False
        try:
            yield raw
            reusable = True
        finally:
            self._release(raw, reusable, int((monotonic()-granted)*1000),
                          int((granted-requested)*1000))

    def snapshot(self):
        self._owner()
        with self._cv:
            return dict(self._counts, maximum=self.maximum, total=self._total,
                        leased=self._leased, idle=len(self._idle), waiting=self._waiting,
                        closed=self._closed)

    def close(self):
        self._owner()
        with self._cv:
            self._closed = True
            while self._idle:
                raw, _ = self._idle.popleft()
                self._dispose(raw)
                self._total -= 1
                self._counts['discarded'] += 1
            self._cv.notify_all()
