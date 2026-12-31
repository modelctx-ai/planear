import { REGION, tr } from "../lib/i18n.ts";
import { Dialog, textOf } from "../ui/dialog.tsx";
import { type Anchor, openDialog, openMenu } from "../ui/overlay.tsx";

/** 几天后的某个整点。 */
const at = (days: number, hour: number) => {
  const time = new Date();
  time.setDate(time.getDate() + days);
  time.setHours(hour, 0, 0, 0);
  return time;
};
export const timeText = (time: Date) =>
  time.toLocaleString(REGION, {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

/** 选一个将来的时间，收件箱稍后提醒和任务提醒共用。已经过去的不列。 */
export function openLaterMenu(
  title: string,
  run: (until: Date | null) => unknown,
  { anchor, clear }: { anchor?: Anchor; clear?: string | false } = {},
) {
  const toMonday = (8 - new Date().getDay()) % 7 || 7;
  const hour = 3_600_000;
  const options: [string, Date][] = [
    [tr("1 小时后", "In 1 hour"), new Date(Date.now() + hour)],
    [tr("3 小时后", "In 3 hours"), new Date(Date.now() + 3 * hour)],
    [tr("今晚", "This evening"), at(0, 18)],
    [tr("明天早上", "Tomorrow morning"), at(1, 9)],
    [tr("下周一", "Next Monday"), at(toMonday, 9)],
    [tr("一个月后", "In a month"), at(30, 9)],
  ];
  openMenu({
    anchor,
    placeholder: title,
    items: [
      ...options
        .filter(([, time]) => time.getTime() > Date.now())
        .map(([label, time]) => ({
          key: label,
          label,
          hint: timeText(time),
          run: () => void run(time),
        })),
      {
        key: "custom",
        label: tr("选择时间", "Pick a time"),
        run: () =>
          openDialog(
            <Dialog
              title={title}
              submit={tr("保存", "Save")}
              onSubmit={async (form) => run(new Date(textOf(form, "until")))}
            >
              <input
                type="datetime-local"
                name="until"
                required
                data-focus
                aria-label={tr("提醒时间", "Reminder time")}
              />
            </Dialog>,
          ),
      },
      ...(clear ? [{ key: "clear", label: clear, run: () => void run(null) }] : []),
    ],
  });
}
