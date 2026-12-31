import type { Every, Issue, Recurrence } from "../../../src/contract/index.ts";
import { read, write } from "../lib/api.ts";
import { shortDate, today } from "../lib/date.ts";
import { tr } from "../lib/i18n.ts";
import { everyName, UNITS } from "../lib/names.ts";
import { DateInput } from "../ui/controls.tsx";
import { Dialog, textOf } from "../ui/dialog.tsx";
import { type Anchor, attempt, confirmMenu, type Menu, openDialog, toast } from "../ui/overlay.tsx";
import { ContentFields, choicesFor, contentOf } from "./content-fields.tsx";

/** 间隔与日期。 */
const ScheduleFields = ({
  every,
  date,
  label,
  min,
}: {
  every: Every;
  date: string;
  label: string;
  min?: string;
}) => (
  <div className="properties-row">
    <span>{tr("每", "Every")}</span>
    <input
      type="number"
      name="count"
      min={1}
      max={99}
      required
      aria-label={tr("间隔", "Interval")}
      defaultValue={every.count}
    />
    <select name="unit" aria-label={tr("单位", "Unit")} defaultValue={every.unit}>
      {(Object.keys(UNITS) as Every["unit"][]).map((unit) => (
        <option key={unit} value={unit}>
          {UNITS[unit]}
        </option>
      ))}
    </select>
    <span className="grow" />
    <span className="muted">{label}</span>
    <DateInput name="date" required label={label} empty={label} defaultValue={date} min={min} />
  </div>
);
const everyOf = (form: FormData): Every => ({
  count: Number(textOf(form, "count")),
  unit: textOf(form, "unit") as Every["unit"],
});

/** 让任务定时重复，它就是第一条。已在重复时改以后的，或停止。 */
export async function recurMenu(issue: Issue): Promise<Menu> {
  const { recurrence, dueDate } = await read("issue.get", { issue: issue.id });
  const placeholder = tr("定时重复", "Repeat");
  if (recurrence)
    return {
      placeholder,
      items: [
        {
          key: "edit",
          label: tr("修改以后的任务…", "Edit future issues…"),
          run: () => void editRecurrence(recurrence.id),
        },
        {
          key: "stop",
          label: tr("停止重复", "Stop repeating"),
          run: () => void attempt(() => write("recurrence.delete", { recurrence: recurrence.id })),
        },
      ],
    };
  const create = async (every: Every, firstDue?: string) => {
    const made = await write("recurrence.create", {
      issue: issue.id,
      every,
      ...(firstDue && { firstDue }),
    });
    const next = shortDate(new Date(`${made.recurrence.nextDue}T00:00:00`));
    toast(
      tr(
        `${everyName(every)}重复，下一条 ${next} 截止`,
        `Repeats ${everyName(every)}. The next one is due ${next}`,
      ),
    );
  };
  const presets: Every[] = [
    { count: 1, unit: "day" },
    { count: 1, unit: "week" },
    { count: 2, unit: "week" },
    { count: 1, unit: "month" },
    { count: 3, unit: "month" },
    { count: 1, unit: "year" },
  ];
  return {
    placeholder,
    items: [
      ...presets.map((every) => ({
        key: `${every.count} ${every.unit}`,
        label: everyName(every),
        run: () => void attempt(() => create(every)),
      })),
      {
        key: "custom",
        label: tr("自定义…", "Custom…"),
        run: () =>
          openDialog(
            <Dialog
              title={placeholder}
              submit={tr("保存", "Save")}
              onSubmit={(form) => create(everyOf(form), textOf(form, "date"))}
            >
              <ScheduleFields
                every={{ count: 1, unit: "week" }}
                date={dueDate ?? today()}
                label={tr("这一条的截止日", "This one is due")}
              />
            </Dialog>,
          ),
      },
    ],
  };
}

/** 修改以后新建的内容与间隔。 */
export const editRecurrence = (id: string) =>
  attempt(async () => {
    const found = (await read("recurrence.list", {})).find((r) => r.id === id);
    if (!found) return;
    const choices = await choicesFor(found);
    openDialog(
      <Dialog
        title={tr("以后的任务", "Future issues")}
        submit={tr("保存", "Save")}
        onSubmit={(form) => {
          const every = everyOf(form);
          const nextDue = textOf(form, "date");
          const same = every.count === found.every.count && every.unit === found.every.unit;
          return write("recurrence.update", {
            recurrence: found.id,
            version: found.version,
            ...contentOf(form),
            // 只在改动时提交，否则会重新起算。
            ...(!same && { every }),
            ...(nextDue !== found.nextDue && { nextDue }),
          });
        }}
      >
        <ContentFields initial={found} {...choices} titled />
        <ScheduleFields
          every={found.every}
          date={found.nextDue}
          label={tr("下一条的截止日", "Next one is due")}
        />
      </Dialog>,
    );
  });

export const stopRecurrence = (recurrence: Pick<Recurrence, "id">, anchor: Anchor) =>
  confirmMenu(
    tr("停止重复", "Stop repeating"),
    tr("停止，已建的任务保留", "Stop, keeping existing issues"),
    () => write("recurrence.delete", { recurrence: recurrence.id }),
    anchor,
  );
