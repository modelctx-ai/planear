import { relativeDays } from "../../../../src/contract/day.ts";
import { ESTIMATES } from "../../../../src/contract/estimates.ts";
import type { Filter, FilterCondition, Phase, Priority } from "../../../../src/contract/index.ts";
import { read, readCached } from "../../lib/api.ts";
import { tr } from "../../lib/i18n.ts";
import { cycleName, FACTS, PHASES, PRIORITIES } from "../../lib/names.ts";
import { Avatar, Dot, labelColor, sessionName } from "../../ui/bits.tsx";
import { DateInput } from "../../ui/controls.tsx";
import { Dialog, textOf } from "../../ui/dialog.tsx";
import { PhaseIcon, PriorityIcon } from "../../ui/icons.tsx";
import { type Anchor, attempt, type MenuItem, openDialog, openMenu } from "../../ui/overlay.tsx";
import { pointsName } from "../estimate.tsx";
import { searchIssues } from "../pick.tsx";
import {
  ARCHIVED,
  around,
  DATES,
  type DateCondition,
  type DateField,
  daysName,
  filterOf,
  type Group,
  groupOf,
  OTHER,
  operatorsOf,
  PICKS,
  type Pick,
  type Put,
  RANGES,
  type Range,
  rangeOf,
  slot,
  valuesOf,
  WORDS,
} from "./model.ts";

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
      return (await readCached("project.list", {})).flatMap((p) =>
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
    case "estimate":
      return [
        { key: "empty", label: tr("无预估", "No estimate"), condition: { field, op: "empty" } },
        ...ESTIMATES.map((points) => ({ key: String(points), label: pointsName(points) })),
      ];
    case "project":
      return (await readCached("project.list", {})).map((p) => ({
        key: p.id,
        label: `${p.key} ${p.name}`,
      }));
    case "team":
      return (await readCached("team.list", {})).map((t) => ({ key: t.id, label: t.name }));
    case "cycle": {
      const teams = await readCached("team.list", {});
      const cycles = await Promise.all(teams.map((t) => readCached("cycle.list", { team: t.id })));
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
        ...(await readCached("project.list", {})).flatMap((p) =>
          p.milestones.map((m) => ({ key: m.id, label: `${p.key} ${m.name}` })),
        ),
      ];
    case "project_label":
    case "label": {
      const labels = await readCached("label.list", {});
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
    case "issue":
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
      return (["only", "all", "deleted"] as const).map((value) => ({
        key: value,
        label: ARCHIVED[value],
        condition: { field, op: "is", value },
      }));
    default: {
      const members = await readCached("member.list", {});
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
export const KINDS = { human: tr("人", "Human"), agent: "Agent" } as const;

/** 勾选或取消一个值，取消最后一个即移除条件。 */
function toggled(current: Filter | null, field: Pick, value: string): Filter | null {
  const chosen = valuesOf(current);
  const typed = (all: string[]) => (field === "estimate" ? all.map(Number) : all);
  if (!chosen.length) return { field, op: operatorsOf(field)[0], values: typed([value]) } as Filter;
  const values = chosen.includes(value) ? chosen.filter((v) => v !== value) : [...chosen, value];
  return values.length ? ({ ...current, values: typed(values) } as Filter) : null;
}

const COUNTED = [
  "phase",
  "status",
  "priority",
  "assignee",
  "label",
  "project",
  "cycle",
  "milestone",
  "team",
] as const;
/** 各个值在 within 中有多少条。不能按它分组的字段没有数量。 */
async function countsOf(field: Pick, within: Filter) {
  const by = COUNTED.find((name) => name === field);
  if (!by) return () => undefined;
  const [{ groups }, me] = await Promise.all([
    read("issue.groups", { filter: within, groupBy: { field: by } }),
    readCached("member.me", {}),
  ]);
  const counts = new Map(groups.map(({ key, count }) => [key, count]));
  return ({ key, condition }: Option): number | undefined => {
    if (key === "current" || condition?.field === "label_group") return undefined;
    return counts.get(condition ? null : key === "me" ? me.id : key) ?? 0;
  };
}

export const openValues = (
  field: Pick,
  condition: Filter | null,
  put: Put,
  anchor: Anchor,
  within: Filter,
) =>
  attempt(async () => {
    const [found, countOf] = await Promise.all([
      optionsOf(field, valuesOf(condition)),
      countsOf(field, within),
    ]);
    const options = found.map((option): Option => {
      const count = countOf(option);
      if (count === undefined) return option;
      return {
        ...option,
        dim: count === 0,
        end: (
          <span className="count" aria-hidden>
            {count}
          </span>
        ),
      };
    });
    const bySearch = field === "issue" || field === "parent";
    let current = condition;
    const choose = (next: Filter | null) => {
      current = next;
      put(next);
    };
    openMenu({
      anchor,
      placeholder: PICKS[field],
      items: () =>
        options.map(({ condition: whole, ...option }) => {
          const selected = whole
            ? JSON.stringify(whole) === JSON.stringify(current)
            : valuesOf(current).includes(option.key);
          return {
            ...option,
            selected,
            // 可接着勾别的。任务靠搜索查找，选中即关闭。
            stay: !bySearch,
            run: () =>
              choose(whole ? (selected ? null : whole) : toggled(current, field, option.key)),
          };
        }),
      ...(bySearch && {
        search: searchIssues((issue) => choose(toggled(current, field, issue.id))),
      }),
    });
  });

/** 截止日期多为往后看，其余都是过去的事。 */
const OFFSETS = { past: [0, -1, -3, -7, -14, -30, -90], due: [-1, 0, 1, 3, 7, 14, 30] };
const relative = (days: number) => (days ? `today${days > 0 ? "+" : ""}${days}` : "today");

export function openDays(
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
              <DateInput
                name="date"
                required
                data-focus
                label={tr("日期", "Date")}
                empty={tr("日期", "Date")}
                defaultValue={value && relativeDays(value) === null ? value : ""}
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

export const openNewDate = (field: DateField, put: Put, anchor: Anchor) =>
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

export function openRanges(condition: DateCondition, put: Put, anchor: Anchor) {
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

/** 条件的文字，如「待办 · 前端」，用作视图的名称。 */
export async function wordsOf(filter: Filter): Promise<string> {
  const names = await Promise.all(
    groupOf(filter).items.map(async (item) => {
      if (!("field" in item) || !(item.field in PICKS)) return [];
      const field = item.field as Pick;
      const chosen = valuesOf(item);
      if (["not_in", "none"].includes(item.op)) return [];
      return (await optionsOf(field, chosen))
        .filter(({ key, condition: whole }) =>
          whole ? JSON.stringify(whole) === JSON.stringify(item) : chosen.includes(key),
        )
        .map(({ label }) => label);
    }),
  );
  return names.flat().join(" · ");
}

const NAMED = ["phase", "priority", "assignee", "label", "project", "cycle", "milestone"] as const;
/** 直接按名称找值，不必先选字段。 */
async function valuesNamed(text: string) {
  const words = text.trim().toLowerCase();
  const found = await Promise.all(
    NAMED.map(async (field) =>
      (await optionsOf(field, []))
        .filter(({ label }) => label.toLowerCase().includes(words))
        .map((option) => ({ field, option })),
    ),
  );
  return found.flat().slice(0, 8);
}

export const askWords = (field: keyof typeof WORDS, value: string, put: Put) =>
  openDialog(
    <Dialog
      title={WORDS[field]}
      submit={tr("确定", "Apply")}
      onSubmit={async (form) => put({ field, op: "matches", value: textOf(form, "text") })}
    >
      <input name="text" aria-label={tr("文字", "Text")} required data-focus defaultValue={value} />
    </Dialog>,
  );

export function openAddMenu(
  group: Group,
  change: (items: Filter[]) => void,
  anchor: Anchor,
  within: Filter,
  placeholder = tr("筛选", "Filter"),
) {
  const add = slot(group, -1, change);
  /** 单值字段再次选择时接着改已有的条件，标签可以有多条。 */
  const existing = (field: string): [Filter | null, Put, Filter] => {
    const index = field.endsWith("label")
      ? -1
      : group.items.findIndex((item) => "field" in item && item.field === field);
    return [group.items[index] ?? null, slot(group, index, change), around(group, index, within)];
  };
  openMenu({
    anchor,
    placeholder,
    items: [
      ...(Object.keys(PICKS) as Pick[]).map((field) => ({
        key: field,
        label: PICKS[field],
        run: () => {
          const [current, put, rest] = existing(field);
          void openValues(field, current, put, anchor, rest);
        },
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
          openAddMenu(
            { mode, items: [] },
            nested,
            anchor,
            around(group, -1, within),
            tr("条件组", "Condition group"),
          );
        },
      },
    ],
    search: async (value) => [
      ...(await valuesNamed(value)).map(({ field, option: { condition, ...option } }) => ({
        ...option,
        key: `${field} ${option.key}`,
        label: `${PICKS[field]} ${option.label}`,
        run: () => {
          const [current, put] = existing(field);
          if (condition) put(condition);
          else if (!valuesOf(current).includes(option.key))
            put(toggled(current, field, option.key));
        },
      })),
      ...(Object.keys(WORDS) as (keyof typeof WORDS)[]).map((field) => ({
        key: field,
        label: `${WORDS[field]}“${value}”`,
        run: () => add({ field, op: "matches", value }),
      })),
    ],
  });
}
