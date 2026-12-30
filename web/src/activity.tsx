import type { ReactNode } from "react";
import { Link } from "wouter";
import type {
  Changes,
  HistoryEntry,
  IssueRef,
  ListedEventType,
  Member,
  Phase,
  Priority,
  ReviewMode,
} from "../../src/contract/index.ts";
import { useRead } from "./api.ts";
import { Avatar, sessionName, Time } from "./bits.tsx";
import { CLAIM_ENDS, PHASES, PRIORITIES, REVIEW_MODES } from "./names.ts";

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
  "milestone.updated",
];

function changesText(changes: Changes, memberName: (id: unknown) => string): string[] {
  const after = (field: string) => changes[field]?.[1];
  const parts: string[] = [];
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
    case "comment.created":
      return "发表了评论";
    case "comment.updated":
      return "编辑了评论";
    case "mention.created":
    case "reply.created":
      return null;
  }
}

export function EventLine({
  event,
  issue,
  members,
}: {
  event: HistoryEntry;
  issue?: IssueRef | undefined;
  members: Member[];
}): ReactNode {
  const text = describe(event, (id) => members.find((m) => m.id === id)?.name ?? "未知成员");
  if (!text) return null;
  let subject: ReactNode = issue && (
    <Link href={`/issue/${issue.identifier}`}>{issue.identifier}</Link>
  );
  if (event.type === "discussion.updated") {
    subject = <DiscussionLink id={event.payload.discussionId} />;
  } else if (event.type === "document.updated") {
    subject = <Link href={`/document/${event.payload.documentId}`}>{event.payload.title}</Link>;
  }
  return (
    <li className="event">
      {event.by ? <Avatar member={event.by.member} /> : <span className="avatar system" />}
      <span>
        {event.by && <b>{sessionName(event.by)}</b>} {subject} {text}
      </span>
      <Time at={event.at} />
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
