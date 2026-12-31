const RELATIVE_DAY = /^today(?:([+-]\d{1,4}))?$/;
/** 相对今天的天数，固定日期返回 null。 */
export function relativeDays(day: string): number | null {
  const match = RELATIVE_DAY.exec(day);
  return match && Number(match[1] ?? 0);
}

export const addDays = (date: string, days: number): string =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/** 按排期接在 last 之后的周期，还没有周期时从今天起找最近的开始日。不补已经过去的。 */
export function nextCycle(
  schedule: { weeks: number; startDay: number; cooldownWeeks: number },
  today: string,
  last?: string,
): { startsOn: string; endsOn: string } {
  const length = schedule.weeks * 7;
  const cooldown = schedule.cooldownWeeks * 7;
  const earliest = last ? addDays(last, 1 + cooldown) : today;
  const weekday = new Date(`${earliest}T00:00:00Z`).getUTCDay() || 7;
  let startsOn = addDays(earliest, (schedule.startDay - weekday + 7) % 7);
  while (addDays(startsOn, length - 1) < today) startsOn = addDays(startsOn, length + cooldown);
  return { startsOn, endsOn: addDays(startsOn, length - 1) };
}
