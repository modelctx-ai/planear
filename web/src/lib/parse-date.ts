const pad = (n: number) => String(n).padStart(2, "0");
const WEEKDAYS = ["日天", "一", "二", "三", "四", "五", "六"];
const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const MONTHS = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ");
const DIGITS = "零一二三四五六七八九十";
const number = (text: string) => {
  if (/^\d+$/.test(text)) return Number(text);
  return text === "两" ? 2 : DIGITS.indexOf(text);
};

/** 认出「明天」「周五」「1/20」「3天后」这类写法，得到 2026-01-20 或空。没写年份时取将来最近的一天。 */
export function parseDay(input: string, now = new Date()): string | null {
  const text = input.trim().toLowerCase().replace(/\s+/g, " ");
  const day = (days: number) => {
    const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() + days);
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  };
  const exact = (year: number, month: number, date: number) => {
    const time = new Date(year, month - 1, date);
    if (time.getMonth() !== month - 1 || time.getDate() !== date) return null;
    return `${year}-${pad(month)}-${pad(date)}`;
  };
  const coming = (month: number, date: number) => {
    const found = exact(now.getFullYear(), month, date);
    return found && found < day(0) ? exact(now.getFullYear() + 1, month, date) : found;
  };

  const named = { 今天: 0, today: 0, 明天: 1, tomorrow: 1, 后天: 2, 大后天: 3 }[text];
  if (named !== undefined) return day(named);

  let match = /^([\d一二两三四五六七八九十]+) ?(天|日|周|个星期|个?月)[之以]?后$/.exec(text);
  if (match?.[1] && match[2]) {
    const count = number(match[1]);
    if (count < 0) return null;
    if (match[2].endsWith("月")) return monthsLater(count);
    return day(count * (/天|日/.test(match[2]) ? 1 : 7));
  }
  match = /^(?:in )?(\d+) ?(d|w|m|days?|weeks?|months?)$/.exec(text);
  if (match?.[2]) {
    const count = Number(match[1]);
    if (match[2].startsWith("m")) return monthsLater(count);
    return day(count * (match[2].startsWith("w") ? 7 : 1));
  }
  function monthsLater(count: number) {
    const last = new Date(now.getFullYear(), now.getMonth() + count + 1, 0);
    return exact(last.getFullYear(), last.getMonth() + 1, Math.min(now.getDate(), last.getDate()));
  }

  match = /^(下?)(?:周|星期|礼拜)([一二三四五六日天])$/.exec(text);
  if (match?.[2]) {
    const target = WEEKDAYS.findIndex((names) => names.includes(match?.[2] ?? ""));
    // 一周从周一开始。
    const fromMonday = (n: number) => (n + 6) % 7;
    if (match[1]) return day(7 - fromMonday(now.getDay()) + fromMonday(target));
    return day((target - now.getDay() + 7) % 7);
  }
  match = /^(next )?(sun|mon|tue|wed|thu|fri|sat)[a-z]*$/.exec(text);
  if (match?.[2]) {
    const ahead = (DAYS.indexOf(match[2]) - now.getDay() + 7) % 7;
    return day(match[1] && ahead === 0 ? 7 : ahead);
  }

  match = /^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?$/.exec(text);
  if (match) return exact(Number(match[1]), Number(match[2]), Number(match[3]));
  match = /^(\d{1,2})(?:[-/.]|月)(\d{1,2})[日号]?$/.exec(text);
  if (match) return coming(Number(match[1]), Number(match[2]));
  match = /^([a-z]{3})[a-z]* (\d{1,2})$/.exec(text);
  if (match?.[1] && MONTHS.includes(match[1]))
    return coming(MONTHS.indexOf(match[1]) + 1, Number(match[2]));
  return null;
}
