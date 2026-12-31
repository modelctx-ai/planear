import {
  AlarmClock,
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
  Repeat,
  RotateCcw,
  Tag,
  Trash2,
  Waypoints,
} from "lucide-react";
import { navigate } from "wouter/use-browser-location";
import type { DependencyCondition, Issue } from "../../../src/contract/index.ts";
import { openLaterMenu, timeText } from "../common/later.tsx";
import { read, write } from "../lib/api.ts";
import { plural, tr } from "../lib/i18n.ts";
import { Avatar } from "../ui/bits.tsx";
import { PhaseIcon, PriorityIcon } from "../ui/icons.tsx";
import { MOD, useKeys } from "../ui/keys.ts";
import { type Anchor, attempt, copy, type MenuItem, openMenu, toast } from "../ui/overlay.tsx";
import { change, common, isEnded, isOpen, listOf, type Targets, updateIssue } from "./change.ts";
import { createIssue } from "./create.tsx";
import { pickIssue } from "./pick.tsx";
import {
  openAssigneeMenu,
  openCycleMenu,
  openDueMenu,
  openIssueLabelMenu,
  openMilestoneMenu,
  openPriorityMenu,
} from "./property-menus.tsx";
import { openRecurMenu } from "./recurrence.tsx";
import { cancel, endClaim, openStatusMenu, reopen } from "./status.tsx";
import { editTemplate } from "./template.tsx";

/** 任务的全部操作：右键菜单、详情页的更多操作、批量操作条和快捷键共用。 */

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
function branchName({ identifier, title }: Pick<Issue, "identifier" | "title">) {
  const words = title.toLowerCase().match(/[a-z0-9]+/g) ?? [];
  return [identifier.toLowerCase(), ...words].join("-").slice(0, 60).replace(/-+$/, "");
}
/** 有一条还没关注时全部关注，否则全部取消。 */
const toggleFollow = (issues: Issue[]) =>
  attempt(async () => {
    const me = await read("member.me", {});
    const details = await Promise.all(issues.map(({ id }) => read("issue.get", { issue: id })));
    const follow = details.some(({ followers }) => !followers.some((m) => m.id === me.id));
    for (const { id } of issues) await write("follow.set", { issue: id, follow });
    toast(follow ? tr("已关注", "Following") : tr("已取消关注", "Unfollowed"));
  });
/** 到时间在自己的收件箱提醒。 */
export const openReminderMenu = (targets: Targets, anchor?: Anchor) =>
  attempt(async () => {
    const issues = listOf(targets).map((issue) => issue.id);
    const reminders = await read("reminder.list", {});
    openLaterMenu(
      tr("提醒我", "Remind me"),
      (at) =>
        attempt(async () => {
          await write("reminder.set", { issues, at: at?.toISOString() ?? null });
          toast(
            at
              ? tr(`${timeText(at)} 提醒`, `Reminder set for ${timeText(at)}`)
              : tr("已取消提醒", "Reminder canceled"),
          );
        }),
      {
        anchor,
        clear:
          reminders.some((r) => issues.includes(r.issue.id)) && tr("取消提醒", "Cancel reminder"),
      },
    );
  });

const restore = (issues: Issue[]) =>
  each(issues, (issue) => write("issue.restore", { issue: issue.id }));
const remove = (issues: Issue[]) =>
  attempt(async () => {
    await write("issue.delete", { issues: issues.map((issue) => issue.id) });
    const [first] = issues;
    toast(
      issues.length === 1
        ? tr(`已删除 ${first?.identifier}`, `Deleted ${first?.identifier}`)
        : tr(`已删除 ${issues.length} 条任务`, `Deleted ${plural(issues.length, "issue")}`),
      false,
      { label: tr("撤销", "Undo"), run: () => restore(issues) },
    );
  });

export const copies = {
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
  const back: MenuItem = {
    key: "restore",
    label: tr("恢复", "Restore"),
    icon: <ArchiveRestore />,
    run: () => restore(issues),
  };
  if (issues.every((issue) => issue.deletedAt)) return [back];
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
    only &&
      !archived && {
        key: "repeat",
        label: tr("定时重复", "Repeat"),
        icon: <Repeat />,
        run: () => void openRecurMenu(only, anchor),
      },
    {
      key: "remind",
      label: tr("提醒我", "Remind me"),
      icon: <AlarmClock />,
      hint: "⇧H",
      run: () => void openReminderMenu(issues, anchor),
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
    archived && back,
    !archived &&
      issues.every((issue) => isOpen(issue.phase) || isEnded(issue.phase)) && {
        key: "archive",
        label: tr("归档", "Archive"),
        icon: <Archive />,
        run: () => each(issues, (issue) => write("issue.archive", { issue: issue.id })),
      },
    issues.every((issue) => !issue.claim) && {
      key: "delete",
      label: tr("删除", "Delete"),
      icon: <Trash2 />,
      hint: `${MOD}⌫`,
      run: () => void remove(issues),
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
          "shift+s": many(toggleFollow),
          "shift+d": many(openDueMenu),
          "shift+h": many(openReminderMenu),
          "mod+Backspace": many(remove),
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
