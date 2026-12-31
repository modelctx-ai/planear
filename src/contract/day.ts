const RELATIVE_DAY = /^today(?:([+-]\d{1,4}))?$/;
/** 相对今天的天数，固定日期返回 null。 */
export function relativeDays(day: string): number | null {
  const match = RELATIVE_DAY.exec(day);
  return match && Number(match[1] ?? 0);
}
