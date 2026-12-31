import type { Every } from "../../../contract/index.ts";
import { addDays } from "../../filter/day.ts";

/** 从 start 起第 n 个间隔的日期。当月没有这一天时取月底。 */
function occurrence(start: string, { unit, count }: Every, n: number): string {
  if (unit === "day" || unit === "week")
    return addDays(start, n * count * (unit === "week" ? 7 : 1));
  const [year = 0, month = 1, day = 1] = start.split("-").map(Number);
  const months = month - 1 + n * count * (unit === "year" ? 12 : 1);
  const last = new Date(Date.UTC(year, months + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, months, Math.min(day, last))).toISOString().slice(0, 10);
}

/** 从 start 起算，晚于 after 且不早于 notBefore 的第一次。 */
export function nextOccurrence(start: string, every: Every, after: string, notBefore = after) {
  for (let n = 0; ; n += 1) {
    const date = occurrence(start, every, n);
    if (date > after && date >= notBefore) return date;
  }
}
