const WINDOW_MS = 15 * 60 * 1000;

/**
 * 限制一段时间内的失败次数。尝试前先计数，成功后退回，并发的尝试因此也受限。
 * 只在内存中，重启后清零。
 */
export function createThrottle(now = Date.now) {
  const entries = new Map<string, { count: number; until: number }>();

  /** 任一项到达上限时返回空，否则返回成功后要调用的函数。 */
  return function attempt(limits: Record<string, number>): (() => void) | null {
    for (const [key, { until }] of entries) if (until <= now()) entries.delete(key);
    const keys = Object.keys(limits);
    if (keys.some((key) => (entries.get(key)?.count ?? 0) >= (limits[key] ?? 0))) return null;
    const counted = keys.map((key) => {
      const entry = entries.get(key) ?? { count: 0, until: now() + WINDOW_MS };
      entry.count += 1;
      entries.set(key, entry);
      return entry;
    });
    return () => {
      for (const entry of counted) entry.count -= 1;
    };
  };
}
