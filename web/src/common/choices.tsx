import type { Label, LabelRef, Priority } from "../../../src/contract/index.ts";
import { read } from "../lib/api.ts";
import { tr } from "../lib/i18n.ts";
import { PRIORITIES } from "../lib/names.ts";
import { Avatar, Dot, labelColor } from "../ui/bits.tsx";
import { PriorityIcon } from "../ui/icons.tsx";
import { type Anchor, attempt, type MenuItem, openMenu } from "../ui/overlay.tsx";

export const priorityItems = (
  current: Priority | undefined,
  run: (priority: Priority) => void,
): MenuItem[] =>
  (Object.keys(PRIORITIES) as Priority[]).map((priority) => ({
    key: priority,
    label: PRIORITIES[priority],
    icon: <PriorityIcon priority={priority} />,
    selected: priority === current,
    run: () => run(priority),
  }));

export async function memberItems(
  current: string | null | undefined,
  run: (id: string | null) => void,
  empty = tr("无经办人", "No assignee"),
): Promise<MenuItem[]> {
  const [me, members] = await Promise.all([read("member.me", {}), read("member.list", {})]);
  const ordered = members
    .filter((m) => !m.disabled || m.id === current)
    .toSorted((a, b) => Number(b.id === me.id) - Number(a.id === me.id));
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
      run: () => run(member.id),
    })),
  ];
}

type LabelChange = { addLabels: string[] } | { removeLabels: string[] };

/** 任务和项目共用的标签菜单。 */
export async function openLabelMenu(
  current: LabelRef[],
  save: (change: LabelChange) => unknown,
  anchor?: Anchor,
) {
  await attempt(async () => {
    const chosen = new Set(current.map((l) => l.id));
    const labels = await read("label.list", {});
    openMenu({
      anchor,
      placeholder: tr("添加或移除标签", "Add or remove labels"),
      items: labels
        .filter((label) => !label.disabled || chosen.has(label.id))
        .map((label) => ({
          key: label.id,
          label: label.group ? `${label.group.name} / ${label.name}` : label.name,
          icon: <Dot color={labelColor(label)} />,
          selected: chosen.has(label.id),
          run: () =>
            void save(
              chosen.has(label.id) ? { removeLabels: [label.id] } : { addLabels: [label.id] },
            ),
        })),
    });
  });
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
