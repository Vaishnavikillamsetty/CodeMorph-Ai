import time
from collections import defaultdict
from threading import Lock

from fastapi import HTTPException

WINDOW = 15 * 60
MOST = 8


class FailedLogins:
    """Counts wrong passwords in memory. Enough for one server process."""

    def __init__(self) -> None:
        self._times: dict[str, list[float]] = defaultdict(list)
        self._lock = Lock()

    def check(self, *keys: str) -> None:
        now = time.monotonic()
        with self._lock:
            for key in keys:
                recent = [t for t in self._times.get(key, []) if now - t < WINDOW]
                if recent:
                    self._times[key] = recent
                else:
                    self._times.pop(key, None)
                if len(recent) >= MOST:
                    raise HTTPException(429, "Too many wrong passwords. Try again in 15 minutes.")

    def add(self, *keys: str) -> None:
        with self._lock:
            for key in keys:
                self._times[key].append(time.monotonic())

    def clear(self, *keys: str) -> None:
        with self._lock:
            for key in keys:
                self._times.pop(key, None)


failed_logins = FailedLogins()
