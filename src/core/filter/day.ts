/** 某时刻在该时区的墙上时间，减去 UTC 后的毫秒数。 */
function offset(instant: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
  }).formatToParts(instant);
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value);
  const wall = Date.UTC(
    get("year"),
    get("month") - 1,
    get("day"),
    get("hour"),
    get("minute"),
    get("second"),
  );
  return wall - instant;
}

/** 该时刻在时区中的日期 YYYY-MM-DD。 */
export const dayOf = (time: Date, timeZone: string): string =>
  new Date(time.getTime() + offset(time.getTime(), timeZone)).toISOString().slice(0, 10);

export const addDays = (date: string, days: number): string =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/** 日期按字面比较，较早的在前。 */
export const inOrder = (a: string, b: string): [earlier: string, later: string] =>
  a < b ? [a, b] : [b, a];

/** 自然日 YYYY-MM-DD 之后第 addDays 天零点对应的 UTC 时刻，ISO 8601。 */
export function startOfDay(date: string, timeZone: string, addDays = 0): string {
  const midnight = Date.parse(`${date}T00:00:00Z`) + addDays * 86_400_000;
  // 先用近似时刻的偏移换算，再用换算结果的偏移修正，以跨过夏令时切换。
  const guess = midnight - offset(midnight, timeZone);
  return new Date(midnight - offset(guess, timeZone)).toISOString();
}
