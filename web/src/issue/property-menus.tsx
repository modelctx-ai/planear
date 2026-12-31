import { X } from "lucide-react";
import type { Issue, IssueDetail, ReviewMode } from "../../../src/contract/index.ts";
import { labelMenu, memberItems, priorityItems } from "../common/choices.tsx";
import { read, write } from "../lib/api.ts";
import { dateOf, shortDate } from "../lib/date.ts";
import { REGION, tr } from "../lib/i18n.ts";
import { cycleName, REVIEW_MODES } from "../lib/names.ts";
import { parseDay } from "../lib/parse-date.ts";
import { Calendar } from "../ui/calendar.tsx";
import { CycleIcon } from "../ui/icons.tsx";
import type { Menu, MenuItem } from "../ui/overlay.tsx";
import { change, common, listOf, type Targets, updateIssue } from "./change.ts";

/** 各属性的选择菜单，右键菜单、属性栏、命令菜单和快捷键共用。 */

export const priorityMenu = (issues: Targets): Menu => ({
  placeholder: tr("优先级", "Priority"),
  hint: "P",
  items: priorityItems(
    common(issues, (issue) => issue.priority),
    (priority) => void change(issues, { priority }),
  ),
});

export const assigneeMenu = async (issues: Targets): Promise<Menu> => ({
  placeholder: tr("指派给", "Assign to"),
  hint: "A",
  items: await memberItems(
    common(issues, (issue) => issue.assignee?.id ?? null),
    (assignee) => void change(issues, { assignee }),
  ),
});

/** 多条时，全部都有的标签才算已选。 */
export function labelsMenu(issues: Targets) {
  const all = listOf(issues);
  const shared = (all[0]?.labels ?? []).filter((label) =>
    all.every((issue) => issue.labels.some((l) => l.id === label.id)),
  );
  const ids = all.map((issue) => issue.id);
  return labelMenu(shared, (labels) => write("issue.update_many", { issues: ids, ...labels }), "L");
}

const first = (issues: Targets) => listOf(issues)[0] as Issue;

export async function milestoneMenu(issues: Targets): Promise<Menu> {
  const current = common(issues, (i) => i.milestone?.id ?? null);
  const { milestones } = await read("project.get", { project: first(issues).projectId });
  return {
    placeholder: tr("里程碑", "Milestone"),
    hint: "⇧M",
    items: [{ id: null, name: tr("无里程碑", "No milestone") }, ...milestones].map(
      ({ id, name }) => ({
        key: id ?? "",
        label: name,
        selected: id === current,
        run: () => void change(issues, { milestone: id }),
      }),
    ),
  };
}

/** 只列出未结束的周期，已在其中的除外。 */
export async function cycleMenu(issues: Targets): Promise<Menu> {
  const { team } = await read("project.get", { project: first(issues).projectId });
  const cycles = team ? await read("cycle.list", { team: team.id }) : [];
  const current = common(issues, (i) => i.cycle?.id ?? null);
  const day = (date: string) => shortDate(new Date(`${date}T00:00:00`));
  return {
    placeholder: tr("周期", "Cycle"),
    hint: "⇧C",
    items: [
      {
        key: "",
        label: tr("无周期", "No cycle"),
        selected: current === null,
        run: () => void change(issues, { cycle: null }),
      },
      ...cycles
        .filter((c) => !c.closedAt || c.id === current)
        .map((c) => ({
          key: c.id,
          label: cycleName(c),
          icon: <CycleIcon cycle={c} />,
          selected: c.id === current,
          hint: `${day(c.startsOn)} – ${day(c.endsOn)}`,
          run: () => void change(issues, { cycle: c.id }),
        })),
    ],
  };
}

export async function reviewModeMenu(issue: Issue): Promise<Menu> {
  const { reviewMode }: Pick<IssueDetail, "reviewMode"> = await read("issue.get", {
    issue: issue.id,
  });
  return {
    placeholder: tr("验收方式", "Review mode"),
    items: [
      {
        key: "default",
        label: tr("沿用项目", "Project default"),
        digit: 0,
        selected: reviewMode.override === null,
        run: () => void updateIssue(issue, { reviewMode: null }),
      },
      ...(Object.keys(REVIEW_MODES) as ReviewMode[]).map((mode, index) => ({
        key: mode,
        label: REVIEW_MODES[mode],
        digit: index + 1,
        selected: reviewMode.override === mode,
        run: () => void updateIssue(issue, { reviewMode: mode }),
      })),
    ],
  };
}

const daysLater = (days: number) => {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return dateOf(date);
};

export function dueMenu(issues: Targets): Menu {
  const current = common(issues, (issue) => issue.dueDate);
  const weekday = new Date().getDay();
  const item = (label: string, day: string): MenuItem => {
    const date = new Date(`${day}T00:00:00`);
    return {
      key: label,
      label,
      hint: `${shortDate(date)} ${date.toLocaleDateString(REGION, { weekday: "short" })}`,
      selected: day === current,
      run: () => void change(issues, { dueDate: day }),
    };
  };
  return {
    placeholder: tr("截止日期：明天、周五、1/20、3天后", "Due date: tomorrow, fri, 1/20, 3 days"),
    hint: "⇧D",
    items: [
      item(tr("今天", "Today"), daysLater(0)),
      item(tr("明天", "Tomorrow"), daysLater(1)),
      item(tr("本周五", "This Friday"), daysLater((5 - weekday + 7) % 7)),
      item(tr("一周后", "In one week"), daysLater(7)),
      ...(current === null
        ? []
        : [
            {
              key: "none",
              label: tr("清除", "Clear"),
              icon: <X />,
              run: () => void change(issues, { dueDate: null }),
            },
          ]),
    ],
    typed: (text) => {
      const day = parseDay(text);
      return day ? [{ ...item(text, day), key: "typed" }] : [];
    },
    footer: (close) => (
      <Calendar
        value={current}
        onPick={(dueDate) => {
          close();
          void change(issues, { dueDate });
        }}
      />
    ),
  };
}
