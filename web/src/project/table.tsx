import { Link } from "wouter";
import type { ProjectProperty } from "../../../src/contract/index.ts";
import { tr } from "../lib/i18n.ts";
import { ObjectIcon } from "../ui/object-icon.tsx";
import { Cell, GroupTitle } from "./cells.tsx";
import type { ProjectField } from "./fields.tsx";
import { type Group, PROPERTIES } from "./query.ts";

export function ProjectTable({
  groups,
  groupBy,
  shown,
}: {
  groups: Group[];
  groupBy: ProjectField | null;
  shown: ReadonlySet<string>;
}) {
  const columns = (Object.keys(PROPERTIES) as ProjectProperty[]).filter((name) => shown.has(name));
  return (
    <div className="table projects">
      <table>
        <thead>
          <tr>
            <th scope="col">{tr("名称", "Name")}</th>
            {columns.map((name) => (
              <th key={name} scope="col" data-column={name}>
                {PROPERTIES[name]}
              </th>
            ))}
          </tr>
        </thead>
        {groups.map((group) => (
          <tbody key={group.key}>
            {groupBy && (
              <tr className="group-row">
                <th colSpan={columns.length + 1} scope="rowgroup">
                  <span className="group">
                    <GroupTitle group={group} field={groupBy} />
                  </span>
                </th>
              </tr>
            )}
            {group.projects.map((project) => (
              <tr key={project.id} data-project={project.key}>
                <td>
                  <div className="project-name">
                    <ObjectIcon kind="project" of={project} />
                    <span>
                      <Link href={`/project/${project.key}`} className="truncate cell-title">
                        {project.name}
                      </Link>
                      {project.progress && (
                        <span className="truncate cell-title muted">{project.progress}</span>
                      )}
                    </span>
                  </div>
                </td>
                {columns.map((name) => (
                  <td key={name} data-column={name}>
                    <Cell project={project} name={name} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        ))}
      </table>
    </div>
  );
}
