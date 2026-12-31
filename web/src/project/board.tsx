import { useState } from "react";
import { Link } from "wouter";
import type { Project } from "../../../src/contract/index.ts";
import { Ring } from "../ui/bits.tsx";
import { isTouch } from "../ui/hold.ts";
import { Cell, FieldButton, GroupTitle } from "./cells.tsx";
import { fieldKey, PROJECT_FIELDS, type ProjectField, setField } from "./fields.tsx";
import type { Group } from "./query.ts";

export function ProjectBoard({
  groups,
  groupBy,
  shown,
}: {
  groups: Group[];
  groupBy: ProjectField;
  shown: ReadonlySet<string>;
}) {
  const [dragging, setDragging] = useState<Project | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const details = (["identifier", "labels", "issues", "targetDate"] as const).filter((n) =>
    shown.has(n),
  );
  return (
    <div className="board">
      {groups.map((group) => (
        // biome-ignore lint/a11y/noStaticElementInteractions: 键盘用户在卡片上改同一属性
        <section
          key={group.key}
          className="column"
          {...(dragging && over === group.key && { "data-over": true })}
          onDragOver={(event) => {
            if (!dragging) return;
            if (fieldKey(dragging, groupBy) === group.key) return setOver(null);
            event.preventDefault();
            setOver(group.key);
          }}
          onDrop={(event) => {
            event.preventDefault();
            if (dragging) void setField(dragging, groupBy, group.key);
            setDragging(null);
          }}
        >
          <h2 className="group">
            <GroupTitle group={group} field={groupBy} />
          </h2>
          <div className="cards">
            {group.projects.map((project) => (
              <article
                key={project.id}
                className="card"
                data-project={project.key}
                draggable={!isTouch()}
                onDragStart={(event) => {
                  event.dataTransfer.effectAllowed = "move";
                  event.dataTransfer.setData("text/plain", project.key);
                  setDragging(project);
                  setOver(null);
                }}
                onDragEnd={() => setDragging(null)}
              >
                <div className="card-top">
                  <Link
                    href={`/project/${project.key}`}
                    draggable={false}
                    className="card-title grow"
                  >
                    {project.name}
                  </Link>
                  <span className="regroup">
                    <FieldButton project={project} field={groupBy} />
                  </span>
                </div>
                {shown.has("progress") && project.progress && (
                  <p className="muted">{project.progress}</p>
                )}
                <div className="card-bottom">
                  {(Object.keys(PROJECT_FIELDS) as ProjectField[])
                    .filter((field) => shown.has(field) && field !== groupBy)
                    .map((field) => (
                      <FieldButton key={field} project={project} field={field} />
                    ))}
                  <span className="grow" />
                  {details.map((name) =>
                    name === "issues" ? (
                      project.completion.total > 0 && (
                        <span key={name} className="chip sub-issues">
                          <Ring {...project.completion} />
                          {project.completion.done}/{project.completion.total}
                        </span>
                      )
                    ) : (
                      <Cell key={name} project={project} name={name} />
                    ),
                  )}
                </div>
              </article>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
