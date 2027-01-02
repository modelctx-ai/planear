/** 自动清理的期限，服务端与网页共用，见 docs/design/cleanup.md。 */
export const ARCHIVED_MONTHS = 3;
export const RESTORABLE_DAYS = 30;

const DAY = 24 * 60 * 60 * 1000;
/** 早于这一刻删除的才能清除。 */
export const purgeLimit = (now: Date) =>
  new Date(now.getTime() - RESTORABLE_DAYS * DAY).toISOString();

/** 最早何时彻底清除。自动清理没有开启时为空。 */
export function purgeAfter(deletedAt: string | null, cleanupSince: string | null): Date | null {
  if (!deletedAt || !cleanupSince) return null;
  const from = Math.max(Date.parse(deletedAt), Date.parse(cleanupSince));
  return new Date(from + RESTORABLE_DAYS * DAY);
}
