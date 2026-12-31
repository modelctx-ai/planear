import { Clipboard, Ellipsis, Eye, EyeOff, Plus } from "lucide-react";
import { useState } from "react";
import { Link } from "wouter";
import type { IssueDetail } from "../../../src/contract/index.ts";
import { EventLine, LATEST, TIMELINE } from "../common/activity.tsx";
import { Reactions, Thread, threadsOf } from "../common/comments.tsx";
import { Composer } from "../common/composer.tsx";
import { Editable } from "../common/editable.tsx";
import { createIssue } from "../issue/create.tsx";
import { DeliveryCard, deliver } from "../issue/delivery.tsx";
import { openIssueMenu, useIssueKeys } from "../issue/menu.tsx";
import { Properties, RefRow } from "../issue/properties.tsx";
import { QuestionCard } from "../issue/question.tsx";
import { startMenu } from "../issue/start.tsx";
import { claim } from "../issue/status.tsx";
import { useRead, write } from "../lib/api.ts";
import { tr } from "../lib/i18n.ts";
import { issuePath } from "../lib/paths.ts";
import { useVisited } from "../lib/recent.ts";
import { IconButton } from "../ui/controls.tsx";
import { attempt, showMenu } from "../ui/overlay.tsx";
import { Crumbs, Failed, PageHeader } from "../ui/page.tsx";

export function IssuePage({ id }: { id: string }) {
  const { data: issue, error } = useRead("issue.get", { issue: id });
  useVisited(
    issue && {
      kind: "issue",
      id: issue.id,
      name: `${issue.identifier} ${issue.title}`,
      href: issuePath(issue),
      phase: issue.phase,
    },
  );
  return issue ? <Detail issue={issue} /> : <Failed error={error} />;
}

function Detail({ issue }: { issue: IssueDetail }) {
  const { data: me } = useRead("member.me", {});
  const { data: project } = useRead("project.get", { project: issue.projectId });
  const following = issue.followers.some((m) => m.id === me?.id);
  useIssueKeys([issue]);
  const save =
    (field: "title" | "description" | "acceptance") => (value: string, version: number) =>
      write("issue.update", { issue: issue.id, version, [field]: value });

  const open = issue.questions.filter((q) => q.state === "open");
  const pending = issue.deliveries.filter((d) => d.state === "pending");
  const settledQuestions = issue.questions.filter((q) => q.state !== "open");
  const settledDeliveries = issue.deliveries.filter((d) => d.state !== "pending");
  const isOpen = !issue.archivedAt && !issue.deletedAt && ["todo", "backlog"].includes(issue.phase);
  const mine = issue.claim && issue.claim.session.member.id === me?.id;
  return (
    <>
      <PageHeader
        title={
          <>
            <Crumbs>
              <Link href={`/project/${issue.projectKey}/issues`}>
                {project?.name ?? issue.projectKey}
              </Link>
              {issue.ancestors.map((a) => (
                <Link key={a.id} href={`/issue/${a.identifier}`} title={a.title}>
                  {a.identifier}
                </Link>
              ))}
              <span>
                {issue.identifier} <span className="muted">{issue.title}</span>
              </span>
            </Crumbs>
            {(issue.deletedAt || issue.archivedAt) && (
              <span className="muted">
                {issue.deletedAt ? tr("已删除", "Deleted") : tr("已归档", "Archived")}
              </span>
            )}
          </>
        }
        actions={
          <>
            <IconButton
              label={following ? tr("取消关注", "Unfollow") : tr("关注", "Follow")}
              onClick={() =>
                void attempt(() => write("follow.set", { issue: issue.id, follow: !following }))
              }
            >
              {following ? <Eye /> : <EyeOff />}
            </IconButton>
            <IconButton
              label={tr("更多操作", "More actions")}
              onClick={(e) => openIssueMenu(issue, e.currentTarget)}
            >
              <Ellipsis />
            </IconButton>
            {isOpen && (
              <button type="button" onClick={() => void claim(issue)}>
                {tr("领取", "Claim")}
              </button>
            )}
            {mine && (
              <button type="button" className="primary" onClick={() => void deliver(issue)}>
                {tr("交付", "Deliver")}
              </button>
            )}
            {isOpen && (
              <button
                type="button"
                className="primary"
                onClick={(e) => void showMenu(startMenu(issue), e.currentTarget)}
              >
                <Clipboard /> {tr("复制开工指令", "Copy prompt")}
              </button>
            )}
          </>
        }
      />
      <div className="detail">
        <article className="content">
          <Editable
            label={tr("标题", "Title")}
            value={issue.title}
            version={issue.version}
            save={save("title")}
            title
          />
          {open.map((q) => (
            <QuestionCard key={q.id} question={q} />
          ))}
          {pending.map((d) => (
            <DeliveryCard key={d.id} issue={issue} delivery={d} />
          ))}
          <Editable
            label={tr("描述", "Description")}
            value={issue.description}
            version={issue.version}
            save={save("description")}
            place={{ target: issue.id, field: "description" }}
          />
          <Reactions target={issue.id} reactions={issue.reactions} always />
          <h2>{tr("验收标准", "Acceptance criteria")}</h2>
          <Editable
            label={tr("验收标准", "Acceptance criteria")}
            value={issue.acceptance}
            version={issue.version}
            save={save("acceptance")}
            place={{ target: issue.id, field: "acceptance" }}
          />
          <h2>
            {tr("子任务", "Sub-issues")}
            <IconButton
              label={tr("新建子任务", "New sub-issue")}
              onClick={() => void createIssue({ project: issue.projectId, parent: issue.id })}
            >
              <Plus />
            </IconButton>
          </h2>
          {issue.children.map((child) => (
            <RefRow key={child.id} issue={child} />
          ))}
          {settledQuestions.length > 0 && <h2>{tr("提问", "Questions")}</h2>}
          {settledQuestions.map((q) => (
            <QuestionCard key={q.id} question={q} />
          ))}
          {settledDeliveries.length > 0 && <h2>{tr("交付", "Deliveries")}</h2>}
          {settledDeliveries.map((d) => (
            <DeliveryCard key={d.id} issue={issue} delivery={d} />
          ))}
          <h2>{tr("活动", "Activity")}</h2>
          <Timeline issue={issue} />
          <Composer
            label={tr("评论", "Comment")}
            draftOf={{ kind: "comment", issue: issue.id }}
            send={(body, draft) =>
              write("comment.create", { issue: issue.id, body, ...(draft && { draft }) })
            }
          />
        </article>
        <Properties issue={issue} />
      </div>
    </>
  );
}

/** 事件与评论按发生顺序合并。只先读最近一段事件。 */
function Timeline({ issue }: { issue: IssueDetail }) {
  const [limit, setLimit] = useState(40);
  const { data: history } = useRead("event.list", {
    issue: issue.id,
    before: LATEST,
    types: TIMELINE,
    limit,
  });
  const { data: comments = [] } = useRead("comment.list", { issue: issue.id });
  const { data: members = [] } = useRead("member.list", {});
  const entries = [
    ...(history?.events ?? []).map((event) => ({
      seq: event.seq,
      node: <EventLine key={event.id} event={event} members={members} />,
    })),
    ...threadsOf(comments).map(({ root, replies }) => ({
      seq: root.seq,
      node: (
        <Thread
          key={root.id}
          root={root}
          replies={replies}
          link={`/issue/${issue.identifier}`}
          reply={(body) => write("comment.create", { issue: issue.id, parent: root.id, body })}
        />
      ),
    })),
  ].toSorted((a, b) => a.seq - b.seq);
  return (
    <ol className="activity">
      {history?.hasMore && limit < 200 && (
        <li>
          <button type="button" className="quiet" onClick={() => setLimit(200)}>
            {tr("更早", "Show earlier")}
          </button>
        </li>
      )}
      {entries.map((entry) => entry.node)}
    </ol>
  );
}
