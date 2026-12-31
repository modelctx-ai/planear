import { Clipboard } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "wouter";
import type { Count, Issue, ProjectOverview } from "../../../src/contract/index.ts";
import { DeliveryCard } from "../issue/delivery.tsx";
import { QuestionCard } from "../issue/question.tsx";
import { IssueRow } from "../issue/row.tsx";
import { startMenu } from "../issue/start.tsx";
import { useIssues, useRead } from "../lib/api.ts";
import { tr } from "../lib/i18n.ts";
import { PROJECT_STATES } from "../lib/names.ts";
import { Progress, sessionName, Time } from "../ui/bits.tsx";
import { IconButton } from "../ui/controls.tsx";
import { HealthIcon } from "../ui/icons.tsx";
import { ObjectIcon } from "../ui/object-icon.tsx";
import { showMenu } from "../ui/overlay.tsx";
import { Empty, Failed, PageHeader } from "../ui/page.tsx";

export function Home() {
  const { data, error } = useRead("overview", {});
  if (!data) return <Failed error={error} />;
  const { awaitingAnswer, pendingReview, unattended, stalled, blocked, projects } = data;
  const clear = ![awaitingAnswer, pendingReview, unattended, stalled].some((c) => c.count);
  return (
    <>
      <PageHeader title={<h1>{tr("等我处理", "Needs attention")}</h1>} />
      {clear && <Empty>{tr("没有等你处理的事", "Nothing needs your attention")}</Empty>}
      <Attention
        name={tr("等你答复", "Awaiting your answer")}
        count={awaitingAnswer}
        detail={(i) => <OpenQuestions issue={i} />}
      />
      <Attention
        name={tr("待验收", "Awaiting review")}
        count={pendingReview}
        detail={(i) => <PendingDelivery issue={i} />}
      />
      <Attention
        name={tr("未接手", "Unattended")}
        count={unattended}
        trailing={(issue) => (
          <>
            {issue.unattendedSince && (
              <span className="late">
                <Time at={issue.unattendedSince} />
              </span>
            )}
            <IconButton
              label={tr("复制开工指令", "Copy prompt")}
              onClick={(event) => void showMenu(startMenu(issue), event.currentTarget)}
            >
              <Clipboard />
            </IconButton>
          </>
        )}
      />
      <Attention
        name={tr("停滞", "Stalled")}
        count={stalled}
        trailing={(issue) =>
          issue.claim && <span className="muted">{sessionName(issue.claim.session)}</span>
        }
      />
      <Attention name={tr("被阻塞", "Blocked")} count={blocked} />
      <section>
        <h2 className="group">{tr("项目", "Projects")}</h2>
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
    .map((d) => (
      <DeliveryCard key={d.id} issue={issue} delivery={d} acceptance={data.acceptance} />
    ));
}

function ProjectRow({ item }: { item: ProjectOverview }) {
  const { project, blocked } = item;
  const q = JSON.stringify({
    filter: { all: [{ field: "blocked", op: "is", value: true }] },
  });
  return (
    <div className="row project-row">
      <ObjectIcon kind="project" of={project} />
      <Link href={`/project/${project.key}`} className="row-title">
        {project.name}
      </Link>
      <span className="muted truncate grow">{project.progress}</span>
      {blocked.count > 0 && (
        <Link className="late" href={`/project/${project.key}/issues?q=${encodeURIComponent(q)}`}>
          {tr(`阻塞 ${blocked.count}`, `${blocked.count} blocked`)}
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
