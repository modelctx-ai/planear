import { ListFilter, X } from "lucide-react";
import { Fragment, type ReactNode } from "react";
import type { Filter, FilterCondition, Phase, Priority } from "../../src/contract/index.ts";
import { read, useRead } from "./api.ts";
import { Avatar, Dot, labelColor, PhaseIcon, PriorityIcon } from "./bits.tsx";
import { cycleName, FACTS, PHASES, PRIORITIES } from "./names.ts";
import { attempt, IconButton, type MenuItem, openMenu } from "./ui.tsx";

/** 界面按一层「同时满足」编辑条件。嵌套的条件组原样保留，只能整体移除。 */
export const conditionsOf = (filter: Filter): Filter[] => {
  if (!("all" in filter)) return [filter];
  return filter.all;
};
export const filterOf = (conditions: Filter[]): Filter => ({ all: conditions });

const isGroup = (filter: Filter): filter is Exclude<Filter, FilterCondition> =>
  "all" in filter || "any" in filter;

type Edit = (conditions: Filter[]) => void;

type ListCondition = Extract<FilterCondition, { values: string[] }>;
const LISTS = {
  phase: "状态",
  priority: "优先级",
  assignee: "经办人",
  creator: "创建者",
  claimant: "领取者",
  follower: "关注者",
  project: "项目",
  label: "标签",
  team: "团队",
  cycle: "周期",
  milestone: "里程碑",
  project_label: "项目标签",
} as const;
type ListField = keyof typeof LISTS;

/** 某个字段可选的值。 */
async function valuesOf(field: ListField): Promise<Omit<MenuItem, "run">[]> {
  switch (field) {
    case "phase":
      return (Object.keys(PHASES) as Phase[]).map((key) => ({
        key,
        label: PHASES[key],
        icon: <PhaseIcon phase={key} />,
      }));
    case "priority":
      return (Object.keys(PRIORITIES) as Priority[]).map((key) => ({
        key,
        label: PRIORITIES[key],
        icon: <PriorityIcon priority={key} />,
      }));
    case "project":
      return (await read("project.list", {})).map((p) => ({
        key: p.id,
        label: `${p.key} ${p.name}`,
      }));
    case "team":
      return (await read("team.list", {})).map((t) => ({ key: t.id, label: t.name }));
    case "cycle": {
      const teams = await read("team.list", {});
      const cycles = await Promise.all(teams.map((t) => read("cycle.list", { team: t.id })));
      return [
        { key: "current", label: "当前周期" },
        ...cycles
          .flatMap((own) => own.toReversed())
          .map((c) => ({ key: c.id, label: `${c.teamKey} ${cycleName(c)}` })),
      ];
    }
    case "milestone":
      return (await read("project.list", {})).flatMap((p) =>
        p.milestones.map((m) => ({ key: m.id, label: `${p.key} ${m.name}` })),
      );
    case "project_label":
    case "label":
      return (await read("label.list", {})).map((l) => ({
        key: l.id,
        label: l.group ? `${l.group.name} / ${l.name}` : l.name,
        icon: <Dot color={labelColor(l)} />,
      }));
    default: {
      const members = await read("member.list", {});
      return [
        { key: "me", label: "我" },
        ...members.map((m) => ({ key: m.id, label: m.name, icon: <Avatar member={m} /> })),
      ];
    }
  }
}

/** 在已有条件上勾选或取消一个值，取消最后一个即移除条件。 */
function toggle(conditions: Filter[], field: ListField, value: string): Filter[] {
  const op = field === "label" || field === "project_label" ? "any" : "in";
  const index = conditions.findIndex((c) => "field" in c && c.field === field && "values" in c);
  const found = conditions[index] as ListCondition | undefined;
  if (!found) return [...conditions, { field, op, values: [value] } as Filter];
  const current: string[] = found.values;
  const values = current.includes(value) ? current.filter((v) => v !== value) : [...current, value];
  if (!values.length) return conditions.filter((_, i) => i !== index);
  return conditions.with(index, { ...found, values } as Filter);
}

async function openValues(
  field: ListField,
  conditions: Filter[],
  edit: Edit,
  anchor: Element | null,
) {
  await attempt(async () => {
    const values = await valuesOf(field);
    const show = (current: Filter[]) => {
      const found = current.find((c) => "field" in c && c.field === field && "values" in c);
      const chosen: string[] = found ? (found as ListCondition).values : [];
      openMenu({
        anchor,
        placeholder: LISTS[field],
        items: values.map((value) => ({
          ...value,
          selected: chosen.includes(value.key),
          run: () => {
            const next = toggle(current, field, value.key);
            edit(next);
            show(next);
          },
        })),
      });
    };
    show(conditions);
  });
}

export function openFilterMenu(conditions: Filter[], edit: Edit, anchor: Element | null) {
  const facts = Object.keys(FACTS) as (keyof typeof FACTS)[];
  openMenu({
    anchor,
    placeholder: "筛选",
    items: [
      ...(Object.keys(LISTS) as ListField[]).map((field) => ({
        key: field,
        label: LISTS[field],
        run: () => void openValues(field, conditions, edit, anchor),
      })),
      ...facts.map((field) => ({
        key: field,
        label: FACTS[field][0],
        run: () =>
          edit([
            ...conditions.filter((c) => !("field" in c && c.field === field)),
            { field, op: "is", value: true },
          ]),
      })),
    ],
    search: async (value) => [
      {
        key: "text",
        label: `包含“${value}”`,
        run: () => edit([...conditions, { field: "text", op: "matches", value }]),
      },
    ],
  });
}

export function FilterBar({ conditions, edit }: { conditions: Filter[]; edit: Edit }) {
  if (!conditions.length) return null;
  return (
    <ul className="filters" aria-label="筛选条件">
      {conditions.map((condition, index) => (
        <li key={JSON.stringify(condition)}>
          <ConditionChip
            condition={condition}
            replace={(next) => edit(conditions.with(index, next))}
            choose={(field, anchor) => void openValues(field, conditions, edit, anchor)}
          />
          <IconButton
            label="移除条件"
            onClick={() => edit(conditions.filter((_, i) => i !== index))}
          >
            <X />
          </IconButton>
        </li>
      ))}
    </ul>
  );
}

const OPPOSITE = { in: "not_in", not_in: "in", any: "none", none: "any", all: "none" } as const;
const OPERATORS = { in: "是", not_in: "不是", any: "含", none: "不含", all: "全含" } as const;

function ConditionChip({
  condition,
  replace,
  choose,
}: {
  condition: Filter;
  replace: (next: Filter) => void;
  choose: (field: ListField, anchor: Element) => void;
}) {
  const { data: projects = [] } = useRead("project.list", {});
  const { data: labels = [] } = useRead("label.list", {});
  const { data: members = [] } = useRead("member.list", {});
  const { data: teams = [] } = useRead("team.list", {});
  if (isGroup(condition)) return <span className="part">条件组</span>;
  if (condition.op === "is" && typeof condition.value === "boolean") {
    const { field, value } = condition as { field: keyof typeof FACTS; value: boolean };
    return (
      <button
        type="button"
        className="part"
        onClick={() => replace({ field, op: "is", value: !value })}
      >
        {FACTS[field][value ? 0 : 1]}
      </button>
    );
  }
  if ("values" in condition && condition.field in LISTS && condition.op in OPERATORS) {
    const field = condition.field as ListField;
    const op = condition.op as keyof typeof OPERATORS;
    const nameOf = (value: string): ReactNode => {
      if (value === "me") return "我";
      if (field === "cycle") return value === "current" ? "当前周期" : <CycleName id={value} />;
      if (field === "phase") return PHASES[value as Phase];
      if (field === "priority") return PRIORITIES[value as Priority];
      return (
        projects.find((p) => p.id === value || p.key === value)?.name ??
        projects.flatMap((p) => p.milestones).find((m) => m.id === value)?.name ??
        teams.find((t) => t.id === value || t.key === value)?.name ??
        labels.find((l) => l.id === value)?.name ??
        members.find((m) => m.id === value || `@${m.handle}` === value)?.name ??
        value
      );
    };
    return (
      <>
        <span className="part">{LISTS[field]}</span>
        <button
          type="button"
          className="part"
          onClick={() => replace({ ...condition, op: OPPOSITE[op] } as Filter)}
        >
          {OPERATORS[op]}
        </button>
        <button
          type="button"
          className="part"
          onClick={(event) => choose(field, event.currentTarget)}
        >
          {condition.values.map((value, index) => (
            <Fragment key={value}>
              {index > 0 && "、"}
              {nameOf(value)}
            </Fragment>
          ))}
        </button>
      </>
    );
  }
  return <span className="part">{describe(condition)}</span>;
}

function CycleName({ id }: { id: string }) {
  const { data } = useRead("cycle.get", { cycle: id });
  return data ? `${data.teamKey} ${cycleName(data)}` : null;
}

/** 界面不提供编辑、但视图可能带有的条件。 */
function describe(condition: FilterCondition): string {
  if (condition.op === "matches") return `包含“${condition.value}”`;
  if (condition.op === "empty" || condition.op === "not_empty") {
    const name = condition.field in LISTS ? LISTS[condition.field as ListField] : condition.field;
    return `${condition.op === "empty" ? "无" : "有"}${name}`;
  }
  if (condition.op === "between") {
    const name = { created: "创建", updated: "活动", ended: "结束", due: "截止" }[condition.field];
    return `${name} ${condition.from ?? ""} 至 ${condition.to ?? ""}`;
  }
  if (condition.field === "archived") return condition.value === "only" ? "已归档" : "含已归档";
  return "values" in condition ? condition.values.join("、") : condition.field;
}

export const FilterButton = ({ conditions, edit }: { conditions: Filter[]; edit: Edit }) => (
  <IconButton
    label="筛选 F"
    onClick={(event) => openFilterMenu(conditions, edit, event.currentTarget)}
  >
    <ListFilter />
  </IconButton>
);
