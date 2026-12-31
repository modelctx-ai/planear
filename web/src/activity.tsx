import { useInfiniteQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { Link } from "wouter";
import type {
  Changes,
  EventPayloads,
  HistoryEntry,
  ListedEventType,
  Member,
  Phase,
  Priority,
  Project,
  ReviewMode,
  SettingsObject,
  Team,
} from "../../src/contract/index.ts";
import { read, useRead } from "./api.ts";
import { Avatar, sessionLabel, sessionName, Time } from "./bits.tsx";
import { CLAIM_ENDS, PHASES, PRIORITIES, REVIEW_MODES } from "./names.ts";
import { Empty, Failed } from "./ui.tsx";

/** 时间线显示的事件。评论在正文中显示，提及和回复只用于通知。 */
export const TIMELINE: ListedEventType[] = [
  "project.created",
  "project.updated",
  "issue.created",
  "issue.updated",
  "issue.assigned",
  "issue.dependencies_changed",
  "claim.created",
  "claim.ended",
  "progress.reported",
  "question.opened",
  "question.answered",
  "question.withdrawn",
  "delivery.submitted",
  "delivery.withdrawn",
  "delivery.accepted",
  "delivery.rejected",
  "discussion.updated",
  "document.updated",
  "project_update.updated",
  "milestone.updated",
  "settings.updated",
];
/** 单独列出操作的页面，没有正文可看，因此也显示评论。 */
export const ACTIONS: ListedEventType[] = [
  ...TIMELINE,
  "issue.reordered",
  "comment.created",
  "cycle.updated",
];

function changesText(changes: Changes, memberName: (id: unknown) => string): string[] {
  const after = (field: string) => changes[field]?.[1];
  const parts: string[] = [];
  if (changes.identifier) parts.push(`从 ${changes.identifier[0]} 移为 ${after("identifier")}`);
  if (after("duplicateOf")) parts.push("标为重复");
  if (changes.title) parts.push(`把标题改为“${after("title")}”`);
  if (changes.phase) parts.push(`移到${PHASES[after("phase") as Phase]}`);
  else if (changes.status) parts.push("修改了状态");
  if (changes.priority) parts.push(`把优先级改为${PRIORITIES[after("priority") as Priority]}`);
  if (changes.assignee) {
    const id = after("assignee");
    parts.push(id ? `指派给 ${memberName(id)}` : "清空了经办人");
  }
  if (changes.dueDate) {
    parts.push(after("dueDate") ? `把截止日期改为 ${after("dueDate")}` : "清空了截止日期");
  }
  if (changes.reviewMode) {
    const mode = after("reviewMode") as ReviewMode | null;
    parts.push(mode ? `把验收方式改为${REVIEW_MODES[mode]}` : "验收方式改为沿用项目");
  }
  if (changes.archived) parts.push(after("archived") ? "归档" : "恢复");
  const edited = {
    description: "描述",
    acceptance: "验收标准",
    labels: "标签",
    parent: "父任务",
    related: "相关任务",
    dependencies: "依赖",
    name: "名称",
    goal: "目标",
    links: "链接",
    state: "项目状态",
    health: "健康度",
    startDate: "开始日期",
    targetDate: "目标日期",
    lead: "负责人",
    milestone: "里程碑",
    cycle: "周期",
    team: "团队",
    stallMinutes: "停滞时限",
  };
  const names = Object.entries(edited).flatMap(([field, name]) => (changes[field] ? [name] : []));
  if (names.length) parts.push(`修改了${names.join("、")}`);
  if (changes.progress) parts.push(`更新现状：${after("progress") ?? "无"}`);
  return parts;
}

const SETTINGS: Record<SettingsObject, string> = {
  workspace: "工作空间",
  member: "成员",
  credential: "令牌",
  team: "团队",
  label: "标签",
  label_group: "标签组",
  status: "状态",
  template: "模板",
  view: "视图",
  project_view: "项目视图",
};
const FIELDS: Record<string, string> = {
  timeZone: "时区",
  scope: "工作范围",
  key: "短码",
  description: "说明",
  group: "分组",
  color: "颜色",
  exclusive: "单选",
  position: "顺序",
  projects: "范围",
  filter: "筛选",
  display: "显示选项",
};

function settingsText(
  { object, name, action, changes }: EventPayloads["settings.updated"],
  memberName: (id: unknown) => string,
): string {
  const verb = { created: "新建了", edited: "修改了", deleted: "删除了", revoked: "撤销了" };
  if (object === "credential") return `${verb[action]} @${name} 的令牌`;
  const what = `${SETTINGS[object]}“${name}”`;
  if (action !== "edited") return `${verb[action]}${what}`;
  const parts: string[] = [];
  if (changes.name) parts.push(`名称原为“${changes.name[0]}”`);
  if (changes.disabled) parts.push(changes.disabled[1] ? "停用" : "启用");
  if (changes.visibility) parts.push(changes.visibility[1] === "shared" ? "改为共享" : "改为私有");
  if (changes.members) {
    const [before, after] = changes.members as [string[], string[]];
    const names = (ids: string[], other: string[]) =>
      ids
        .filter((id) => !other.includes(id))
        .map(memberName)
        .join("、");
    const added = names(after, before);
    const removed = names(before, after);
    if (added) parts.push(`加入 ${added}`);
    if (removed) parts.push(`移出 ${removed}`);
  }
  const fields = Object.keys(changes).flatMap((field) => FIELDS[field] ?? []);
  if (fields.length) parts.push(fields.join("、"));
  return `${verb.edited}${what}：${parts.join("，")}`;
}

/** 事件的一句话说明。返回空表示不必显示。 */
function describe(event: HistoryEntry, memberName: (id: unknown) => string): string | null {
  const because = (text: string, reason: string | null | undefined) =>
    reason ? `${text}：${reason}` : text;
  switch (event.type) {
    case "project.created":
      return "新建了项目";
    case "issue.created":
      return "新建了任务";
    case "project.updated":
      return changesText(event.payload.changes, memberName).join("，") || null;
    case "issue.updated":
      return (
        because(changesText(event.payload.changes, memberName).join("，"), event.payload.reason) ||
        null
      );
    case "issue.assigned":
      return changesText(event.payload.changes, memberName).join("，") || null;
    case "issue.reordered":
      return "调整了排序";
    case "issue.dependencies_changed":
      if (event.payload.before.satisfied === event.payload.after.satisfied) return null;
      return event.payload.after.satisfied ? "依赖已满足" : "依赖不再满足";
    case "claim.created":
      return because("领取了任务", event.payload.blockedReason);
    case "claim.ended":
      return event.payload.reason === "delivered"
        ? null
        : because(CLAIM_ENDS[event.payload.reason], event.payload.note);
    case "progress.reported":
      return event.payload.text;
    case "question.opened":
      return "提出了问题";
    case "question.answered":
      return event.payload.version > 1 ? "改了答复" : "答复了问题";
    case "question.withdrawn":
      return "撤回了问题";
    case "delivery.submitted":
      return `提交了第 ${event.payload.number} 次交付`;
    case "delivery.withdrawn":
      return "撤回了交付";
    case "delivery.accepted":
      return event.payload.exempt ? "免验收，已完成" : because("通过了交付", event.payload.note);
    case "delivery.rejected":
      return because("退回了交付", event.payload.reason);
    case "discussion.updated":
      return { created: "发起了讨论", edited: "编辑了讨论", replied: "回复了讨论" }[
        event.payload.action
      ];
    case "document.updated":
      return {
        created: "新建了文档",
        edited: "编辑了文档",
        archived: "归档了文档",
        restored: "恢复了文档",
      }[event.payload.action];
    case "milestone.updated":
      return `${{ created: "新建了", edited: "修改了", deleted: "删除了" }[event.payload.action]}里程碑“${event.payload.name}”`;
    case "cycle.updated":
      return `${{ created: "新建了", edited: "修改了", closed: "结束了", deleted: "删除了" }[event.payload.action]}周期 ${event.payload.number}`;
    case "settings.updated":
      return settingsText(event.payload, memberName);
    case "comment.created":
      return "发表了评论";
    case "comment.updated":
      return "编辑了评论";
    case "comment.resolved":
      return event.payload.resolved ? "解决了话题" : "重新打开了话题";
    case "comment.deleted":
      return "删除了评论";
    case "reaction.updated":
      return event.payload.on ? `添加了 ${event.payload.emoji}` : `取消了 ${event.payload.emoji}`;
    case "project_update.updated":
      return `${{ created: "发布了", edited: "编辑了", deleted: "删除了" }[event.payload.action]}项目动态`;
    case "mention.created":
    case "reply.created":
      return null;
  }
}

export function EventLine({
  event,
  subject: showIssue = false,
  projects = [],
  teams = [],
  own = false,
  members,
}: {
  event: HistoryEntry;
  /** 不在任务页中时标出所属任务。 */
  subject?: boolean;
  /** 不限于一个项目时，标出不属于任务的操作在哪个项目。 */
  projects?: Project[] | undefined;
  teams?: Team[] | undefined;
  /** 都是同一成员的操作时不重复头像和名字，Agent 仍标出会话。 */
  own?: boolean;
  members: Member[];
}): ReactNode {
  const text = describe(event, (id) => members.find((m) => m.id === id)?.name ?? "未知成员");
  if (!text) return null;
  let subject: ReactNode = showIssue && event.identifier && (
    <Link href={`/issue/${event.identifier}`}>{event.identifier}</Link>
  );
  const project = projects.find((p) => p.id === event.projectId);
  if (project && !event.identifier) {
    subject = <Link href={`/project/${project.key}`}>{project.name}</Link>;
  }
  if (event.type === "cycle.updated") {
    const team = teams.find((t) => t.id === event.payload.teamId);
    subject = team && <Link href={`/team/${team.key}/cycles`}>{team.name}</Link>;
  } else if (event.type === "discussion.updated") {
    subject = <DiscussionLink id={event.payload.discussionId} />;
  } else if (event.type === "document.updated") {
    subject = <Link href={`/document/${event.payload.documentId}`}>{event.payload.title}</Link>;
  }
  return (
    <li className={own ? "event own" : "event"}>
      {!own &&
        (event.by ? <Avatar member={event.by.member} /> : <span className="avatar system" />)}
      <span>
        {event.by && !own && (
          <Link href={`/member/${event.by.member.handle}`}>{sessionName(event.by)}</Link>
        )}{" "}
        {subject} {text}
      </span>
      <span className="when">
        {own && event.by?.member.kind === "agent" && <span>{sessionLabel(event.by)}</span>}
        <Time at={event.at} />
      </span>
    </li>
  );
}

function DiscussionLink({ id }: { id: string }) {
  const { data } = useRead("discussion.get", { discussion: id, limit: 1 });
  const { data: projects } = useRead("project.list", {});
  const key = projects?.find((p) => p.id === data?.discussion.projectId)?.key;
  if (!data || !key) return null;
  return <Link href={`/project/${key}/discussions/${id}`}>{data.discussion.title}</Link>;
}

const LATEST = 2 ** 31 - 1;

/** 由近到远的操作记录。 */
export function EventFeed(scope: { project?: string; member?: string }) {
  const { data: members = [] } = useRead("member.list", {});
  const { data: projects } = useRead("project.list", {});
  const { data: teams } = useRead("team.list", {});
  const { data, error, hasNextPage, fetchNextPage } = useInfiniteQuery({
    queryKey: ["event.list", scope],
    queryFn: ({ pageParam }) =>
      read("event.list", { ...scope, before: pageParam, types: ACTIONS, limit: 50 }),
    initialPageParam: LATEST,
    getNextPageParam: (page) => (page.hasMore ? page.events.at(-1)?.seq : undefined),
  });
  const events = data?.pages.flatMap((page) => page.events);
  return (
    <>
      <Failed error={error} />
      {events?.length === 0 && <Empty>还没有操作</Empty>}
      <ol className="activity page">
        {events?.map((event) => (
          <EventLine
            key={event.id}
            event={event}
            members={members}
            teams={teams}
            own={scope.member !== undefined}
            projects={scope.project ? undefined : projects}
            subject
          />
        ))}
      </ol>
      {hasNextPage && (
        <button type="button" className="quiet more" onClick={() => void fetchNextPage()}>
          更早
        </button>
      )}
    </>
  );
}
