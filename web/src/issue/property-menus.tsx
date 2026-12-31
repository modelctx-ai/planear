import { Calendar } from "lucide-react";
import type { IssueDetail, ReviewMode } from "../../../src/contract/index.ts";
import { memberItems, openLabelMenu, priorityItems } from "../common/choices.tsx";
import { read } from "../lib/api.ts";
import { dateOf, shortDate } from "../lib/date.ts";
import { REGION, tr } from "../lib/i18n.ts";
import { cycleName, REVIEW_MODES } from "../lib/names.ts";
import { DateInput } from "../ui/controls.tsx";
import { Dialog, textOf } from "../ui/dialog.tsx";
import { CycleIcon } from "../ui/icons.tsx";
import { type Anchor, attempt, openDialog, openMenu } from "../ui/overlay.tsx";
import { change, common, listOf, type Targets, updateIssue } from "./change.ts";

export const openPriorityMenu = (issues: Targets, anchor?: Anchor) =>
  openMenu({
    anchor,
    placeholder: tr("设置优先级", "Set priority"),
    items: priorityItems(
      common(issues, (issue) => issue.priority),
      (priority) => void change(issues, { priority }),
    ),
  });

export async function openAssigneeMenu(issues: Targets, anchor?: Anchor) {
  await attempt(async () => {
    const current = common(issues, (issue) => issue.assignee?.id ?? null);
    const assign = (assignee: string | null) => void change(issues, { assignee });
    openMenu({
      anchor,
      placeholder: tr("指派给", "Assign to"),
      items: await memberItems(current, assign),
    });
  });
}
/** 多条时，全部都有的标签才算已选。 */
export function openIssueLabelMenu(issues: Targets, anchor?: Anchor) {
  const all = listOf(issues);
  const shared = (all[0]?.labels ?? []).filter((label) =>
    all.every((issue) => issue.labels.some((l) => l.id === label.id)),
  );
  return openLabelMenu(shared, (labels) => change(issues, labels), anchor);
}

export async function openMilestoneMenu(issues: Targets, anchor?: Anchor) {
  const [issue] = listOf(issues);
  if (!issue) return;
  const current = common(issues, (i) => i.milestone?.id ?? null);
  await attempt(async () => {
    const { milestones } = await read("project.get", { project: issue.projectId });
    openMenu({
      anchor,
      placeholder: tr("里程碑", "Milestone"),
      items: [{ id: null, name: tr("无里程碑", "No milestone") }, ...milestones].map(
        ({ id, name }) => ({
          key: id ?? "",
          label: name,
          selected: id === current,
          run: () => void change(issues, { milestone: id }),
        }),
      ),
    });
  });
}

/** 只列出未结束的周期，已在其中的除外。 */
export async function openCycleMenu(issues: Targets, anchor?: Anchor) {
  const [issue] = listOf(issues);
  if (!issue) return;
  await attempt(async () => {
    const { team } = await read("project.get", { project: issue.projectId });
    const cycles = team ? await read("cycle.list", { team: team.id }) : [];
    const current = common(issues, (i) => i.cycle?.id ?? null);
    openMenu({
      anchor,
      placeholder: tr("周期", "Cycle"),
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
            run: () => void change(issues, { cycle: c.id }),
          })),
      ],
    });
  });
}

export const openReviewModeMenu = (issue: IssueDetail, anchor?: Anchor) =>
  openMenu({
    anchor,
    placeholder: tr("验收方式", "Review mode"),
    items: [
      {
        key: "default",
        label: tr("沿用项目", "Project default"),
        selected: issue.reviewMode.override === null,
        run: () => void updateIssue(issue, { reviewMode: null }),
      },
      ...(Object.keys(REVIEW_MODES) as ReviewMode[]).map((mode) => ({
        key: mode,
        label: REVIEW_MODES[mode],
        selected: issue.reviewMode.override === mode,
        run: () => void updateIssue(issue, { reviewMode: mode }),
      })),
    ],
  });

const daysLater = (days: number) => {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return date;
};

export function openDueMenu(issues: Targets, anchor?: Anchor) {
  const current = common(issues, (issue) => issue.dueDate);
  const set = (dueDate: string | null) => void change(issues, { dueDate });
  const weekday = new Date().getDay();
  const options: [string, Date][] = [
    [tr("今天", "Today"), daysLater(0)],
    [tr("明天", "Tomorrow"), daysLater(1)],
    [tr("本周五", "End of this week"), daysLater((5 - weekday + 7) % 7)],
    [tr("一周后", "In one week"), daysLater(7)],
  ];
  openMenu({
    anchor,
    placeholder: tr("截止日期", "Due date"),
    items: [
      ...options.map(([label, date]) => ({
        key: label,
        label,
        hint: `${date.toLocaleDateString(REGION, { weekday: "short" })} ${shortDate(date)}`,
        selected: dateOf(date) === current,
        run: () => set(dateOf(date)),
      })),
      {
        key: "custom",
        label: tr("选择日期", "Pick a date"),
        icon: <Calendar />,
        run: () =>
          openDialog(
            <Dialog
              title={tr("截止日期", "Due date")}
              submit={tr("保存", "Save")}
              onSubmit={(form) => change(issues, { dueDate: textOf(form, "date") })}
            >
              <DateInput
                name="date"
                required
                data-focus
                label={tr("截止日期", "Due date")}
                empty={tr("截止日期", "Due date")}
                defaultValue={current ?? dateOf(new Date())}
              />
            </Dialog>,
          ),
      },
      ...(current === null
        ? []
        : [{ key: "none", label: tr("不设截止日期", "No due date"), run: () => set(null) }]),
    ],
  });
}
