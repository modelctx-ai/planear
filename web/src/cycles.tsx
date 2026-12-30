import type { Cycle, TeamRef } from "../../src/contract/index.ts";
import { read, write } from "./api.ts";
import { today } from "./bits.tsx";
import { cycleName } from "./names.ts";
import { attempt, Dialog, type MenuItem, openDialog, openMenu, textOf } from "./ui.tsx";

/** 周期的操作，团队的周期列表和周期页共用。 */

export const cyclePath = (cycle: Pick<Cycle, "teamKey" | "number">) =>
  `/team/${cycle.teamKey}/cycle/${cycle.number}`;

export const createCycle = (team: string) => attempt(() => write("cycle.create", { team }));

export const createTeam = (done: (team: TeamRef) => void) =>
  openDialog(
    <Dialog
      title="新建团队"
      submit="新建"
      onSubmit={async (form) => {
        const { team } = await write("team.create", {
          key: textOf(form, "key").toUpperCase(),
          name: textOf(form, "name"),
        });
        done(team);
      }}
    >
      <div className="pair">
        <input name="name" required data-focus aria-label="名称" placeholder="名称" />
        <input
          name="key"
          required
          maxLength={10}
          pattern="[A-Za-z][A-Za-z0-9]*"
          aria-label="短码"
          placeholder="短码，如 FE"
        />
      </div>
    </Dialog>,
  );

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
        title={`结束${cycleName(cycle)}`}
        submit="结束"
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
            <span className="grow">{unfinished.total} 条未完成的任务移到</span>
            <select name="moveTo" data-focus>
              {next.map((c) => (
                <option key={c.id} value={c.id}>
                  {cycleName(c)}
                </option>
              ))}
              {next.length === 0 && <option value={NEW}>新的周期</option>}
              <option value="">不放入周期</option>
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
      title={`修改${cycleName(cycle)}`}
      submit="保存"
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
        aria-label="名称"
        placeholder={`周期 ${cycle.number}`}
        defaultValue={cycle.name ?? ""}
      />
      <div className="pair">
        <input
          name="startsOn"
          type="date"
          required
          aria-label="开始日期"
          defaultValue={cycle.startsOn}
        />
        <input
          name="endsOn"
          type="date"
          required
          aria-label="结束日期"
          defaultValue={cycle.endsOn}
        />
      </div>
    </Dialog>,
  );

export function openCycleActions(cycle: Cycle, anchor: Element, onDelete?: () => void) {
  const items: (MenuItem | false)[] = [
    canClose(cycle) && { key: "close", label: "结束周期", run: () => void closeCycle(cycle) },
    { key: "edit", label: "修改", run: () => editCycle(cycle) },
    {
      key: "delete",
      label: "删除",
      run: () =>
        void attempt(async () => {
          onDelete?.();
          await write("cycle.delete", { cycle: cycle.id });
        }),
    },
  ];
  openMenu({ anchor, placeholder: cycleName(cycle), items: items.filter((i) => i !== false) });
}
