import { useState } from "react";
import { Link } from "wouter";
import type { Issue, IssueDetail } from "../../../src/contract/index.ts";
import { Reactions } from "../common/comments.tsx";
import { Composer } from "../common/composer.tsx";
import { Editable } from "../common/editable.tsx";
import { AttachButton, uploadAll } from "../common/uploads.tsx";
import { commit } from "../issue/change.ts";
import { useCreateDefaults } from "../issue/create.tsx";
import { DeliveryCard } from "../issue/delivery.tsx";
import { FeedbackList } from "../issue/feedback.tsx";
import { IssueHeader } from "../issue/header.tsx";
import { useIssueKeys } from "../issue/menu.tsx";
import { Properties } from "../issue/properties.tsx";
import { QuestionCard } from "../issue/question.tsx";
import { SubIssues } from "../issue/sub-issues.tsx";
import { Timeline, useTimeline } from "../issue/timeline.tsx";
import { listedIssue, useRead, write } from "../lib/api.ts";
import { tr } from "../lib/i18n.ts";
import { issuePath } from "../lib/paths.ts";
import { isOpen } from "../lib/phase.ts";
import { useVisited } from "../lib/recent.ts";
import { useStored } from "../lib/stored.ts";
import { sessionName } from "../ui/bits.tsx";
import { useKeys } from "../ui/keys.ts";
import { attempt, toast } from "../ui/overlay.tsx";
import { Crumbs, Loading, PageHeader } from "../ui/page.tsx";
import { findShown } from "../ui/screen.ts";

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
  if (issue) return <Detail key={issue.id} issue={issue} />;
  const listed = !error && listedIssue(id);
  return listed ? <Opening issue={listed} /> : <Loading error={error} page />;
}

/** 从列表点开、详情还没读到时，先显示列表里已有的。 */
function Opening({ issue }: { issue: Issue }) {
  useTimeline(issue.id);
  const { data: project } = useRead("project.get", { project: issue.projectId });
  useRead("reminder.list", {});
  return (
    <>
      <PageHeader
        title={
          <Crumbs>
            <Link href={`/project/${issue.projectKey}/issues`}>
              {project?.name ?? issue.projectKey}
            </Link>
            <span>{issue.identifier}</span>
          </Crumbs>
        }
      />
      <div className="detail">
        <article className="content">
          <h1>{issue.title}</h1>
          <Loading error={null} />
        </article>
      </div>
    </>
  );
}

function Detail({ issue }: { issue: IssueDetail }) {
  useIssueKeys([issue], (id) => findShown(`.properties [data-value="${id}"]`));
  useCreateDefaults({ field: "project", op: "in", values: [issue.projectId] });
  const [folded, setFolded] = useStored<true>("issue aside");
  useKeys({ "]": () => setFolded(folded ? null : true) });
  /** 还没有内容、刚点开来写的部分。 */
  const [adding, setAdding] = useState<"acceptance" | "sub-issues" | null>(null);
  const save =
    (field: "title" | "description" | "acceptance") => (value: string, version: number) =>
      commit({ ...issue, version }, { [field]: value });
  const attach = (files: File[]) =>
    attempt(async () => {
      const description = [issue.description, await uploadAll(files)].filter(Boolean).join("\n\n");
      await commit(issue, { description });
    });

  const open = issue.questions.filter((q) => q.state === "open");
  const pending = issue.deliveries.filter((d) => d.state === "pending");
  const settledQuestions = issue.questions.filter((q) => q.state !== "open");
  const settledDeliveries = issue.deliveries.filter((d) => d.state !== "pending");
  const hasAcceptance = Boolean(issue.acceptance) || adding === "acceptance";
  const hasSubIssues = issue.children.length > 0 || adding === "sub-issues";
  return (
    <>
      <IssueHeader issue={issue} />
      <div className={folded ? "detail folded" : "detail"}>
        <article className="content">
          <Editable
            label={tr("标题", "Title")}
            value={issue.title}
            version={issue.version}
            save={save("title")}
            title
          />
          {open.map((q) => (
            <QuestionCard key={q.id} question={q} keyed={open.length === 1} />
          ))}
          {pending.map((d) => (
            <DeliveryCard
              key={d.id}
              issue={issue}
              delivery={d}
              acceptance={issue.acceptance}
              keyed
            />
          ))}
          <Editable
            label={tr("描述", "Description")}
            value={issue.description}
            version={issue.version}
            save={save("description")}
            place={{ target: issue.id, field: "description" }}
          />
          <div className="below-text">
            <Reactions target={issue.id} reactions={issue.reactions} always />
            <AttachButton take={(files) => void attach(files)} />
          </div>
          {hasAcceptance && (
            <>
              <h2>{tr("验收标准", "Acceptance criteria")}</h2>
              <Editable
                label={tr("验收标准", "Acceptance criteria")}
                value={issue.acceptance}
                version={issue.version}
                save={save("acceptance")}
                place={{ target: issue.id, field: "acceptance" }}
                writing={adding === "acceptance"}
                onClose={() => setAdding(null)}
              />
            </>
          )}
          {hasSubIssues && (
            <SubIssues
              issue={issue}
              adding={adding === "sub-issues"}
              onClose={() => setAdding(null)}
            />
          )}
          {!(hasAcceptance && hasSubIssues) && (
            <div className="add-parts">
              {!hasAcceptance && (
                <button type="button" className="quiet" onClick={() => setAdding("acceptance")}>
                  {tr("验收标准", "Acceptance criteria")}
                </button>
              )}
              {!hasSubIssues && (
                <button type="button" className="quiet" onClick={() => setAdding("sub-issues")}>
                  {tr("子任务", "Sub-issues")}
                </button>
              )}
            </div>
          )}
          <FeedbackList issue={issue} />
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
            {...(issue.claim && {
              placeholder: tr(
                `告诉 ${sessionName(issue.claim.session)}…`,
                `Tell ${sessionName(issue.claim.session)}…`,
              ),
            })}
            draftOf={{ kind: "comment", issue: issue.id }}
            send={async (body, draft) => {
              await write("comment.create", { issue: issue.id, body, ...(draft && { draft }) });
              if (!issue.claim && isOpen(issue.phase))
                toast(
                  tr(
                    "没有会话在做，下次领取时会读到",
                    "No session is working on it. The next one will read this",
                  ),
                );
            }}
          />
        </article>
        {!folded && <Properties issue={issue} />}
      </div>
    </>
  );
}
