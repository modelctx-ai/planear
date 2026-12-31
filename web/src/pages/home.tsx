import { Clipboard } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "wouter";
import type { Count, Issue, ProjectOverview } from "../../../src/contract/index.ts";
import { openStartMenu } from "../actions.tsx";
import { useIssues, useRead } from "../api.ts";
import { HealthIcon, Progress, sessionName, Time } from "../bits.tsx";
import { DeliveryCard } from "../delivery.tsx";
import { PROJECT_STATES } from "../names.ts";
import { QuestionCard } from "../question.tsx";
import { IssueRow } from "../row.tsx";
import { Empty, Failed, IconButton, PageHeader } from "../ui.tsx";

export function Home() {
  const { data, error } = useRead("overview", {});
  if (!data) return <Failed error={error} />;
  const { awaitingAnswer, pendingReview, unattended, stalled, blocked, projects } = data;
  const clear = ![awaitingAnswer, pendingReview, unattended, stalled].some((c) => c.count);
  return (
    <>
      <PageHeader title={<h1>等我处理</h1>} />
      {clear && <Empty>没有等你处理的事</Empty>}
      <Attention
        name="等你答复"
        count={awaitingAnswer}
        detail={(i) => <OpenQuestions issue={i} />}
      />
      <Attention
        name="待验收"
        count={pendingReview}
        detail={(i) => <PendingDelivery issue={i} />}
      />
      <Attention
        name="未接手"
        count={unattended}
        trailing={(issue) => (
          <>
            {issue.unattendedSince && (
              <span className="late">
                <Time at={issue.unattendedSince} />
              </span>
            )}
            <IconButton
              label="复制开工指令"
              onClick={(event) => openStartMenu(issue, event.currentTarget)}
            >
              <Clipboard />
            </IconButton>
          </>
        )}
      />
      <Attention
        name="停滞"
        count={stalled}
        trailing={(issue) =>
          issue.claim && <span className="muted">{sessionName(issue.claim.session)}</span>
        }
      />
      <Attention name="被阻塞" count={blocked} />
      <section>
        <h2 className="group">项目</h2>
        {projects
          .filter(({ project }) => !project.endedAt)
          .map((item) => (
            <ProjectRow key={item.project.id} item={item} />
          ))}
      </section>
    </>
  );
}

function Attention({
  name,
  count,
  detail,
  trailing,
}: {
  name: string;
  count: Count;
  detail?: (issue: Issue) => ReactNode;
  trailing?: (issue: Issue) => ReactNode;
}) {
  const { items } = useIssues(count.filter, [], count.count > 0);
  if (!count.count) return null;
  return (
    <section>
      <h2 className="group">
        {name}
        <span className="count">{count.count}</span>
      </h2>
      {items.map((issue) => (
        <div key={issue.id}>
          <IssueRow issue={issue} trailing={trailing?.(issue)} />
          {detail?.(issue)}
        </div>
      ))}
    </section>
  );
}

function OpenQuestions({ issue }: { issue: Issue }) {
  const { data } = useRead("issue.get", { issue: issue.id });
  return data?.questions
    .filter((q) => q.state === "open")
    .map((q) => <QuestionCard key={q.id} question={q} />);
}

function PendingDelivery({ issue }: { issue: Issue }) {
  const { data } = useRead("issue.get", { issue: issue.id });
  return data?.deliveries
    .filter((d) => d.state === "pending")
    .map((d) => <DeliveryCard key={d.id} issue={issue} delivery={d} />);
}

function ProjectRow({ item }: { item: ProjectOverview }) {
  const { project, blocked } = item;
  const q = JSON.stringify({
    filter: { all: [{ field: "blocked", op: "is", value: true }] },
  });
  return (
    <div className="row project-row">
      <span className="project-key">{project.key}</span>
      <Link href={`/project/${project.key}`} className="row-title">
        {project.name}
      </Link>
      <span className="muted truncate grow">{project.progress}</span>
      {blocked.count > 0 && (
        <Link className="late" href={`/project/${project.key}/issues?q=${encodeURIComponent(q)}`}>
          阻塞 {blocked.count}
        </Link>
      )}
      {project.health && <HealthIcon health={project.health} />}
      {project.state !== "active" && <span className="muted">{PROJECT_STATES[project.state]}</span>}
      {project.targetDate && (
        <span className="muted">
          <Time at={project.targetDate} date />
        </span>
      )}
      <Progress {...project.completion} />
      <span className="ratio">
        {project.completion.done}/{project.completion.total}
      </span>
    </div>
  );
}
