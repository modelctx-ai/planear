import { Plus } from "lucide-react";
import type { Label, LabelRef, Priority } from "../../../src/contract/index.ts";
import { readCached, write } from "../lib/api.ts";
import { tr } from "../lib/i18n.ts";
import { PRIORITIES } from "../lib/names.ts";
import { Avatar, Dot, labelColor } from "../ui/bits.tsx";
import { PriorityIcon } from "../ui/icons.tsx";
import { attempt, type Menu, type MenuItem } from "../ui/overlay.tsx";

/** 菜单中的次序，也是数字键。 */
const PRIORITY_ORDER: Priority[] = ["none", "urgent", "high", "normal", "low"];

export const priorityItems = (
  current: Priority | undefined,
  run: (priority: Priority) => void,
): MenuItem[] =>
  PRIORITY_ORDER.map((priority, digit) => ({
    key: priority,
    digit,
    label: PRIORITIES[priority],
    icon: <PriorityIcon priority={priority} />,
    selected: priority === current,
    run: () => run(priority),
  }));

const CHOSEN = "signal.assigned";
/** 最近选过的 3 个成员，排在我之后。 */
const recentlyChosen = (): string[] => JSON.parse(localStorage.getItem(CHOSEN) ?? "[]");

export async function memberItems(
  current: string | null | undefined,
  run: (id: string | null) => void,
  empty = tr("无经办人", "No assignee"),
): Promise<MenuItem[]> {
  const [me, members] = await Promise.all([
    readCached("member.me", {}),
    readCached("member.list", {}),
  ]);
  const recent = [me.id, ...recentlyChosen()];
  const rank = (id: string) => (recent.includes(id) ? recent.indexOf(id) : recent.length);
  const ordered = members
    .filter((m) => !m.disabled || m.id === current)
    .toSorted((a, b) => rank(a.id) - rank(b.id) || a.name.localeCompare(b.name));
  return [
    {
      key: "",
      label: empty,
      icon: <Avatar member={null} />,
      selected: current === null,
      run: () => run(null),
    },
    ...ordered.map((member) => ({
      key: member.id,
      words: member.handle,
      label: member.name,
      icon: <Avatar member={member} />,
      selected: member.id === current,
      run: () => {
        const next = [member.id, ...recentlyChosen().filter((id) => id !== member.id)];
        localStorage.setItem(CHOSEN, JSON.stringify(next.slice(0, 3)));
        run(member.id);
      },
    })),
  ];
}

type LabelChange = { addLabels: string[] } | { removeLabels: string[] };

/** 任务和项目共用的标签菜单，可连续选。已选的在最前，没有的可当场新建。 */
export async function labelMenu(
  current: LabelRef[],
  save: (change: LabelChange) => Promise<unknown>,
  hint?: string,
): Promise<Menu> {
  let labels = await readCached("label.list", {});
  let chosen = new Set(current.map((l) => l.id));
  const order = new Set(chosen);
  // 一次只提交一个，后一个等前一个完成。
  let last: Promise<unknown> = Promise.resolve();
  const submit = (change: LabelChange) => {
    last = last.then(() => attempt(() => save(change)));
  };
  const toggle = (label: Label) => {
    if (chosen.has(label.id)) {
      chosen = new Set([...chosen].filter((id) => id !== label.id));
      return submit({ removeLabels: [label.id] });
    }
    const others = label.group?.exclusive
      ? labels.filter((l) => l.group?.id === label.group?.id).map((l) => l.id)
      : [];
    chosen = new Set([...[...chosen].filter((id) => !others.includes(id)), label.id]);
    submit({ addLabels: [label.id] });
  };
  const rank = (label: Label) => (order.has(label.id) ? 0 : label.group ? 2 : 1);
  return {
    placeholder: tr("添加或移除标签", "Add or remove labels"),
    hint,
    items: () =>
      labels
        .filter((label) => !label.disabled || order.has(label.id))
        .toSorted(
          (a, b) => rank(a) - rank(b) || (a.group?.name ?? "").localeCompare(b.group?.name ?? ""),
        )
        .map((label) => ({
          key: label.id,
          label: label.name,
          words: label.group?.name ?? "",
          icon: <Dot color={labelColor(label)} />,
          selected: chosen.has(label.id),
          stay: true,
          section: (!order.has(label.id) && label.group?.name) || "",
          run: () => toggle(label),
        })),
    typed: (name, matched) =>
      matched.length
        ? []
        : [
            {
              key: "create",
              label: tr(`新建标签“${name}”`, `Create label “${name}”`),
              icon: <Plus />,
              run: () =>
                void attempt(async () => {
                  const { label } = await write("label.create", { name });
                  labels = [...labels, label];
                  await save({ addLabels: [label.id] });
                }),
            },
          ],
  };
}

/** 可切换的一排标签。单选组内换选。 */
export function LabelChips({
  labels,
  chosen,
  onChange,
}: {
  labels: Label[];
  chosen: string[];
  onChange: (chosen: string[]) => void;
}) {
  if (!labels.length) return null;
  const toggle = (label: Label) => {
    if (chosen.includes(label.id)) return onChange(chosen.filter((id) => id !== label.id));
    const others = chosen.filter((id) => {
      const other = labels.find((l) => l.id === id);
      return !label.group?.exclusive || other?.group?.id !== label.group.id;
    });
    onChange([...others, label.id]);
  };
  return (
    <div className="properties-row">
      {labels.map((label) => (
        <button
          key={label.id}
          type="button"
          className="chip"
          aria-pressed={chosen.includes(label.id)}
          onClick={() => toggle(label)}
        >
          <Dot color={labelColor(label)} />
          {label.name}
        </button>
      ))}
    </div>
  );
}
