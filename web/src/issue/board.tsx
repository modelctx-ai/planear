import { Link } from "wouter";
import type { DisplayProperty, GroupBy, Issue } from "../../../src/contract/index.ts";
import { issuePath } from "../lib/paths.ts";
import { PhaseIcon } from "../ui/icons.tsx";
import type { useDrag } from "./drag.ts";
import { AddToGroup, GroupMark } from "./group.tsx";
import { classOf, type Picking, Property, pointerOf } from "./row.tsx";
import type { Section } from "./sections.ts";
import { Signals } from "./signals.tsx";

export function Board({
  sections,
  groupBy,
  project,
  shown,
  activeId,
  onActive,
  pickingOf,
  drag,
}: {
  sections: Section[];
  groupBy: GroupBy;
  project: string | undefined;
  shown: ReadonlySet<string>;
  activeId: string | undefined;
  onActive: (id: string) => void;
  pickingOf: (issue: Issue) => Picking;
  drag: ReturnType<typeof useDrag>;
}) {
  return (
    <div className="board">
      {sections.map((section) => {
        return (
          <section key={section.key} className="column" {...drag.group(section.key)}>
            <h2 className="group">
              <GroupMark section={section} groupBy={groupBy} />
              {section.name}
              <span className="count">{section.count}</span>
              <span className="grow" />
              <AddToGroup section={section} groupBy={groupBy} project={project} />
            </h2>
            <div className="cards">
              {section.items.map((issue) => (
                <article
                  key={issue.id}
                  className={classOf("card", issue, activeId, pickingOf(issue))}
                  data-issue={issue.identifier}
                  onPointerMove={() => onActive(issue.id)}
                  {...pointerOf(issue, pickingOf(issue))}
                  {...drag.item(issue, section.key)}
                >
                  <div className="card-top">
                    {shown.has("identifier") && <Property name="identifier" issue={issue} />}
                    <Signals issue={issue} />
                    <span className="grow" />
                    {shown.has("assignee") && <Property name="assignee" issue={issue} />}
                  </div>
                  <Link href={issuePath(issue)} draggable={false} className="card-title">
                    {shown.has("status") && groupBy.field !== "phase" && (
                      <PhaseIcon phase={issue.phase} title={issue.status.name} />
                    )}
                    {issue.title}
                  </Link>
                  <div className="card-bottom">
                    {CARD.filter((name) => shown.has(name)).map((name) => (
                      <Property key={name} name={name} issue={issue} />
                    ))}
                  </div>
                </article>
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}

const CARD: DisplayProperty[] = [
  "priority",
  "subIssues",
  "labels",
  "project",
  "milestone",
  "cycle",
  "dueDate",
  "claimant",
  "creator",
  "created",
];
