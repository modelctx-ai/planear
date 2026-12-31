import { CircleCheck, Clipboard } from "lucide-react";
import { Link } from "wouter";
import type { Issue, ProjectOverview } from "../../../src/contract/index.ts";
import { startMenu } from "../issue/start.tsx";
import { useRead } from "../lib/api.ts";
import { tr } from "../lib/i18n.ts";
import { PROJECT_STATES } from "../lib/names.ts";
import { Progress, sessionName, Time } from "../ui/bits.tsx";
import { IconButton } from "../ui/controls.tsx";
import { HealthIcon } from "../ui/icons.tsx";
import { ObjectIcon } from "../ui/object-icon.tsx";
import { showMenu } from "../ui/overlay.tsx";
import { Empty, Loading, PageHeader } from "../ui/page.tsx";
import { Attention, OpenQuestions, PendingDelivery } from "./attention.tsx";

export function Home() {
  const { data, error } = useRead("overview", {});
  if (!data) return <Loading error={error} page />;
  const { awaitingAnswer, pendingReview, unattended, stalled, blocked, projects } = data;
  const clear = ![awaitingAnswer, pendingReview, unattended, stalled].some((c) => c.count);
  return (
    <>
      <PageHeader title={<h1>{tr("等我处理", "Needs attention")}</h1>} />
      {clear && (
        <Empty icon={<CircleCheck />}>
          {tr("没有等你处理的事", "Nothing needs your attention")}
        </Empty>
      )}
      <Attention
        groups={[
          {
            name: tr("等你答复", "Awaiting your answer"),
            count: awaitingAnswer,
            detail: (issue, active) => <OpenQuestions issue={issue} active={active} />,
          },
          {
            name: tr("待验收", "Awaiting review"),
            count: pendingReview,
            detail: (issue, active) => <PendingDelivery issue={issue} active={active} />,
          },
          { name: tr("未接手", "Unattended"), count: unattended, trailing: startOf },
          {
            name: tr("停滞", "Stalled"),
            count: stalled,
            trailing: ({ claim }) =>
              claim && <span className="muted">{sessionName(claim.session)}</span>,
          },
          { name: tr("被阻塞", "Blocked"), count: blocked },
        ]}
      />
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

const startOf = (issue: Issue) => (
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
);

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
