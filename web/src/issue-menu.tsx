import {
  Archive,
  ArchiveRestore,
  Ban,
  Calendar,
  CircleX,
  Copy,
  FolderInput,
  GitBranch,
  Hand,
  LayoutTemplate,
  Link2,
  Milestone,
  Octagon,
  Plus,
  RefreshCw,
  RotateCcw,
  Tag,
  Waypoints,
} from "lucide-react";
import { navigate } from "wouter/use-browser-location";
import type { DependencyCondition, Issue } from "../../src/contract/index.ts";
import {
  cancel,
  change,
  common,
  copy,
  createIssue,
  endClaim,
  isEnded,
  isOpen,
  listOf,
  openAssigneeMenu,
  openCycleMenu,
  openIssueLabelMenu,
  openMilestoneMenu,
  openPriorityMenu,
  openStatusMenu,
  pickIssue,
  reopen,
  type Targets,
  updateIssue,
} from "./actions.tsx";
import { read, write } from "./api.ts";
import { Avatar, dateOf, PhaseIcon, PriorityIcon, shortDate } from "./bits.tsx";
import { plural, REGION, tr } from "./i18n.ts";
import { editTemplate } from "./templates.tsx";
import {
  type Anchor,
  attempt,
  Dialog,
  type MenuItem,
  MOD,
  openDialog,
  openMenu,
  textOf,
  toast,
  useKeys,
} from "./ui.tsx";

/** 任务的全部操作：右键菜单、详情页的更多操作、批量操作条和快捷键共用。 */

/* 截止日期 */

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
              <input
                type="date"
                name="date"
                required
                data-focus
                aria-label={tr("截止日期", "Due date")}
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

/* 关系 */

const inputOf = (condition: DependencyCondition) => ({
  upstream: condition.upstream.id,
  ...(condition.field !== null &&
    condition.equals !== null && { field: condition.field, equals: condition.equals }),
});
/** 让 issue 等待 upstream 完成，原有条件不变。 */
const wait = (issue: Issue, upstream: Issue) =>
  attempt(async () => {
    const { dependencies, version } = await read("issue.get", { issue: issue.id });
    const conditions = [...dependencies.conditions.map(inputOf), { upstream: upstream.id }];
    await write("issue.update", {
      issue: issue.id,
      version,
      dependencies: { mode: dependencies.mode, conditions },
    });
  });

const relations = {
  blockedBy: (issue: Issue, anchor?: Anchor) =>
    pickIssue(tr("要等哪条任务", "Which issue must finish first"), anchor, (other) =>
      wait(issue, other),
    ),
  blocks: (issue: Issue, anchor?: Anchor) =>
    pickIssue(tr("哪条任务在等它", "Which issue is waiting for it"), anchor, (other) =>
      wait(other, issue),
    ),
  related: (issue: Issue, anchor?: Anchor) =>
    pickIssue(tr("相关任务", "Related issue"), anchor, async (other) => {
      const { related } = await read("issue.get", { issue: issue.id });
      return updateIssue(issue, { related: [...related.map((r) => r.id), other.id] });
    }),
  duplicate: (issue: Issue, anchor?: Anchor) =>
    pickIssue(
      tr("与哪条重复，保留那条", "Duplicate of, the one to keep"),
      anchor,
      async (other) => {
        await write("issue.mark_duplicate", { issue: issue.id, duplicateOf: other.id });
        toast(
          tr(
            `${issue.identifier} 已标为与 ${other.identifier} 重复`,
            `Marked ${issue.identifier} as a duplicate of ${other.identifier}`,
          ),
        );
      },
    ),
};

/** 编号会变，停在旧地址的页面换到新地址。 */
const openMoveMenu = (issue: Issue, anchor?: Anchor) =>
  attempt(async () => {
    const projects = await read("project.list", {});
    openMenu({
      anchor,
      placeholder: tr("移到项目", "Move to project"),
      items: projects
        .filter((p) => p.id !== issue.projectId)
        .map((p) => ({
          key: p.id,
          label: `${p.key} ${p.name}`,
          run: () =>
            void attempt(async () => {
              const { issue: moved } = await write("issue.move", {
                issue: issue.id,
                project: p.id,
              });
              if (location.pathname === `/issue/${issue.identifier}`)
                navigate(`/issue/${moved.identifier}`, { replace: true });
              toast(
                tr(`已移动，新编号为 ${moved.identifier}`, `Moved. It is now ${moved.identifier}`),
              );
            }),
        })),
    });
  });

/* 复制 */

/** 编号加标题中的英文与数字，如 web-42-search-api。 */
export function branchName({ identifier, title }: Pick<Issue, "identifier" | "title">) {
  const words = title.toLowerCase().match(/[a-z0-9]+/g) ?? [];
  return [identifier.toLowerCase(), ...words].join("-").slice(0, 60).replace(/-+$/, "");
}
const copies = {
  id: (issues: Targets) => copy(joined(issues, (issue) => issue.identifier)),
  link: (issues: Targets) =>
    copy(joined(issues, (issue) => `${location.origin}/issue/${issue.identifier}`)),
  branch: (issue: Issue) => copy(branchName(issue)),
};
const joined = (issues: Targets, text: (issue: Issue) => string) =>
  listOf(issues).map(text).join("\n");

const each = (issues: Issue[], run: (issue: Issue) => Promise<unknown>) =>
  void attempt(async () => {
    for (const issue of issues) await run(issue);
  });

/* 菜单 */

/** 单条时列出全部操作，多条时只列能一起做的。 */
function itemsOf(issues: Issue[], anchor: Anchor): MenuItem[] {
  const [first] = issues;
  if (!first) return [];
  const only = issues.length === 1 ? first : null;
  const oneProject = common(issues, (issue) => issue.projectId) !== undefined;
  const archived = issues.every((issue) => issue.archivedAt);
  const items: (MenuItem | false | null)[] = [
    {
      key: "status",
      label: tr("改变状态", "Change status"),
      icon: <PhaseIcon phase={common(issues, (i) => i.phase) ?? "todo"} />,
      hint: "S",
      run: () => void openStatusMenu(issues, anchor),
    },
    {
      key: "assignee",
      label: tr("指派给", "Assign to"),
      icon: <Avatar member={common(issues, (i) => i.assignee?.id) ? first.assignee : null} />,
      hint: "A",
      run: () => void openAssigneeMenu(issues, anchor),
    },
    {
      key: "me",
      label: tr("指派给我", "Assign to me"),
      icon: <Hand />,
      hint: "I",
      run: () => void change(issues, { assignee: "me" }),
    },
    {
      key: "priority",
      label: tr("设置优先级", "Set priority"),
      icon: <PriorityIcon priority={common(issues, (i) => i.priority) ?? "none"} />,
      hint: "P",
      run: () => openPriorityMenu(issues, anchor),
    },
    {
      key: "labels",
      label: tr("添加或移除标签", "Add or remove labels"),
      icon: <Tag />,
      hint: "L",
      run: () => void openIssueLabelMenu(issues, anchor),
    },
    {
      key: "due",
      label: tr("截止日期", "Due date"),
      icon: <Calendar />,
      hint: "⇧D",
      run: () => openDueMenu(issues, anchor),
    },
    oneProject && {
      key: "cycle",
      label: tr("周期", "Cycle"),
      icon: <RefreshCw />,
      hint: "⇧C",
      run: () => void openCycleMenu(issues, anchor),
    },
    oneProject && {
      key: "milestone",
      label: tr("里程碑", "Milestone"),
      icon: <Milestone />,
      hint: "⇧M",
      run: () => void openMilestoneMenu(issues, anchor),
    },
    only && {
      key: "sub-issue",
      label: tr("新建子任务", "New sub-issue"),
      icon: <Plus />,
      hint: `${MOD}⇧O`,
      run: () => void createIssue({ project: only.projectId, parent: only.id }),
    },
    only && {
      key: "blocked-by",
      label: tr("被某条任务阻塞", "Mark as blocked by"),
      icon: <Ban />,
      hint: "M B",
      run: () => relations.blockedBy(only, anchor),
    },
    only && {
      key: "blocks",
      label: tr("阻塞某条任务", "Mark as blocking"),
      icon: <Octagon />,
      hint: "M X",
      run: () => relations.blocks(only, anchor),
    },
    only && {
      key: "related",
      label: tr("添加相关任务", "Add related issue"),
      icon: <Waypoints />,
      hint: "M R",
      run: () => relations.related(only, anchor),
    },
    only &&
      !isEnded(only.phase) && {
        key: "duplicate",
        label: tr("标为重复", "Mark as duplicate"),
        icon: <Copy />,
        hint: "M M",
        run: () => relations.duplicate(only, anchor),
      },
    only && {
      key: "move",
      label: tr("移到其他项目", "Move to project"),
      icon: <FolderInput />,
      hint: `${MOD}⇧M`,
      run: () => void openMoveMenu(only, anchor),
    },
    {
      key: "copy-id",
      label: tr("复制编号", "Copy ID"),
      icon: <Copy />,
      hint: `${MOD}.`,
      run: () => void copies.id(issues),
    },
    {
      key: "copy-link",
      label: tr("复制链接", "Copy link"),
      icon: <Link2 />,
      hint: `${MOD}⇧,`,
      run: () => void copies.link(issues),
    },
    only && {
      key: "copy-branch",
      label: tr("复制分支名", "Copy branch name"),
      icon: <GitBranch />,
      hint: `${MOD}⇧.`,
      run: () => void copies.branch(only),
    },
    only && {
      key: "template",
      label: tr("存为模板", "Save as template"),
      icon: <LayoutTemplate />,
      run: () =>
        void attempt(async () => {
          const issue = await read("issue.get", { issue: only.id });
          await editTemplate({ ...issue, name: "", project: { id: issue.projectId } });
        }),
    },
    only?.phase === "in_progress" && {
      key: "release",
      label: tr("结束领取", "End claim"),
      icon: <Hand />,
      run: () => void endClaim(only),
    },
    issues.some((issue) => !isEnded(issue.phase)) && {
      key: "cancel",
      label: tr("取消任务", "Cancel issue"),
      icon: <CircleX />,
      run: () => cancel(issues),
    },
    only &&
      isEnded(only.phase) &&
      !only.archivedAt && {
        key: "reopen",
        label: tr("重新打开", "Reopen"),
        icon: <RotateCcw />,
        run: () => reopen(only),
      },
    archived && {
      key: "restore",
      label: tr("恢复", "Restore"),
      icon: <ArchiveRestore />,
      run: () => each(issues, (issue) => write("issue.restore", { issue: issue.id })),
    },
    !archived &&
      issues.every((issue) => isOpen(issue.phase) || isEnded(issue.phase)) && {
        key: "archive",
        label: tr("归档", "Archive"),
        icon: <Archive />,
        run: () => each(issues, (issue) => write("issue.archive", { issue: issue.id })),
      },
  ];
  return items.filter((item) => item !== false && item !== null);
}

export function openIssueMenu(targets: Targets, anchor?: Anchor) {
  const issues = listOf(targets);
  openMenu({
    anchor,
    placeholder:
      issues.length > 1
        ? tr(`对 ${issues.length} 条任务操作`, `Actions for ${plural(issues.length, "issue")}`)
        : tr("更多操作", "More actions"),
    items: itemsOf(issues, anchor),
  });
}

/** 对 issues 生效的快捷键。为空时不占用按键。 */
export function useIssueKeys(issues: Issue[], anchorOf: () => Anchor = () => null) {
  const [first] = issues;
  const many = (run: (issues: Issue[], anchor: Anchor) => unknown) => () =>
    void run(issues, anchorOf());
  const single = (run: (issue: Issue, anchor: Anchor) => unknown) => () => {
    if (first && issues.length === 1) return void run(first, anchorOf());
    toast(tr("一次只能对一条任务这样做", "This works on one issue at a time"));
  };
  useKeys(
    first
      ? {
          s: many(openStatusMenu),
          a: many(openAssigneeMenu),
          i: many((all) => change(all, { assignee: "me" })),
          p: many(openPriorityMenu),
          l: many(openIssueLabelMenu),
          "shift+d": many(openDueMenu),
          "shift+c": many(openCycleMenu),
          "shift+m": many(openMilestoneMenu),
          "m b": single(relations.blockedBy),
          "m x": single(relations.blocks),
          "m r": single(relations.related),
          "m m": single(relations.duplicate),
          "mod+shift+m": single(openMoveMenu),
          "mod+shift+o": single((issue) =>
            createIssue({ project: issue.projectId, parent: issue.id }),
          ),
          "mod+.": many(copies.id),
          "mod+shift+,": many(copies.link),
          "mod+shift+.": single(copies.branch),
        }
      : {},
  );
}
