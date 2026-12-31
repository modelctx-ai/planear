import { X } from "lucide-react";
import { dateOf, shortDate } from "../lib/date.ts";
import { REGION, tr } from "../lib/i18n.ts";
import { parseDay } from "../lib/parse-date.ts";
import { Calendar } from "../ui/calendar.tsx";
import type { Menu, MenuItem } from "../ui/overlay.tsx";

const daysLater = (days: number) => {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return dateOf(date);
};

/** 选日期：可输入，可选常用的，下面是月历。 */
export function dateMenu(
  name: string,
  current: string | null | undefined,
  run: (day: string | null) => void,
  hint?: string,
): Menu {
  const weekday = new Date().getDay();
  const item = (label: string, day: string): MenuItem => {
    const date = new Date(`${day}T00:00:00`);
    return {
      key: label,
      label,
      hint: `${shortDate(date)} ${date.toLocaleDateString(REGION, { weekday: "short" })}`,
      selected: day === current,
      run: () => run(day),
    };
  };
  return {
    placeholder: tr(`${name}：明天、周五、1/20、3天后`, `${name}: tomorrow, fri, 1/20, 3 days`),
    hint,
    items: [
      item(tr("今天", "Today"), daysLater(0)),
      item(tr("明天", "Tomorrow"), daysLater(1)),
      item(tr("本周五", "This Friday"), daysLater((5 - weekday + 7) % 7)),
      item(tr("一周后", "In one week"), daysLater(7)),
      ...(current === null
        ? []
        : [
            {
              key: "none",
              label: tr("清除", "Clear"),
              icon: <X />,
              run: () => run(null),
            },
          ]),
    ],
    typed: (text, matched) => {
      const day = parseDay(text);
      return day && !matched.some(({ label }) => label === text)
        ? [{ ...item(text, day), key: "typed" }]
        : [];
    },
    footer: (close) => (
      <Calendar
        value={current}
        onPick={(day) => {
          close();
          run(day);
        }}
      />
    ),
  };
}
