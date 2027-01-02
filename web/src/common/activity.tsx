import { History } from "lucide-react";
import { type ReactNode, useState } from "react";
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
  SessionRef,
  SettingsObject,
  Team,
} from "../../../src/contract/index.ts";
import { read, useInfiniteQuery, useRead } from "../lib/api.ts";
import { list, plural, tr } from "../lib/i18n.ts";
import { CLAIM_ENDS, PHASES, PRIORITIES, REVIEW_MODES } from "../lib/names.ts";
import { Avatar, sessionLabel, sessionName, Time } from "../ui/bits.tsx";
import { Empty, Failed } from "../ui/page.tsx";
import { MarkdownLine } from "./markdown.tsx";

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
  "graph.updated",
  "project_update.updated",
  "milestone.updated",
  "settings.updated",
];
/** 单独列出操作的页面，没有正文可看，因此也显示评论。 */
const ACTIONS: ListedEventType[] = [
  ...TIMELINE,
  "issue.reordered",
  "issue.purged",
  "project.purged",
  "comment.created",
  "cycle.updated",
];

const clauses = (parts: string[]) => parts.join(tr("，", ", "));
const because = (text: string, reason: string | null | undefined): ReactNode =>
  reason ? (
    <>
      {text}
      {tr("：", ": ")}
      <MarkdownLine text={reason} links />
    </>
  ) : (
    text
  );

function changesText(changes: Changes, memberName: (id: unknown) => string): string[] {
  const after = (field: string) => changes[field]?.[1];
  const parts: string[] = [];
  if (changes.identifier)
    parts.push(
      tr(
        `从 ${changes.identifier[0]} 移为 ${after("identifier")}`,
        `moved it from ${changes.identifier[0]} to ${after("identifier")}`,
      ),
    );
  if (after("duplicateOf")) parts.push(tr("标为重复", "marked it as a duplicate"));
  if (changes.title)
    parts.push(tr(`把标题改为“${after("title")}”`, `renamed it to “${after("title")}”`));
  if (changes.phase)
    parts.push(
      tr(
        `移到${PHASES[after("phase") as Phase]}`,
        `moved it to ${PHASES[after("phase") as Phase]}`,
      ),
    );
  else if (changes.status) parts.push(tr("修改了状态", "changed the status"));
  if (changes.priority)
    parts.push(
      tr(
        `把优先级改为${PRIORITIES[after("priority") as Priority]}`,
        `set priority to ${PRIORITIES[after("priority") as Priority]}`,
      ),
    );
  if (changes.assignee) {
    const id = after("assignee");
    parts.push(
      id
        ? tr(`指派给 ${memberName(id)}`, `assigned it to ${memberName(id)}`)
        : tr("清空了经办人", "removed the assignee"),
    );
  }
  if (changes.dueDate) {
    parts.push(
      after("dueDate")
        ? tr(`把截止日期改为 ${after("dueDate")}`, `set the due date to ${after("dueDate")}`)
        : tr("清空了截止日期", "removed the due date"),
    );
  }
  if (changes.reviewMode) {
    const mode = after("reviewMode") as ReviewMode | null;
    parts.push(
      mode
        ? tr(`把验收方式改为${REVIEW_MODES[mode]}`, `set review mode to ${REVIEW_MODES[mode]}`)
        : tr("验收方式改为沿用项目", "reset review mode to the project default"),
    );
  }
  if (changes.archived)
    parts.push(after("archived") ? tr("归档", "archived it") : tr("恢复", "restored it"));
  if (changes.deleted)
    parts.push(after("deleted") ? tr("删除", "deleted it") : tr("恢复", "restored it"));
  const edited = {
    description: tr("描述", "description"),
    acceptance: tr("验收标准", "acceptance criteria"),
    labels: tr("标签", "labels"),
    parent: tr("父任务", "parent issue"),
    related: tr("相关任务", "related issues"),
    dependencies: tr("依赖", "dependencies"),
    name: tr("名称", "name"),
    goal: tr("目标", "goal"),
    repositories: tr("仓库", "repositories"),
    links: tr("链接", "links"),
    state: tr("项目状态", "project status"),
    health: tr("健康度", "health"),
    startDate: tr("开始日期", "start date"),
    targetDate: tr("目标日期", "target date"),
    lead: tr("负责人", "lead"),
    milestone: tr("里程碑", "milestone"),
    cycle: tr("周期", "cycle"),
    team: tr("团队", "team"),
    stallMinutes: tr("停滞时限", "stall limit"),
    guidance: tr("给 Agent 的说明", "guidance for agents"),
  };
  if (changes.reports)
    parts.push(tr(`第 ${after("reports")} 次反馈`, `reported it, report ${after("reports")}`));
  const names = Object.entries(edited).flatMap(([field, name]) => (changes[field] ? [name] : []));
  if (names.length) parts.push(tr(`修改了${list(names)}`, `edited ${list(names)}`));
  if (changes.progress)
    parts.push(
      tr(
        `更新现状：${after("progress") ?? "无"}`,
        `posted an update: ${after("progress") ?? "none"}`,
      ),
    );
  return parts;
}

const VERBS = {
  created: tr("新建了", "created"),
  edited: tr("修改了", "edited"),
  closed: tr("结束了", "completed"),
  deleted: tr("删除了", "deleted"),
  revoked: tr("撤销了", "revoked"),
};
const SETTINGS: Record<SettingsObject, string> = {
  workspace: tr("工作空间", "workspace"),
  member: tr("成员", "member"),
  credential: tr("令牌", "token"),
  password_link: tr("重设密码的链接", "password reset link"),
  invite: tr("邀请", "invite"),
  team: tr("团队", "team"),
  label: tr("标签", "label"),
  label_group: tr("标签组", "label group"),
  status: tr("状态", "status"),
  template: tr("模板", "template"),
  recurrence: tr("定时任务", "recurring issue"),
  view: tr("视图", "view"),
  project_view: tr("项目视图", "project view"),
};
const FIELDS: Record<string, string> = {
  timeZone: tr("时区", "time zone"),
  archiveMonths: tr("自动归档", "auto-archive"),
  feedbackProject: tr("反馈存到的项目", "project for feedback"),
  cleanupSince: tr("自动清理", "automatic cleanup"),
  guidance: tr("给 Agent 的说明", "guidance for agents"),
  cycleSchedule: tr("周期排期", "cycle schedule"),
  every: tr("间隔", "interval"),
  nextDue: tr("下次截止日", "next due date"),
  title: tr("标题", "title"),
  acceptance: tr("验收标准", "acceptance criteria"),
  priority: tr("优先级", "priority"),
  labels: tr("标签", "labels"),
  assignee: tr("经办人", "assignee"),
  scope: tr("工作范围", "scope"),
  key: tr("短码", "identifier"),
  description: tr("说明", "description"),
  group: tr("分组", "group"),
  color: tr("颜色", "color"),
  icon: tr("图标", "icon"),
  estimate: tr("预估", "estimate"),
  estimates: tr("预估", "estimates"),
  exclusive: tr("单选", "single choice"),
  position: tr("顺序", "order"),
  projects: tr("范围", "scope"),
  filter: tr("筛选", "filter"),
  display: tr("显示选项", "display options"),
};

function graphText({ action, nodes, links }: EventPayloads["graph.updated"]): string {
  const amount = list([
    ...(nodes ? [tr(`${nodes} 个节点`, plural(nodes, "node"))] : []),
    ...(links ? [tr(`${links} 条关系`, plural(links, "link"))] : []),
  ]);
  return {
    created: tr("新建了图谱", "created the graph"),
    edited: tr("编辑了图谱", "edited the graph"),
    archived: tr("归档了图谱", "archived the graph"),
    restored: tr("恢复了图谱", "restored the graph"),
    defined: tr("修改了图谱的结构", "changed the types and relations"),
    written: tr(`写入了${amount}`, `wrote ${amount}`),
    deleted: tr(`删除了${amount}`, `deleted ${amount}`),
  }[action];
}

function settingsText(
  { object, id, name, action, changes }: EventPayloads["settings.updated"],
  by: SessionRef | null,
  memberName: (id: unknown) => string,
): ReactNode {
  if (object === "credential")
    return tr(`${VERBS[action]} @${name} 的令牌`, `${VERBS[action]} a token of @${name}`);
  if (object === "password_link")
    return tr(`为 @${name} 生成了重设密码的链接`, `created a password reset link for @${name}`);
  if (object === "member" && action === "created" && by?.member.id === id)
    return tr("注册了账号", "signed up");
  const what = tr(
    `${VERBS[action]}${SETTINGS[object]}“${name}”`,
    `${VERBS[action]} ${SETTINGS[object]} “${name}”`,
  );
  if (action !== "edited") return what;
  const parts: string[] = [];
  if (changes.name)
    parts.push(tr(`名称原为“${changes.name[0]}”`, `renamed from “${changes.name[0]}”`));
  if (changes.disabled)
    parts.push(changes.disabled[1] ? tr("停用", "disabled") : tr("启用", "enabled"));
  if (changes.admin)
    parts.push(
      changes.admin[1] ? tr("设为管理员", "made admin") : tr("取消管理员", "removed as admin"),
    );
  if (changes.visibility)
    parts.push(
      changes.visibility[1] === "shared"
        ? tr("改为共享", "shared")
        : tr("改为私有", "made private"),
    );
  if (changes.members) {
    const [before, after] = changes.members as [string[], string[]];
    const names = (ids: string[], other: string[]) =>
      list(ids.filter((id) => !other.includes(id)).map(memberName));
    const added = names(after, before);
    const removed = names(before, after);
    if (added) parts.push(tr(`加入 ${added}`, `added ${added}`));
    if (removed) parts.push(tr(`移出 ${removed}`, `removed ${removed}`));
  }
  const fields = Object.keys(changes).flatMap((field) => FIELDS[field] ?? []);
  if (fields.length) parts.push(list(fields));
  return because(what, clauses(parts));
}

/** 合成一次改动：同一属性只留最初和最后的值，改回原值的去掉。 */
function merged(events: HistoryEntry[]): HistoryEntry[] {
  const changes: Changes = {};
  const last = events.at(-1);
  for (const event of events) {
    if (event.type !== "issue.updated" && event.type !== "issue.assigned") return events;
    for (const [field, [before, after]] of Object.entries(event.payload.changes))
      changes[field] = [changes[field] ? changes[field][0] : before, after];
  }
  if (last?.type !== "issue.updated" && last?.type !== "issue.assigned") return events;
  const kept = Object.entries(changes).filter(
    ([, [before, after]]) => JSON.stringify(before) !== JSON.stringify(after),
  );
  const reason = events.findLast((event) => event.type === "issue.updated")?.payload.reason ?? null;
  return [
    {
      ...last,
      type: "issue.updated",
      payload: { ...last.payload, reason, changes: Object.fromEntries(kept) },
    } as HistoryEntry,
  ];
}

/** 事件的一句话说明。返回空表示不必显示。 */
export function describe(event: HistoryEntry, memberName: (id: unknown) => string): ReactNode {
  switch (event.type) {
    case "project.created":
      return tr("新建了项目", "created the project");
    case "issue.created":
      return tr("新建了任务", "created the issue");
    case "project.updated":
      return clauses(changesText(event.payload.changes, memberName)) || null;
    case "issue.updated":
      return (
        because(clauses(changesText(event.payload.changes, memberName)), event.payload.reason) ||
        null
      );
    case "issue.assigned":
      return clauses(changesText(event.payload.changes, memberName)) || null;
    case "issue.purged":
      return tr(
        `彻底清除了 ${event.payload.identifier}`,
        `permanently removed ${event.payload.identifier}`,
      );
    case "project.purged":
      return tr(
        `彻底清除了项目“${event.payload.name}”`,
        `permanently removed project “${event.payload.name}”`,
      );
    case "issue.reordered":
      return tr("调整了排序", "changed its order");
    case "issue.dependencies_changed":
      if (event.payload.before.satisfied === event.payload.after.satisfied) return null;
      return event.payload.after.satisfied
        ? tr("依赖已满足", "dependencies met")
        : tr("依赖不再满足", "dependencies no longer met");
    case "claim.created":
      return because(tr("领取了任务", "claimed the issue"), event.payload.blockedReason);
    case "claim.ended":
      return event.payload.reason === "delivered"
        ? null
        : because(CLAIM_ENDS[event.payload.reason], event.payload.note);
    case "progress.reported":
      return <MarkdownLine text={event.payload.text} links />;
    case "question.opened":
      return tr("提出了问题", "asked a question");
    case "question.answered":
      return event.payload.version > 1
        ? tr("改了答复", "changed the answer")
        : tr("答复了问题", "answered the question");
    case "question.withdrawn":
      return tr("撤回了问题", "withdrew the question");
    case "delivery.submitted":
      return tr(
        `提交了第 ${event.payload.number} 次交付`,
        `submitted delivery ${event.payload.number}`,
      );
    case "delivery.withdrawn":
      return tr("撤回了交付", "withdrew the delivery");
    case "delivery.accepted":
      return event.payload.exempt
        ? tr("免验收，已完成", "completed without review")
        : because(tr("通过了交付", "accepted the delivery"), event.payload.note);
    case "delivery.rejected":
      return because(tr("退回了交付", "rejected the delivery"), event.payload.reason);
    case "discussion.updated":
      return {
        created: tr("发起了讨论", "started the discussion"),
        edited: tr("编辑了讨论", "edited the discussion"),
        replied: tr("回复了讨论", "replied to the discussion"),
      }[event.payload.action];
    case "document.updated":
      return {
        created: tr("新建了文档", "created the document"),
        edited: tr("编辑了文档", "edited the document"),
        archived: tr("归档了文档", "archived the document"),
        restored: tr("恢复了文档", "restored the document"),
      }[event.payload.action];
    case "graph.updated":
      return graphText(event.payload);
    case "milestone.updated":
      return tr(
        `${VERBS[event.payload.action]}里程碑“${event.payload.name}”`,
        `${VERBS[event.payload.action]} milestone “${event.payload.name}”`,
      );
    case "cycle.updated":
      return tr(
        `${VERBS[event.payload.action]}周期 ${event.payload.number}`,
        `${VERBS[event.payload.action]} cycle ${event.payload.number}`,
      );
    case "settings.updated":
      return settingsText(event.payload, event.by, memberName);
    case "comment.created":
      return tr("发表了评论", "commented");
    case "comment.updated":
      return tr("编辑了评论", "edited a comment");
    case "comment.resolved":
      return event.payload.resolved
        ? tr("解决了话题", "resolved a thread")
        : tr("重新打开了话题", "reopened a thread");
    case "comment.deleted":
      return tr("删除了评论", "deleted a comment");
    case "reaction.updated":
      return event.payload.on
        ? tr(`添加了 ${event.payload.emoji}`, `reacted with ${event.payload.emoji}`)
        : tr(`取消了 ${event.payload.emoji}`, `removed ${event.payload.emoji}`);
    case "project_update.updated":
      return {
        created: tr("发布了项目动态", "posted a project update"),
        edited: tr("编辑了项目动态", "edited a project update"),
        deleted: tr("删除了项目动态", "deleted a project update"),
      }[event.payload.action];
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
  earlier = [],
  members,
}: {
  event: HistoryEntry;
  /** 合在同一行的更早几次改动。 */
  earlier?: HistoryEntry[];
  /** 不在任务页中时标出所属任务。 */
  subject?: boolean;
  /** 不限于一个项目时，标出不属于任务的操作在哪个项目。 */
  projects?: Project[] | undefined;
  teams?: Team[] | undefined;
  /** 都是同一成员的操作时不重复头像和名字，Agent 仍标出会话。 */
  own?: boolean;
  members: Member[];
}): ReactNode {
  const [open, setOpen] = useState(false);
  const many = [...earlier, event];
  const texts = (earlier.length ? merged(many) : many)
    .map((each) => describe(each, nameIn(members)))
    .filter(Boolean);
  if (!texts.length) return null;
  const text = earlier.length ? (
    <button
      type="button"
      className="bare merged-changes"
      aria-expanded={open}
      onClick={() => setOpen(!open)}
    >
      {texts}
    </button>
  ) : (
    texts
  );
  let subject: ReactNode = showIssue && event.identifier && (
    <Link href={`/issues/${event.identifier}`}>{event.identifier}</Link>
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
  } else if (event.type === "graph.updated") {
    subject = <Link href={`/graph/${event.payload.graphId}`}>{event.payload.name}</Link>;
  }
  return (
    <li className={own ? "event own" : "event"}>
      {!own &&
        (event.by ? <Avatar member={event.by.member} /> : <span className="avatar system" />)}
      <span>
        {event.by && !own && (
          <Link href={`/member/${event.by.member.handle}`}>{sessionName(event.by)}</Link>
        )}
        {event.by && !own && subject && <span className="muted"> · </span>} {subject} {text}
      </span>
      <span className="when">
        {own && event.by?.member.kind === "agent" && <span>{sessionLabel(event.by)}</span>}
        <Time at={event.at} />
      </span>
      {open && (
        <ol>
          {many.map((each) => (
            <li key={each.id}>
              {describe(each, nameIn(members))} <Time at={each.at} />
            </li>
          ))}
        </ol>
      )}
    </li>
  );
}
export const nameIn = (members: Member[]) => (id: unknown) =>
  members.find((m) => m.id === id)?.name ?? tr("未知成员", "Unknown member");

function DiscussionLink({ id }: { id: string }) {
  const { data } = useRead("discussion.get", { discussion: id, limit: 1 });
  const { data: projects } = useRead("project.list", {});
  const key = projects?.find((p) => p.id === data?.discussion.projectId)?.key;
  if (!data || !key) return null;
  return <Link href={`/project/${key}/discussions/${id}`}>{data.discussion.title}</Link>;
}

export const LATEST = 2 ** 31 - 1;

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
      {events?.length === 0 && (
        <Empty icon={<History />}>{tr("还没有操作", "No activity yet")}</Empty>
      )}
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
          {tr("更早", "Show earlier")}
        </button>
      )}
    </>
  );
}
