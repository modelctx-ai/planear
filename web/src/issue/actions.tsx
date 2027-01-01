import {
  AlarmClock,
  Archive,
  ArchiveRestore,
  ArrowDown,
  ArrowDownToLine,
  ArrowRight,
  ArrowUp,
  ArrowUpToLine,
  BadgeCheck,
  Ban,
  Calendar,
  Check,
  CircleX,
  Clipboard,
  Copy,
  CopyPlus,
  CornerUpLeft,
  Eye,
  FileText,
  FolderInput,
  GitBranch,
  Hand,
  Hash,
  History,
  LayoutTemplate,
  Link2,
  ListTree,
  Milestone,
  Octagon,
  PencilLine,
  Plus,
  RefreshCw,
  Repeat,
  RotateCcw,
  SendHorizontal,
  Star,
  Tag,
  Trash2,
  Triangle,
  Undo2,
  Waypoints,
} from "lucide-react";
import type { ReactNode } from "react";
import { navigate } from "wouter/use-browser-location";
import type { Issue, IssueDetail, Me, Project } from "../../../src/contract/index.ts";
import { setFavorite } from "../common/favorites.tsx";
import { laterMenu, timeText } from "../common/later.tsx";
import { openVersions } from "../common/versions.tsx";
import { read, write } from "../lib/api.ts";
import { plural, tr } from "../lib/i18n.ts";
import { issuePath } from "../lib/paths.ts";
import { isEnded, isOpen } from "../lib/phase.ts";
import { Avatar } from "../ui/bits.tsx";
import { Dialog, textOf } from "../ui/dialog.tsx";
import { PhaseIcon, PriorityIcon } from "../ui/icons.tsx";
import { ObjectIcon } from "../ui/object-icon.tsx";
import { attempt, type Menu, openDialog, toast } from "../ui/overlay.tsx";
import { remember, together } from "../ui/undo.ts";
import { change, commit, common, latest, listOf, type Targets } from "./change.ts";
import { copies } from "./copies.ts";
import { createIssue } from "./create.tsx";
import { acceptDelivery, deliver, rejectDelivery, withdrawDelivery } from "./delivery.tsx";
import { estimateMenu } from "./estimate.tsx";
import { canMove, moveBy, type Step } from "./manual.ts";
import {
  assigneeMenu,
  cycleMenu,
  dueMenu,
  labelsMenu,
  milestoneMenu,
  priorityMenu,
  reviewModeMenu,
} from "./property-menus.tsx";
import { recurMenu } from "./recurrence.tsx";
import { blockedByMenu, blocksMenu, duplicateMenu, parentMenu, relatedMenu } from "./relations.tsx";
import { startMenu } from "./start.tsx";
import { cancel, claim, endClaim, reopen, statusMenu } from "./status.tsx";
import { editTemplate } from "./template.tsx";

/**
 * 任务的全部操作，每个只在这里定义一次。
 * 右键菜单、更多操作、操作条、命令菜单、快捷键和快捷键面板都从这里取。
 */
export interface Action {
  name: string;
  icon: ReactNode | ((issues: Issue[]) => ReactNode);
  /** 第一个显示在菜单中，其余也有效。 */
  keys?: string[];
  /** 能否对多条一起做，project 为须在同一项目。 */
  many?: true | "project";
  /** 只在可用时出现。 */
  when?: (issues: Issue[]) => boolean;
  /** 可用与否还要看任务之外的事实。 */
  given?: (issues: Issue[], context: Context) => boolean;
  /** 展开的选择菜单，与 run 二选一。 */
  menu?: (issues: Issue[]) => Menu | Promise<Menu>;
  /** 返回 false 时按键照常起作用。 */
  run?: (issues: Issue[]) => unknown;
  danger?: true;
}
export interface Context {
  me: Me;
  /** 都在同一项目时才有。 */
  project?: Project | undefined;
  /** 所属团队都使用预估。 */
  estimated: boolean;
  /** 只在一条且待审核时读取，判断能否验收。 */
  detail?: IssueDetail | undefined;
}

const each = (issues: Issue[], run: (issue: Issue) => Promise<unknown>) =>
  attempt(async () => {
    for (const issue of issues) await run(issue);
  });
const one = (run: (issue: Issue) => unknown) => (issues: Issue[]) => issues[0] && run(issues[0]);
const oneMenu = (menu: (issue: Issue) => Menu | Promise<Menu>) => (issues: Issue[]) =>
  menu(issues[0] as Issue);
const all = (test: (issue: Issue) => boolean) => (issues: Issue[]) => issues.every(test);
/** 归档或删除后只能查看、复制和恢复。 */
export const isGone = (issue: Issue) => Boolean(issue.archivedAt || issue.deletedAt);
const live = all((issue) => !isGone(issue));
const inPhase = (phase: Issue["phase"]) => all((issue) => !isGone(issue) && issue.phase === phase);
const holds = ({ claim: held }: Issue, { me }: Context) => held?.session.member.id === me.id;
const pendingBy = ({ detail }: Context) =>
  detail?.deliveries.find((delivery) => delivery.state === "pending")?.by.member.id;

/** 编号会变，停在旧地址的页面换到新地址。 */
async function moveMenu(issue: Issue): Promise<Menu> {
  const projects = await read("project.list", {});
  const move = (project: string) =>
    attempt(async () => {
      const { issue: moved } = await write("issue.move", { issue: issue.id, project });
      if (location.pathname === issuePath(issue)) navigate(issuePath(moved), { replace: true });
      toast(tr(`新编号为 ${moved.identifier}`, `It is now ${moved.identifier}`));
    });
  return {
    placeholder: tr("移到项目", "Move to project"),
    hint: "⇧P",
    items: projects.map((project) => ({
      key: project.id,
      label: project.name,
      words: project.key,
      icon: <ObjectIcon kind="project" of={project} />,
      hint: project.key,
      selected: project.id === issue.projectId,
      run: () => project.id !== issue.projectId && void move(project.id),
    })),
  };
}

const rename = (issue: Issue) =>
  openDialog(
    <Dialog
      title={issue.identifier}
      submit={tr("保存", "Save")}
      onSubmit={(form) => commit(issue, { title: textOf(form, "title") })}
    >
      <input
        name="title"
        className="title"
        required
        data-focus
        aria-label={tr("标题", "Title")}
        defaultValue={issue.title}
      />
    </Dialog>,
  );

/** 有一条还没关注时全部关注，否则全部取消。 */
const toggleFollow = (issues: Issue[]) =>
  attempt(async () => {
    const me = await read("member.me", {});
    const details = await Promise.all(issues.map(({ id }) => read("issue.get", { issue: id })));
    const follow = details.some(({ followers }) => !followers.some((m) => m.id === me.id));
    for (const { id } of issues) await write("follow.set", { issue: id, follow });
    toast(follow ? tr("已关注", "Following") : tr("已取消关注", "Unfollowed"));
  });

/** 选择关注者，可连着选。 */
export async function followersMenu(issue: IssueDetail): Promise<Menu> {
  const members = await read("member.list", {});
  const following = new Set(issue.followers.map(({ id }) => id));
  const order = new Set(following);
  const toggle = (member: string) => {
    const follow = !following.delete(member);
    if (follow) following.add(member);
    void attempt(() => write("follow.set", { issue: issue.id, member, follow }));
  };
  return {
    placeholder: tr("关注者", "Followers"),
    items: () =>
      members
        .filter((member) => !member.disabled || order.has(member.id))
        .toSorted(
          (a, b) =>
            Number(order.has(b.id)) - Number(order.has(a.id)) || a.name.localeCompare(b.name),
        )
        .map((member) => ({
          key: member.id,
          words: member.handle,
          label: member.name,
          icon: <Avatar member={member} />,
          selected: following.has(member.id),
          stay: true,
          run: () => toggle(member.id),
        })),
  };
}

/** 到时间在自己的收件箱提醒。 */
export async function reminderMenu(targets: Targets): Promise<Menu> {
  const issues = listOf(targets).map((issue) => issue.id);
  const reminders = await read("reminder.list", {});
  return laterMenu(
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
      hint: "⇧H",
      clear:
        reminders.some((r) => issues.includes(r.issue.id)) && tr("取消提醒", "Cancel reminder"),
    },
  );
}

const countOf = (issues: Issue[]) =>
  issues.length === 1
    ? (issues[0]?.identifier ?? "")
    : tr(`${issues.length} 条任务`, plural(issues.length, "issue"));
const restore = (issues: Issue[]) =>
  each(issues, (issue) => write("issue.restore", { issue: issue.id }));
/** 归档或删除后提示，可在提示里或用 ⌘Z 撤销。gone 为改动后的全部任务，含下级。 */
function undoTo(issues: Issue[], gone: Issue[], done: string) {
  const versions = new Map(
    gone.map(({ id, version }) => [id, { before: version - 1, after: version }]),
  );
  const run = remember({
    versions,
    revert: async () => {
      for (const { id } of issues) await write("issue.restore", { issue: id });
      return latest([...versions.keys()]);
    },
  });
  toast(done, false, { label: tr("撤销", "Undo"), run });
}

/** 手动排序的列表里才有。 */
const move = <S extends Step>(step: S, name: string, icon: ReactNode, key: string) =>
  ({
    [`move-${step}`]: {
      name,
      icon,
      keys: [key],
      many: true,
      when: canMove,
      run: (issues: Issue[]) => attempt(async () => moveBy(issues, step)),
    },
  }) as Record<`move-${S}`, Action>;

export const ACTIONS = {
  prompt: {
    name: tr("复制开工指令", "Copy prompt"),
    icon: <Clipboard />,
    keys: ["mod+alt+p"],
    many: true,
    when: inPhase("todo"),
    menu: startMenu,
  },
  claim: {
    name: tr("领取", "Claim"),
    icon: <Hand />,
    when: inPhase("todo"),
    run: one(claim),
  },
  "to-todo": {
    name: tr("移到待办", "Move to Todo"),
    icon: <ArrowRight />,
    many: true,
    when: inPhase("backlog"),
    run: (issues) =>
      together(() =>
        each(issues, async (issue) => {
          const { statuses } = await read("project.get", { project: issue.projectId });
          const status = statuses.find(({ phase }) => phase === "todo")?.id;
          if (status) await commit(issue, { status });
        }),
      ),
  },
  deliver: {
    name: tr("交付…", "Deliver…"),
    icon: <SendHorizontal />,
    given: ([issue], context) => issue?.phase === "in_progress" && holds(issue, context),
    run: one(deliver),
  },
  release: {
    name: tr("释放…", "Release…"),
    icon: <Undo2 />,
    given: ([issue], context) => Boolean(issue?.claim && holds(issue, context)),
    run: one(endClaim),
  },
  revoke: {
    name: tr("收回…", "Revoke…"),
    icon: <Undo2 />,
    given: ([issue], context) => Boolean(issue?.claim && !holds(issue, context)),
    run: one(endClaim),
  },
  accept: {
    name: tr("通过…", "Accept…"),
    icon: <Check />,
    given: (_, context) => ![undefined, context.me.id].includes(pendingBy(context)),
    run: one(acceptDelivery),
  },
  reject: {
    name: tr("退回…", "Reject…"),
    icon: <CornerUpLeft />,
    given: (_, context) => ![undefined, context.me.id].includes(pendingBy(context)),
    run: one(rejectDelivery),
  },
  withdraw: {
    name: tr("撤回交付", "Withdraw delivery"),
    icon: <Undo2 />,
    given: (_, context) => pendingBy(context) === context.me.id,
    run: one(withdrawDelivery),
  },

  status: {
    name: tr("状态", "Status"),
    icon: (issues) => <PhaseIcon phase={common(issues, (i) => i.phase) ?? "todo"} />,
    keys: ["s"],
    many: true,
    when: live,
    menu: statusMenu,
  },
  priority: {
    name: tr("优先级", "Priority"),
    icon: (issues) => <PriorityIcon priority={common(issues, (i) => i.priority) ?? "none"} />,
    keys: ["p"],
    many: true,
    when: live,
    menu: priorityMenu,
  },
  assignee: {
    name: tr("经办人", "Assignee"),
    icon: (issues) => (
      <Avatar
        member={common(issues, (i) => i.assignee?.id) ? (issues[0]?.assignee ?? null) : null}
      />
    ),
    keys: ["a"],
    many: true,
    when: all((issue) => !isGone(issue) && !isEnded(issue.phase)),
    menu: assigneeMenu,
  },
  me: {
    name: tr("指派给我", "Assign to me"),
    icon: <Hand />,
    keys: ["i"],
    many: true,
    when: all((issue) => !isGone(issue) && !isEnded(issue.phase)),
    run: (issues) => change(issues, { assignee: "me" }),
  },
  estimate: {
    name: tr("预估", "Estimate"),
    icon: <Triangle />,
    keys: ["shift+e"],
    many: true,
    given: (issues, { estimated }) => live(issues) && estimated,
    menu: estimateMenu,
  },
  labels: {
    name: tr("标签", "Labels"),
    icon: <Tag />,
    keys: ["l"],
    many: true,
    when: live,
    menu: labelsMenu,
  },
  due: {
    name: tr("截止日期", "Due date"),
    icon: <Calendar />,
    keys: ["shift+d"],
    many: true,
    when: live,
    menu: dueMenu,
  },
  cycle: {
    name: tr("周期", "Cycle"),
    icon: <RefreshCw />,
    keys: ["shift+c"],
    many: "project",
    given: (issues, { project }) =>
      live(issues) && Boolean(project?.team || issues.some((issue) => issue.cycle)),
    menu: cycleMenu,
  },
  milestone: {
    name: tr("里程碑", "Milestone"),
    icon: <Milestone />,
    keys: ["shift+m"],
    many: "project",
    given: (issues, { project }) => live(issues) && Boolean(project?.milestones.length),
    menu: milestoneMenu,
  },
  project: {
    name: tr("项目", "Project"),
    icon: <FolderInput />,
    keys: ["shift+p", "mod+shift+m"],
    when: live,
    menu: oneMenu(moveMenu),
  },
  review: {
    name: tr("验收方式", "Review mode"),
    icon: <BadgeCheck />,
    when: live,
    menu: oneMenu(reviewModeMenu),
  },
  rename: {
    name: tr("重命名…", "Rename…"),
    icon: <PencilLine />,
    keys: ["shift+r"],
    when: live,
    run: one(rename),
  },

  "sub-issue": {
    name: tr("新建子任务", "New sub-issue"),
    icon: <Plus />,
    keys: ["mod+shift+o"],
    when: live,
    run: one((issue) => createIssue({ project: issue.projectId, parent: issue.id })),
  },
  parent: {
    name: tr("父任务", "Parent issue"),
    icon: <ListTree />,
    keys: ["mod+shift+p"],
    many: "project",
    when: live,
    menu: parentMenu,
  },
  "blocked-by": {
    name: tr("被阻塞", "Blocked by"),
    icon: <Ban />,
    keys: ["m b"],
    when: live,
    menu: oneMenu(blockedByMenu),
  },
  blocks: {
    name: tr("阻塞", "Blocking"),
    icon: <Octagon />,
    keys: ["m x"],
    when: live,
    menu: oneMenu(blocksMenu),
  },
  related: {
    name: tr("相关", "Related to"),
    icon: <Waypoints />,
    keys: ["m r"],
    when: live,
    menu: oneMenu(relatedMenu),
  },
  duplicate: {
    name: tr("重复", "Duplicate of"),
    icon: <Copy />,
    keys: ["m m"],
    when: all((issue) => !isGone(issue) && !isEnded(issue.phase)),
    menu: oneMenu(duplicateMenu),
  },

  ...move("top", tr("移到最前", "Move to top"), <ArrowUpToLine />, "alt+shift+ArrowUp"),
  ...move("up", tr("上移", "Move up"), <ArrowUp />, "alt+ArrowUp"),
  ...move("down", tr("下移", "Move down"), <ArrowDown />, "alt+ArrowDown"),
  ...move("bottom", tr("移到最后", "Move to bottom"), <ArrowDownToLine />, "alt+shift+ArrowDown"),

  "copy-id": {
    name: tr("复制编号", "Copy ID"),
    icon: <Hash />,
    keys: ["mod+."],
    many: true,
    run: copies.id,
  },
  "copy-link": {
    name: tr("复制链接", "Copy link"),
    icon: <Link2 />,
    keys: ["mod+shift+,"],
    many: true,
    run: copies.link,
  },
  "copy-branch": {
    name: tr("复制分支名", "Copy branch name"),
    icon: <GitBranch />,
    keys: ["mod+shift+."],
    run: copies.branch,
  },
  "copy-title": {
    name: tr("复制标题带链接", "Copy title as link"),
    icon: <Copy />,
    keys: ["mod+c"],
    many: true,
    // 选中了文字时照常复制文字。
    run: (issues) => (getSelection()?.isCollapsed === false ? false : copies.title(issues)),
  },
  "copy-markdown": {
    name: tr("复制为 Markdown", "Copy as Markdown"),
    icon: <FileText />,
    keys: ["mod+alt+c"],
    many: true,
    run: copies.markdown,
  },
  clone: {
    name: tr("复制一份…", "Make a copy…"),
    icon: <CopyPlus />,
    run: one((issue) =>
      attempt(async () => {
        const copied = await read("issue.get", { issue: issue.id });
        await createIssue({ project: copied.projectId, content: copied });
      }),
    ),
  },
  template: {
    name: tr("存为模板…", "Save as template…"),
    icon: <LayoutTemplate />,
    run: one((issue) =>
      attempt(async () => {
        const detail = await read("issue.get", { issue: issue.id });
        await editTemplate({ ...detail, name: "", project: { id: detail.projectId } });
      }),
    ),
  },
  repeat: {
    name: tr("定时重复", "Repeat"),
    icon: <Repeat />,
    when: live,
    menu: oneMenu(recurMenu),
  },
  history: {
    name: tr("描述历史", "Description history"),
    icon: <History />,
    run: one(({ id }) =>
      attempt(async () => {
        const issue = await read("issue.get", { issue: id });
        await openVersions({
          id,
          heading: tr("描述历史", "Description history"),
          body: issue.description,
          creator: issue.creator,
          createdAt: issue.createdAt,
          restore: ({ body }) => commit(issue, { description: body }),
        });
      }),
    ),
  },

  favorite: {
    name: tr("收藏或取消收藏", "Favorite or unfavorite"),
    icon: <Star />,
    keys: ["alt+f"],
    run: one(({ id }) =>
      attempt(async () => {
        const favorites = await read("favorite.list", {});
        const favorite = !favorites.some((f) => f.id === id);
        await setFavorite({ kind: "issue", id }, favorite);
        toast(
          favorite
            ? tr("已收藏", "Added to favorites")
            : tr("已取消收藏", "Removed from favorites"),
        );
      }),
    ),
  },
  remind: {
    name: tr("提醒我", "Remind me"),
    icon: <AlarmClock />,
    keys: ["shift+h"],
    many: true,
    when: live,
    menu: reminderMenu,
  },
  follow: {
    name: tr("关注或取消关注", "Follow or unfollow"),
    icon: <Eye />,
    keys: ["shift+s"],
    many: true,
    when: live,
    run: toggleFollow,
  },

  reopen: {
    name: tr("重新打开…", "Reopen…"),
    icon: <RotateCcw />,
    many: true,
    when: all((issue) => !isGone(issue) && isEnded(issue.phase)),
    run: reopen,
  },
  cancel: {
    name: tr("取消…", "Cancel…"),
    icon: <CircleX />,
    many: true,
    when: (issues) => live(issues) && issues.some((issue) => !isEnded(issue.phase)),
    run: cancel,
  },
  archive: {
    name: tr("归档", "Archive"),
    icon: <Archive />,
    many: true,
    when: all((issue) => !isGone(issue) && (isOpen(issue.phase) || isEnded(issue.phase))),
    run: (issues) =>
      attempt(async () => {
        const gone: Issue[] = [];
        for (const { id } of issues) gone.push((await write("issue.archive", { issue: id })).issue);
        undoTo(issues, gone, tr(`已归档 ${countOf(issues)}`, `Archived ${countOf(issues)}`));
      }),
  },
  restore: {
    name: tr("恢复", "Restore"),
    icon: <ArchiveRestore />,
    many: true,
    when: all(isGone),
    run: restore,
  },
  delete: {
    name: tr("删除", "Delete"),
    icon: <Trash2 />,
    keys: ["mod+Backspace"],
    many: true,
    danger: true,
    when: all((issue) => !issue.deletedAt && !issue.claim && issue.phase !== "in_review"),
    run: (issues) =>
      attempt(async () => {
        const deleted = await write("issue.delete", { issues: issues.map((issue) => issue.id) });
        const below = deleted.issues.length - issues.length;
        const rest = below ? tr(` 和 ${below} 条子任务`, ` and ${plural(below, "sub-issue")}`) : "";
        undoTo(issues, deleted.issues, tr("已删除 ", "Deleted ") + countOf(issues) + rest);
      }),
  },
} as const satisfies Record<string, Action>;
export type ActionId = keyof typeof ACTIONS;
export const actionOf = (id: ActionId): Action => ACTIONS[id];

export function isAvailable(action: Action, issues: Issue[], context: Context) {
  if (issues.length > 1 && !action.many) return false;
  if (action.many === "project" && !context.project) return false;
  return (action.when?.(issues) ?? true) && (action.given?.(issues, context) ?? true);
}
