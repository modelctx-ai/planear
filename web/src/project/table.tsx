import { Link } from "wouter";
import type { ProjectDisplay, ProjectProperty } from "../../../src/contract/index.ts";
import { tr } from "../lib/i18n.ts";
import { SortHeading, sortState } from "../ui/heading.tsx";
import { ObjectIcon } from "../ui/object-icon.tsx";
import { Cell, GroupTitle } from "./cells.tsx";
import type { ProjectField } from "./fields.tsx";
import { useProjectKeys } from "./keys.tsx";
import { type Group, PROPERTIES } from "./query.ts";

type Sorting = ProjectDisplay["sort"];
type SortField = NonNullable<Sorting>["field"];
const SORTED: Partial<Record<ProjectProperty, SortField>> = {
  priority: "priority",
  startDate: "startDate",
  targetDate: "targetDate",
  updated: "updatedAt",
  state: "completion",
};
const FALLING: SortField[] = ["priority", "updatedAt", "completion"];

export function ProjectTable({
  groups,
  groupBy,
  shown,
  sort,
  setSort,
}: {
  groups: Group[];
  groupBy: ProjectField | null;
  shown: ReadonlySet<string>;
  sort: Sorting;
  setSort: (sort: Sorting) => void;
}) {
  const { rowProps, box, bar } = useProjectKeys(groups.flatMap(({ projects }) => projects));
  const heading = (name: string, field: SortField | undefined) => (
    <SortHeading name={name} field={field} sort={sort} falling={FALLING} onChange={setSort} />
  );
  const columns = (Object.keys(PROPERTIES) as ProjectProperty[]).filter((name) => shown.has(name));
  return (
    <div className="table projects">
      <table>
        <thead>
          <tr>
            <th scope="col" aria-sort={sortState(sort, "name")}>
              {heading(tr("名称", "Name"), "name")}
            </th>
            {columns.map((name) => (
              <th
                key={name}
                scope="col"
                data-column={name}
                aria-sort={sortState(sort, SORTED[name])}
              >
                {heading(PROPERTIES[name], SORTED[name])}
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
              <tr key={project.id} {...rowProps(project)}>
                <td>
                  {box(project)}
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
      {bar}
    </div>
  );
}
