import type { Cycle, EndedRange } from "../../../src/contract/index.ts";
import { REGION, tr } from "./i18n.ts";

/** 过了结束日期还没有人结束。 */
export const isOverdue = (cycle: Cycle) => !cycle.closedAt && cycle.endsOn < today();
/** 今年的和半年以内的不写年份。 */
export const shortDate = (time: Date) =>
  time.toLocaleDateString(REGION, {
    ...(time.getFullYear() !== new Date().getFullYear() &&
      Math.abs(time.getTime() - Date.now()) > 183 * 86_400_000 && { year: "numeric" }),
    month: tr("long", "short"),
    day: "numeric",
  });
export function ago(time: Date): string {
  const minutes = Math.floor((Date.now() - time.getTime()) / 60_000);
  if (minutes < 1) return tr("刚刚", "now");
  if (minutes < 60) return tr(`${minutes} 分钟`, `${minutes}m`);
  if (minutes < 24 * 60)
    return tr(`${Math.floor(minutes / 60)} 小时`, `${Math.floor(minutes / 60)}h`);
  if (minutes < 7 * 24 * 60)
    return tr(`${Math.floor(minutes / 60 / 24)} 天`, `${Math.floor(minutes / 60 / 24)}d`);
  return shortDate(time);
}

/** 浏览器所在时区的日期，如 2026-01-05。 */
export const dateOf = (time: Date) => {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${time.getFullYear()}-${pad(time.getMonth() + 1)}-${pad(time.getDate())}`;
};
export const today = () => dateOf(new Date());

export const ENDED_DAYS = { day: 1, week: 7, month: 30 } as const;
/** 某个结束范围最早包含的日期，按浏览器时区。 */
export function endedSince(range: Exclude<EndedRange, "all" | "none">): string {
  const from = new Date();
  from.setDate(from.getDate() - ENDED_DAYS[range]);
  return dateOf(from);
}
/** 距某日还有几天，已过为负。 */
export const daysUntil = (day: string) =>
  Math.round((Date.parse(day) - Date.parse(today())) / 86_400_000);
