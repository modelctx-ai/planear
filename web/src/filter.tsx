import { ListFilter, Plus, X } from "lucide-react";
import { Fragment, type ReactNode } from "react";
import { relativeDays } from "../../src/contract/day.ts";
import type { Filter, FilterCondition, Phase, Priority } from "../../src/contract/index.ts";
import { searchIssues } from "./actions.tsx";
import { read, useRead } from "./api.ts";
import { Avatar, Dot, labelColor, PhaseIcon, PriorityIcon, sessionName, Time } from "./bits.tsx";
import { plural, tr } from "./i18n.ts";
import { cycleName, FACTS, PHASES, PRIORITIES } from "./names.ts";
import { attempt, Dialog, IconButton, type MenuItem, openDialog, openMenu, textOf } from "./ui.tsx";

/** 条件组：一组条件和它们之间的「且」「或」。 */
interface Group {
  mode: "all" | "any";
  items: Filter[];
}
const JOINERS = { all: tr("且", "and"), any: tr("或", "or") } as const;
const OTHER = { all: "any", any: "all" } as const;

const isGroup = (filter: Filter): filter is Exclude<Filter, FilterCondition> =>
  "all" in filter || "any" in filter;
const groupOf = (filter: Filter): Group => {
  if ("any" in filter) return { mode: "any", items: filter.any };
  return { mode: "all", items: "all" in filter ? filter.all : [filter] };
};
const filterOf = ({ mode, items }: Group): Filter =>
  mode === "any" ? { any: items } : { all: items };

/** 写入某个条件所在的位置，空值为移除。菜单打开期间反复调用时，以最后一次为准。 */
type Put = (next: Filter | null) => void;
type Anchor = Element | null;

const slot =
  ({ items }: Group, index: number, change: (items: Filter[]) => void): Put =>
  (next) => {
    if (index < 0) change(next ? [...items, next] : items);
    else change(next ? items.with(index, next) : items.filter((_, i) => i !== index));
  };

const PICKS = {
  phase: tr("状态", "Status"),
  status: tr("具体状态", "Exact status"),
  priority: tr("优先级", "Priority"),
  label: tr("标签", "Label"),
  assignee: tr("经办人", "Assignee"),
  creator: tr("创建者", "Creator"),
  claimant: tr("领取者", "Claimant"),
  claimant_session: tr("会话", "Session"),
  follower: tr("关注者", "Subscriber"),
  question_addressee: tr("答复对象", "Question for"),
  project: tr("项目", "Project"),
  team: tr("团队", "Team"),
  cycle: tr("周期", "Cycle"),
  milestone: tr("里程碑", "Milestone"),
  project_label: tr("项目标签", "Project label"),
  parent: tr("父任务", "Parent issue"),
  assignee_kind: tr("经办人类型", "Assignee type"),
  creator_kind: tr("创建者类型", "Creator type"),
  archived: tr("归档", "Archived"),
} as const;
type Pick = keyof typeof PICKS;

const DATES = {
  due: tr("截止日期", "Due date"),
  created: tr("创建日期", "Created date"),
  updated: tr("最近活动", "Updated date"),
  ended: tr("结束日期", "Completed date"),
} as const;
type DateField = keyof typeof DATES;
type DateCondition = Extract<FilterCondition, { op: "between" }>;

const WORDS = {
  text: tr("包含", "Contains"),
  comment: tr("评论包含", "Comments contain"),
} as const;

const OPERATORS = {
  in: tr("是", "is"),
  not_in: tr("不是", "is not"),
  any: tr("含任一", "includes any of"),
  all: tr("全含", "includes all of"),
  none: tr("不含", "includes none of"),
} as const;
type Operator = keyof typeof OPERATORS;
/** 其余字段只能是「属于其中之一」。 */
const operatorsOf = (field: string): Operator[] => {
  if (field === "label") return ["any", "all", "none"];
  if (field === "project_label") return ["any", "none"];
  if (["claimant_session", "parent", "question_addressee"].includes(field)) return ["in"];
  return ["in", "not_in"];
};

/** 带 condition 的选项单独成立，不与其他值并列。 */
type Option = Omit<MenuItem, "run"> & { condition?: FilterCondition };

async function optionsOf(field: Pick, chosen: string[]): Promise<Option[]> {
  switch (field) {
    case "phase":
      return (Object.keys(PHASES) as Phase[]).map((key) => ({
        key,
        label: PHASES[key],
        icon: <PhaseIcon phase={key} />,
      }));
    case "status":
      return (await read("project.list", {})).flatMap((p) =>
        p.statuses.map((s) => ({
          key: s.id,
          label: `${p.key} ${s.name}`,
          icon: <PhaseIcon phase={s.phase} />,
        })),
      );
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
        { key: "current", label: tr("当前周期", "Current cycle") },
        { key: "empty", label: tr("无周期", "No cycle"), condition: { field, op: "empty" } },
        ...cycles
          .flatMap((own) => own.toReversed())
          .map((c) => ({ key: c.id, label: `${c.teamKey} ${cycleName(c)}` })),
      ];
    }
    case "milestone":
      return [
        { key: "empty", label: tr("无里程碑", "No milestone"), condition: { field, op: "empty" } },
        ...(await read("project.list", {})).flatMap((p) =>
          p.milestones.map((m) => ({ key: m.id, label: `${p.key} ${m.name}` })),
        ),
      ];
    case "project_label":
    case "label": {
      const labels = await read("label.list", {});
      const options: Option[] = labels.map((l) => ({
        key: l.id,
        label: l.group ? `${l.group.name} / ${l.name}` : l.name,
        icon: <Dot color={labelColor(l)} />,
      }));
      if (field === "project_label") return options;
      const groups = new Map(labels.flatMap((l) => (l.group ? [[l.group.id, l.group.name]] : [])));
      return [
        { key: "empty", label: tr("无标签", "No labels"), condition: { field, op: "empty" } },
        ...options,
        ...[...groups].map(([value, name]) => ({
          key: `empty ${value}`,
          label: tr(`${name} / 无`, `${name} / None`),
          condition: { field: "label_group", op: "empty", value } as const,
        })),
      ];
    }
    case "claimant_session": {
      const { items } = await read("issue.list", {
        filter: { field: "phase", op: "in", values: ["in_progress"] },
        limit: 200,
      });
      const sessions = new Map(
        items.flatMap(({ claim }) => (claim ? [[claim.session.id, claim.session]] : [])),
      );
      return [...sessions.values()].map((s) => ({
        key: s.id,
        label: sessionName(s),
        icon: <Avatar member={s.member} />,
      }));
    }
    case "parent":
      return (await Promise.all(chosen.map((issue) => read("issue.get", { issue })))).map((i) => ({
        key: i.id,
        label: `${i.identifier} ${i.title}`,
        icon: <PhaseIcon phase={i.phase} />,
      }));
    case "creator_kind":
    case "assignee_kind":
      return (["human", "agent"] as const).map((value) => ({
        key: value,
        label: KINDS[value],
        condition: { field, op: "is", value },
      }));
    case "archived":
      return (["only", "all"] as const).map((value) => ({
        key: value,
        label: ARCHIVED[value],
        condition: { field, op: "is", value },
      }));
    default: {
      const members = await read("member.list", {});
      const nobody: Option[] =
        field === "assignee"
          ? [
              {
                key: "empty",
                label: tr("无经办人", "No assignee"),
                condition: { field, op: "empty" },
              },
            ]
          : field === "question_addressee"
            ? [{ key: "empty", label: tr("未指定", "Anyone"), condition: { field, op: "empty" } }]
            : [];
      return [
        { key: "me", label: tr("我", "Me") },
        ...nobody,
        ...members.map((m) => ({ key: m.id, label: m.name, icon: <Avatar member={m} /> })),
      ];
    }
  }
}
const KINDS = { human: tr("人", "Human"), agent: "Agent" } as const;
const ARCHIVED = {
  only: tr("仅归档", "Archived only"),
  all: tr("含归档", "Including archived"),
} as const;

const valuesOf = (condition: Filter | null): string[] =>
  condition && "values" in condition ? condition.values : [];

/** 勾选或取消一个值，取消最后一个即移除条件。 */
function toggled(current: Filter | null, field: Pick, value: string): Filter | null {
  const chosen = valuesOf(current);
  if (!chosen.length) return { field, op: operatorsOf(field)[0], values: [value] } as Filter;
  const values = chosen.includes(value) ? chosen.filter((v) => v !== value) : [...chosen, value];
  return values.length ? ({ ...current, values } as Filter) : null;
}

const openValues = (field: Pick, condition: Filter | null, put: Put, anchor: Anchor) =>
  attempt(async () => {
    const options = await optionsOf(field, valuesOf(condition));
    const show = (current: Filter | null) => {
      const choose = (value: string) => {
        const next = toggled(current, field, value);
        put(next);
        // 父任务靠搜索查找，选中即关闭。
        if (field !== "parent") show(next);
      };
      openMenu({
        anchor,
        placeholder: PICKS[field],
        items: options.map(({ condition: whole, ...option }) => ({
          ...option,
          selected: whole
            ? JSON.stringify(whole) === JSON.stringify(current)
            : valuesOf(current).includes(option.key),
          run: () => (whole ? put(whole) : choose(option.key)),
        })),
        ...(field === "parent" && { search: searchIssues((issue) => choose(issue.id)) }),
      });
    };
    show(condition);
  });

/** 截止日期多为往后看，其余都是过去的事。 */
const OFFSETS = { past: [0, -1, -3, -7, -14, -30, -90], due: [-1, 0, 1, 3, 7, 14, 30] };
const relative = (days: number) => (days ? `today${days > 0 ? "+" : ""}${days}` : "today");
function daysName(days: number): string {
  const named = {
    "-1": tr("昨天", "yesterday"),
    0: tr("今天", "today"),
    1: tr("明天", "tomorrow"),
  }[days];
  if (named) return named;
  const count = Math.abs(days);
  return `${count % 7 ? tr(`${count} 天`, `${plural(count, "day")}`) : tr(`${count / 7} 周`, `${plural(count / 7, "week")}`)}${days < 0 ? tr("前", " ago") : tr("后", " from now")}`;
}
function Day({ day }: { day: string }) {
  const days = relativeDays(day);
  return days === null ? <Time at={day} date /> : daysName(days);
}

function openDays(
  { placeholder, field, value }: { placeholder: string; field: DateField; value?: string },
  choose: (day: string) => void,
  anchor: Anchor,
  more: MenuItem[] = [],
) {
  const item = (days: number): MenuItem => ({
    key: relative(days),
    label: daysName(days),
    selected: value === relative(days),
    run: () => choose(relative(days)),
  });
  openMenu({
    anchor,
    placeholder,
    items: [
      ...OFFSETS[field === "due" ? "due" : "past"].map(item),
      {
        key: "date",
        label: tr("指定日期…", "Custom date…"),
        selected: value !== undefined && relativeDays(value) === null,
        run: () =>
          openDialog(
            <Dialog
              title={placeholder}
              submit={tr("确定", "Apply")}
              onSubmit={async (form) => choose(textOf(form, "date"))}
            >
              <input
                type="date"
                name="date"
                aria-label={tr("日期", "Date")}
                required
                data-focus
                defaultValue={value && relativeDays(value) === null ? value : undefined}
              />
            </Dialog>,
          ),
      },
      ...more,
    ],
    // 输入天数即可选任意一天。
    search: async (text) => {
      const days = Number(/^\d{1,4}/.exec(text)?.[0] ?? 0);
      const listed = OFFSETS[field === "due" ? "due" : "past"];
      return days ? [-days, days].filter((d) => !listed.includes(d)).map(item) : [];
    },
  });
}

const openNewDate = (field: DateField, put: Put, anchor: Anchor) =>
  openDays(
    { placeholder: DATES[field], field },
    (day) => put({ field, op: "between", ...(field === "due" ? { to: day } : { from: day }) }),
    anchor,
    field === "due"
      ? [
          {
            key: "empty",
            label: tr("无截止日期", "No due date"),
            run: () => put({ field, op: "empty" }),
          },
        ]
      : [],
  );

const RANGES = {
  from: tr("不早于", "on or after"),
  to: tr("不晚于", "on or before"),
  on: tr("是", "is"),
  between: tr("介于", "between"),
} as const;
type Range = keyof typeof RANGES;
const rangeOf = ({ from, to }: DateCondition): Range => {
  if (!to) return "from";
  if (!from) return "to";
  return from === to ? "on" : "between";
};

function openRanges(condition: DateCondition, put: Put, anchor: Anchor) {
  const { field, op, from, to } = condition;
  const known = from ?? to ?? "today";
  const current = rangeOf(condition);
  const run: Record<Range, () => void> = {
    from: () => put({ field, op, from: known }),
    to: () => put({ field, op, to: to ?? known }),
    on: () => put({ field, op, from: known, to: known }),
    // 只有一端时接着选另一端。
    between: () =>
      from
        ? openDays(
            { placeholder: tr("至", "To"), field },
            (day) => put({ field, op, from, to: day }),
            anchor,
          )
        : openDays(
            { placeholder: tr("从", "From"), field },
            (day) => put({ field, op, from: day, to: known }),
            anchor,
          ),
  };
  openMenu({
    anchor,
    placeholder: DATES[field],
    items: (Object.keys(RANGES) as Range[]).map((key) => ({
      key,
      label: RANGES[key],
      selected: key === current,
      run: () => key !== current && run[key](),
    })),
  });
}

const askWords = (field: keyof typeof WORDS, value: string, put: Put) =>
  openDialog(
    <Dialog
      title={WORDS[field]}
      submit={tr("确定", "Apply")}
      onSubmit={async (form) => put({ field, op: "matches", value: textOf(form, "text") })}
    >
      <input name="text" aria-label={tr("文字", "Text")} required data-focus defaultValue={value} />
    </Dialog>,
  );

function openAddMenu(
  group: Group,
  change: (items: Filter[]) => void,
  anchor: Anchor,
  placeholder = tr("筛选", "Filter"),
) {
  const add = slot(group, -1, change);
  /** 单值字段再次选择时接着改已有的条件，标签可以有多条。 */
  const existing = (field: string): [Filter | null, Put] => {
    const index = field.endsWith("label")
      ? -1
      : group.items.findIndex((item) => "field" in item && item.field === field);
    return [group.items[index] ?? null, slot(group, index, change)];
  };
  openMenu({
    anchor,
    placeholder,
    items: [
      ...(Object.keys(PICKS) as Pick[]).map((field) => ({
        key: field,
        label: PICKS[field],
        run: () => void openValues(field, ...existing(field), anchor),
      })),
      ...(Object.keys(DATES) as DateField[]).map((field) => ({
        key: field,
        label: DATES[field],
        run: () => openNewDate(field, add, anchor),
      })),
      ...(Object.keys(FACTS) as (keyof typeof FACTS)[]).map((field) => ({
        key: field,
        label: FACTS[field][0],
        run: () => existing(field)[1]({ field, op: "is", value: true }),
      })),
      {
        key: "group",
        label: tr("条件组", "Condition group"),
        run: () => {
          const mode = OTHER[group.mode];
          const nested = (items: Filter[]) => add(items.length ? filterOf({ mode, items }) : null);
          openAddMenu({ mode, items: [] }, nested, anchor, tr("条件组", "Condition group"));
        },
      },
    ],
    search: async (value) =>
      (Object.keys(WORDS) as (keyof typeof WORDS)[]).map((field) => ({
        key: field,
        label: `${WORDS[field]}“${value}”`,
        run: () => add({ field, op: "matches", value }),
      })),
  });
}

/** 以整个条件为单位读写。清空后回到没有条件。 */
type Edit = (filter: Filter) => void;
const editing = (filter: Filter, edit: Edit) => {
  const group = groupOf(filter);
  const change = ({ mode, items }: Group) =>
    edit(items.length ? filterOf({ mode, items }) : { all: [] });
  return { group, change };
};

export function openFilterMenu(filter: Filter, edit: Edit, anchor: Anchor) {
  const { group, change } = editing(filter, edit);
  openAddMenu(group, (items) => change({ ...group, items }), anchor);
}

export const FilterButton = ({ filter, edit }: { filter: Filter; edit: Edit }) => (
  <IconButton
    label={tr("筛选 F", "Filter F")}
    onClick={(event) => openFilterMenu(filter, edit, event.currentTarget)}
  >
    <ListFilter />
  </IconButton>
);

export function FilterBar({ filter, edit }: { filter: Filter; edit: Edit }) {
  const { group, change } = editing(filter, edit);
  if (!group.items.length) return null;
  return (
    <div className="filters">
      <Conditions label={tr("筛选条件", "Filters")} group={group} change={change} />
    </div>
  );
}

/** 条件之间的「且」「或」点一下整组切换。 */
function Conditions({
  label,
  group,
  change,
}: {
  label: string;
  group: Group;
  change: (group: Group) => void;
}) {
  const { mode, items } = group;
  return (
    <ul aria-label={label}>
      {items.map((item, index) => {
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
              {isGroup(item) ? <Nested filter={item} put={put} /> : <Parts of={item} put={put} />}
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

function Nested({ filter, put }: { filter: Filter; put: Put }) {
  const group = groupOf(filter);
  const change = (next: Group) => put(next.items.length ? filterOf(next) : null);
  return (
    <>
      <Conditions label={tr("条件组", "Condition group")} group={group} change={change} />
      <IconButton
        label={tr("添加条件", "Add condition")}
        onClick={(event) =>
          openAddMenu(group, (items) => change({ ...group, items }), event.currentTarget)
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
function Parts({ of: condition, put }: { of: FilterCondition; put: Put }) {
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
  const openOptions: Open = (anchor) => void openValues(field, condition, put, anchor);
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
      case "cycle":
        return value === "current" ? tr("当前周期", "Current cycle") : <CycleName id={value} />;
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
      {condition.values.map((value, index) => (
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
