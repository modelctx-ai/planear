import type { Issue, IssueDetail, ReviewMode } from "../../../src/contract/index.ts";
import { labelMenu, memberItems, priorityItems } from "../common/choices.tsx";
import { dateMenu } from "../common/dates.tsx";
import { read, readCached } from "../lib/api.ts";
import { shortDate } from "../lib/date.ts";
import { tr } from "../lib/i18n.ts";
import { cycleName, REVIEW_MODES } from "../lib/names.ts";
import { CycleIcon } from "../ui/icons.tsx";
import type { Menu } from "../ui/overlay.tsx";
import { change, commit, common, latest, listOf, type Targets, updateIssue } from "./change.ts";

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
  return labelMenu(
    shared,
    async (labels) => {
      // 菜单不关，可连着选，前一次选择已使版本变化。
      const now = await latest(all.map(({ id }) => id));
      await commit(now, labels);
    },
    "L",
  );
}

const first = (issues: Targets) => listOf(issues)[0] as Issue;

export const milestoneMenu = (issues: Targets) =>
  chooseMilestone(
    first(issues).projectId,
    common(issues, (i) => i.milestone?.id ?? null),
    (milestone) => void change(issues, { milestone }),
  );
export async function chooseMilestone(
  project: string,
  current: string | null | undefined,
  run: (id: string | null) => void,
): Promise<Menu> {
  const { milestones } = await readCached("project.get", { project });
  return {
    placeholder: tr("里程碑", "Milestone"),
    hint: "⇧M",
    items: [{ id: null, name: tr("无里程碑", "No milestone") }, ...milestones].map(
      ({ id, name }) => ({
        key: id ?? "",
        label: name,
        selected: id === current,
        run: () => run(id),
      }),
    ),
  };
}

export const cycleMenu = (issues: Targets) =>
  chooseCycle(
    first(issues).projectId,
    common(issues, (i) => i.cycle?.id ?? null),
    (cycle) => void change(issues, { cycle }),
  );
/** 只列出未结束的周期，已在其中的除外。 */
export async function chooseCycle(
  project: string,
  current: string | null | undefined,
  run: (id: string | null) => void,
): Promise<Menu> {
  const { team } = await readCached("project.get", { project });
  const cycles = team ? await readCached("cycle.list", { team: team.id }) : [];
  const day = (date: string) => shortDate(new Date(`${date}T00:00:00`));
  return {
    placeholder: tr("周期", "Cycle"),
    hint: "⇧C",
    items: [
      {
        key: "",
        label: tr("无周期", "No cycle"),
        selected: current === null,
        run: () => run(null),
      },
      ...cycles
        .filter((c) => !c.closedAt || c.id === current)
        .map((c) => ({
          key: c.id,
          label: cycleName(c),
          icon: <CycleIcon cycle={c} />,
          selected: c.id === current,
          hint: `${day(c.startsOn)} – ${day(c.endsOn)}`,
          run: () => run(c.id),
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

export const dueMenu = (issues: Targets) =>
  dateMenu(
    tr("截止日期", "Due date"),
    common(issues, (issue) => issue.dueDate),
    (dueDate) => void change(issues, { dueDate }),
    "⇧D",
  );
