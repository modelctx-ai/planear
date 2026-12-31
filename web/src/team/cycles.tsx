import type { Cycle } from "../../../src/contract/index.ts";
import { read, write } from "../lib/api.ts";
import { today } from "../lib/date.ts";
import { plural, tr } from "../lib/i18n.ts";
import { cycleName } from "../lib/names.ts";
import { DateInput } from "../ui/controls.tsx";
import { Dialog, textOf } from "../ui/dialog.tsx";
import { attempt, type MenuItem, openDialog, openMenu } from "../ui/overlay.tsx";

/** 周期的操作，团队的周期列表和周期页共用。 */

export const createCycle = (team: string) => attempt(() => write("cycle.create", { team }));

/** 已经开始的当前周期才能结束。 */
export const canClose = (cycle: Cycle) => cycle.state === "current" && cycle.startsOn <= today();

/** 还有未完成的任务时，先选它们的去处。没有下一个周期可以当场新建。 */
export const closeCycle = (cycle: Cycle) =>
  attempt(async () => {
    const unfinished = await read("issue.list", {
      filter: {
        all: [
          { field: "cycle", op: "in", values: [cycle.id] },
          { field: "phase", op: "not_in", values: ["done", "canceled"] },
          { field: "archived", op: "is", value: "all" },
        ],
      },
      limit: 1,
    });
    const next = (await read("cycle.list", { team: cycle.teamId })).filter(
      (c) => !c.closedAt && c.id !== cycle.id,
    );
    openDialog(
      <Dialog
        title={tr(`结束${cycleName(cycle)}`, `Complete ${cycleName(cycle)}`)}
        submit={tr("结束", "Complete")}
        onSubmit={async (form) => {
          let moveTo = textOf(form, "moveTo") || null;
          if (moveTo === NEW) {
            moveTo = (await write("cycle.create", { team: cycle.teamId })).cycle.id;
          }
          await write("cycle.close", { cycle: cycle.id, moveTo });
        }}
      >
        {unfinished.total > 0 && (
          <label className="setting">
            <span className="grow">
              {tr(
                `${unfinished.total} 条未完成的任务移到`,
                `Move ${plural(unfinished.total, "open issue")} to`,
              )}
            </span>
            <select name="moveTo" data-focus>
              {next.map((c) => (
                <option key={c.id} value={c.id}>
                  {cycleName(c)}
                </option>
              ))}
              {next.length === 0 && <option value={NEW}>{tr("新的周期", "New cycle")}</option>}
              <option value="">{tr("不放入周期", "No cycle")}</option>
            </select>
          </label>
        )}
      </Dialog>,
    );
  });
const NEW = "new";

const editCycle = (cycle: Cycle) =>
  openDialog(
    <Dialog
      title={tr(`修改${cycleName(cycle)}`, `Edit ${cycleName(cycle)}`)}
      submit={tr("保存", "Save")}
      onSubmit={(form) =>
        write("cycle.update", {
          cycle: cycle.id,
          name: textOf(form, "name") || null,
          startsOn: textOf(form, "startsOn"),
          endsOn: textOf(form, "endsOn"),
        })
      }
    >
      <input
        name="name"
        data-focus
        aria-label={tr("名称", "Name")}
        placeholder={tr(`周期 ${cycle.number}`, `Cycle ${cycle.number}`)}
        defaultValue={cycle.name ?? ""}
      />
      <div className="pair">
        <DateInput
          name="startsOn"
          required
          label={tr("开始日期", "Start date")}
          empty={tr("开始日期", "Start date")}
          defaultValue={cycle.startsOn}
        />
        <DateInput
          name="endsOn"
          required
          label={tr("结束日期", "End date")}
          empty={tr("结束日期", "End date")}
          defaultValue={cycle.endsOn}
        />
      </div>
    </Dialog>,
  );

export function openCycleActions(cycle: Cycle, anchor: Element, onDelete?: () => void) {
  const items: (MenuItem | false)[] = [
    canClose(cycle) && {
      key: "close",
      label: tr("结束周期", "Complete cycle"),
      run: () => void closeCycle(cycle),
    },
    { key: "edit", label: tr("修改", "Edit"), run: () => editCycle(cycle) },
    {
      key: "delete",
      label: tr("删除", "Delete"),
      run: () =>
        void attempt(async () => {
          onDelete?.();
          await write("cycle.delete", { cycle: cycle.id });
        }),
    },
  ];
  openMenu({ anchor, placeholder: cycleName(cycle), items: items.filter((i) => i !== false) });
}
