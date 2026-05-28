from __future__ import annotations

import sys
import time


class PhaseLogger:
    def __init__(self, total_phases: int = 4) -> None:
        self.total = total_phases
        self._phase = 0
        self._t0 = time.perf_counter()
        self._phase_t0 = self._t0

    def phase(self, title: str) -> None:
        if self._phase > 0:
            elapsed = time.perf_counter() - self._phase_t0
            self._line(f"  ✓ phase {self._phase} done ({elapsed:.1f}s)")
        self._phase += 1
        self._phase_t0 = time.perf_counter()
        self._line("")
        self._line(f"━━━ Phase {self._phase}/{self.total}: {title} ━━━")

    def info(self, msg: str) -> None:
        self._line(f"  · {msg}")

    def done(self, msg: str = "Map build complete") -> None:
        if self._phase > 0:
            elapsed = time.perf_counter() - self._phase_t0
            self._line(f"  ✓ phase {self._phase} done ({elapsed:.1f}s)")
        total = time.perf_counter() - self._t0
        self._line("")
        self._line(f"━━━ {msg} (total {total:.1f}s) ━━━")

    @staticmethod
    def _line(msg: str) -> None:
        print(msg, flush=True)
