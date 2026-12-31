import { ListFilter, Plus, X } from "lucide-react";
import { Fragment, type ReactNode } from "react";
import { relativeDays } from "../../../../src/contract/day.ts";
import type { Filter, FilterCondition, Phase, Priority } from "../../../../src/contract/index.ts";
import { useRead } from "../../lib/api.ts";
import { tr } from "../../lib/i18n.ts";
import { cycleName, FACTS, PHASES, PRIORITIES } from "../../lib/names.ts";
import { sessionName, Time } from "../../ui/bits.tsx";
import { IconButton } from "../../ui/controls.tsx";
import { type Anchor, openMenu } from "../../ui/overlay.tsx";
import { pointsName } from "../estimate.tsx";
import {
  askWords,
  KINDS,
  openAddMenu,
  openDays,
  openNewDate,
  openRanges,
  openValues,
} from "./menus.tsx";
import {
  ARCHIVED,
  around,
  DATES,
  type DateCondition,
  daysName,
  filterOf,
  type Group,
  groupOf,
  isGroup,
  JOINERS,
  OPERATORS,
  type Operator,
  OTHER,
  operatorsOf,
  PICKS,
  type Pick,
  type Put,
  RANGES,
  rangeOf,
  slot,
  valuesOf,
  WORDS,
} from "./model.ts";

function Day({ day }: { day: string }) {
  const days = relativeDays(day);
  return days === null ? <Time at={day} date /> : daysName(days);
}

/** 以整个条件为单位读写。清空后回到没有条件。 */
type Edit = (filter: Filter) => void;
const editing = (filter: Filter, edit: Edit) => {
  const group = groupOf(filter);
  const change = ({ mode, items }: Group) =>
    edit(items.length ? filterOf({ mode, items }) : { all: [] });
  return { group, change };
};

export function openFilterMenu(filter: Filter, edit: Edit, anchor: Anchor, within: Filter) {
  const { group, change } = editing(filter, edit);
  openAddMenu(group, (items) => change({ ...group, items }), anchor, within);
}

interface BarProps {
  filter: Filter;
  edit: Edit;
  /** 条件之外的范围。 */
  within: Filter;
}
export const FilterButton = ({ filter, edit, within }: BarProps) => (
  <IconButton
    label={tr("筛选 F", "Filter F")}
    onClick={(event) => openFilterMenu(filter, edit, event.currentTarget, within)}
  >
    <ListFilter />
  </IconButton>
);

export function FilterBar({ filter, edit, within }: BarProps) {
  const { group, change } = editing(filter, edit);
  if (!group.items.length) return null;
  return (
    <div className="filters">
      <Conditions label={tr("筛选条件", "Filters")} group={group} change={change} within={within} />
    </div>
  );
}

/** 条件之间的「且」「或」点一下整组切换。 */
function Conditions({
  label,
  group,
  change,
  within,
}: {
  label: string;
  group: Group;
  change: (group: Group) => void;
  within: Filter;
}) {
  const { mode, items } = group;
  return (
    <ul aria-label={label}>
      {items.map((item, index) => {
        const rest = around(group, index, within);
        const put = slot(group, index, (next) => change({ mode, items: next }));
        return (
          // 条件没有标识，位置即身份，改值时菜单仍贴着原处。
          <li key={index}>
            {index > 0 && (
              <button
                type="button"
                className="joiner"
                onClick={() => change({ mode: OTHER[mode], items })}
              >
                {JOINERS[mode]}
              </button>
            )}
            <div className={isGroup(item) ? "condition nested" : "condition"}>
              {isGroup(item) ? (
                <Nested filter={item} put={put} within={rest} />
              ) : (
                <Parts of={item} put={put} within={rest} />
              )}
              <IconButton label={tr("移除条件", "Remove condition")} onClick={() => put(null)}>
                <X />
              </IconButton>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function Nested({ filter, put, within }: { filter: Filter; put: Put; within: Filter }) {
  const group = groupOf(filter);
  const change = (next: Group) => put(next.items.length ? filterOf(next) : null);
  return (
    <>
      <Conditions
        label={tr("条件组", "Condition group")}
        group={group}
        change={change}
        within={within}
      />
      <IconButton
        label={tr("添加条件", "Add condition")}
        onClick={(event) =>
          openAddMenu(group, (items) => change({ ...group, items }), event.currentTarget, within)
        }
      >
        <Plus />
      </IconButton>
    </>
  );
}

type Open = (anchor: Element) => void;
const Part = ({ open, children }: { open?: Open | undefined; children: ReactNode }) =>
  open ? (
    <button type="button" className="part" onClick={(event) => open(event.currentTarget)}>
      {children}
    </button>
  ) : (
    <span className="part">{children}</span>
  );

/** 一个条件：字段、运算符、值，后两者点击即改。 */
function Parts({ of: condition, put, within }: { of: FilterCondition; put: Put; within: Filter }) {
  if (condition.op === "between") return <DateParts condition={condition} put={put} />;
  if (condition.op === "matches") {
    const { field, value } = condition;
    return (
      <>
        <Part>{WORDS[field]}</Part>
        <Part open={() => askWords(field, value, put)}>“{value}”</Part>
      </>
    );
  }
  if (condition.op === "is" && typeof condition.value === "boolean") {
    const { field, value } = condition as { field: keyof typeof FACTS; value: boolean };
    return (
      <Part open={() => put({ field, op: "is", value: !value })}>
        {FACTS[field][value ? 0 : 1]}
      </Part>
    );
  }
  if (condition.field === "due") {
    return (
      <>
        <Part>{DATES.due}</Part>
        <Part>{tr("是", "is")}</Part>
        <Part open={(anchor) => openNewDate("due", put, anchor)}>{tr("无", "not set")}</Part>
      </>
    );
  }

  const field = (condition.field === "label_group" ? "label" : condition.field) as Pick;
  const openOptions: Open = (anchor) => void openValues(field, condition, put, anchor, within);
  if (condition.field === "archived") {
    return <Part open={openOptions}>{ARCHIVED[condition.value]}</Part>;
  }
  return (
    <>
      <Part>{PICKS[field]}</Part>
      <OperatorPart condition={condition} put={put} />
      <Part open={openOptions}>
        <Values of={condition} />
      </Part>
    </>
  );
}

function OperatorPart({ condition, put }: { condition: FilterCondition; put: Put }) {
  if (condition.field === "assignee" && !("values" in condition)) {
    const { field, op } = condition;
    const empty = op === "empty";
    return (
      <Part open={() => put({ field, op: empty ? "not_empty" : "empty" })}>
        {empty ? tr("是", "is") : tr("不是", "is not")}
      </Part>
    );
  }
  if (!("values" in condition)) return <Part>{tr("是", "is")}</Part>;
  const operators = operatorsOf(condition.field);
  const open: Open = (anchor) =>
    openMenu({
      anchor,
      placeholder: PICKS[condition.field],
      items: operators.map((op) => ({
        key: op,
        label: OPERATORS[op],
        selected: op === condition.op,
        run: () => put({ ...condition, op } as Filter),
      })),
    });
  return (
    <Part open={operators.length > 1 ? open : undefined}>
      {OPERATORS[condition.op as Operator]}
    </Part>
  );
}

function DateParts({ condition, put }: { condition: DateCondition; put: Put }) {
  const { field, op, from, to } = condition;
  const range = rangeOf(condition);
  const day = (value: string, choose: (day: string) => void) => (
    <Part open={(anchor) => openDays({ placeholder: DATES[field], field, value }, choose, anchor)}>
      <Day day={value} />
    </Part>
  );
  return (
    <>
      <Part>{DATES[field]}</Part>
      <Part open={(anchor) => openRanges(condition, put, anchor)}>{RANGES[range]}</Part>
      {range === "on" && from && day(from, (next) => put({ field, op, from: next, to: next }))}
      {range !== "on" && from && day(from, (next) => put({ ...condition, from: next }))}
      {range !== "on" && to && day(to, (next) => put({ ...condition, to: next }))}
    </>
  );
}

function Values({ of: condition }: { of: FilterCondition }): ReactNode {
  const { data: projects = [] } = useRead("project.list", {});
  const { data: labels = [] } = useRead("label.list", {});
  const { data: members = [] } = useRead("member.list", {});
  const { data: teams = [] } = useRead("team.list", {});
  if (condition.field === "label_group") {
    const { value } = condition;
    const group = labels.find((l) => l.group && [l.group.id, l.group.name].includes(value))?.group;
    return tr(`${group?.name ?? value} / 无`, `${group?.name ?? value} / none`);
  }
  if (condition.op === "empty" || condition.op === "not_empty") {
    return condition.field === "question_addressee" ? tr("未指定", "Anyone") : tr("无", "none");
  }
  if (condition.field === "creator_kind" || condition.field === "assignee_kind") {
    return KINDS[condition.value];
  }
  if (!("values" in condition)) return null;

  const nameOf = (value: string): ReactNode => {
    if (value === "me") return tr("我", "Me");
    switch (condition.field) {
      case "phase":
        return PHASES[value as Phase];
      case "priority":
        return PRIORITIES[value as Priority];
      case "estimate":
        return pointsName(Number(value));
      case "cycle":
        return value === "current" ? tr("当前周期", "Current cycle") : <CycleName id={value} />;
      case "issue":
      case "parent":
        return <IssueName id={value} />;
      case "claimant_session":
        return <SessionName id={value} />;
      case "project":
        return projects.find((p) => p.id === value || p.key === value)?.name ?? value;
      case "status":
        for (const { key, statuses } of projects) {
          const status = statuses.find((s) => s.id === value || `${key}/${s.name}` === value);
          if (status) return `${key} ${status.name}`;
        }
        return value;
      case "milestone":
        return projects.flatMap((p) => p.milestones).find((m) => m.id === value)?.name ?? value;
      case "team":
        return teams.find((t) => t.id === value || t.key === value)?.name ?? value;
      case "label":
      case "project_label":
        return labels.find((l) => l.id === value)?.name ?? value;
      default:
        return members.find((m) => m.id === value || `@${m.handle}` === value)?.name ?? value;
    }
  };
  return (
    <span>
      {valuesOf(condition).map((value, index) => (
        <Fragment key={value}>
          {index > 0 && tr("、", ", ")}
          {nameOf(value)}
        </Fragment>
      ))}
    </span>
  );
}

function CycleName({ id }: { id: string }) {
  const { data } = useRead("cycle.get", { cycle: id });
  return data ? `${data.teamKey} ${cycleName(data)}` : null;
}
function IssueName({ id }: { id: string }) {
  const { data } = useRead("issue.get", { issue: id });
  return data ? data.identifier : id;
}
/** 会话没有单独的查询，名称取自它正领取的任务。 */
function SessionName({ id }: { id: string }) {
  const { data } = useRead("issue.list", {
    filter: { field: "claimant_session", op: "in", values: [id] },
    limit: 1,
  });
  const session = data?.items[0]?.claim?.session;
  return session ? sessionName(session) : id.slice(0, 8);
}
