import { ChevronLeft, ChevronRight } from "lucide-react";
import { useState } from "react";
import { dateOf, today } from "../lib/date.ts";
import { REGION, tr } from "../lib/i18n.ts";
import { IconButton } from "./controls.tsx";

/** 月历，一周从周一开始。 */
export function Calendar({
  value,
  onPick,
}: {
  value: string | null | undefined;
  onPick: (day: string) => void;
}) {
  const [first, setFirst] = useState(() => {
    const at = new Date(`${value ?? today()}T00:00:00`);
    return new Date(at.getFullYear(), at.getMonth(), 1);
  });
  const month = (by: number) => new Date(first.getFullYear(), first.getMonth() + by, 1);
  const lead = (first.getDay() + 6) % 7;
  const count = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  const days = Array.from(
    { length: Math.ceil((lead + count) / 7) * 7 },
    (_, index) => new Date(first.getFullYear(), first.getMonth(), index - lead + 1),
  );
  return (
    <div className="calendar">
      <header>
        <b className="grow">
          {first.toLocaleDateString(REGION, { year: "numeric", month: "long" })}
        </b>
        <IconButton label={tr("上个月", "Previous month")} onClick={() => setFirst(month(-1))}>
          <ChevronLeft />
        </IconButton>
        <IconButton label={tr("下个月", "Next month")} onClick={() => setFirst(month(1))}>
          <ChevronRight />
        </IconButton>
      </header>
      <div className="days">
        {days.slice(0, 7).map((day) => (
          <span key={day.getDay()} className="muted">
            {day.toLocaleDateString(REGION, { weekday: "narrow" })}
          </span>
        ))}
        {days.map((day) => {
          const key = dateOf(day);
          return (
            <button
              key={key}
              type="button"
              className={day.getMonth() === first.getMonth() ? "bare" : "bare other"}
              aria-pressed={key === value}
              aria-current={key === today() ? "date" : undefined}
              onClick={() => onPick(key)}
            >
              {day.getDate()}
            </button>
          );
        })}
      </div>
    </div>
  );
}
