import { useEffect, useState } from "react";

/**
 * Returns a clock reading in milliseconds and refreshes it on a coarse interval.
 *
 * Use it to keep relative times and age checks current without a per-frame timer. The interval runs only while
 * `enabled` is true and is cleared when the interval or flag changes and on unmount; a disabled clock keeps its last
 * value.
 *
 * @param intervalMs Refresh interval in milliseconds.
 * @param enabled Whether the clock ticks; defaults to true.
 * @param readClock Stable function for reading the clock; defaults to epoch milliseconds.
 */
export function useNow(intervalMs: number, enabled = true, readClock = Date.now): number {
  const [now, setNow] = useState(readClock);

  useEffect(() => {
    if (!enabled) return undefined;
    const timer = setInterval(() => setNow(readClock()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs, enabled, readClock]);

  return now;
}
