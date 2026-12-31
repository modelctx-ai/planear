import { ArrowDown, ArrowUp } from "lucide-react";
import { Link } from "wouter";
import type { ProjectDisplay, ProjectProperty } from "../../../src/contract/index.ts";
import { tr } from "../lib/i18n.ts";
import { ObjectIcon } from "../ui/object-icon.tsx";
import { pointOf } from "../ui/overlay.tsx";
import { Cell, GroupTitle } from "./cells.tsx";
import type { ProjectField } from "./fields.tsx";
import { openProjectMenu, useProjectKeys } from "./keys.tsx";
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
/** 第一次点时从大到小、从近到远的。 */
const FALLING: SortField[] = ["priority", "updatedAt", "completion"];
const OPPOSITE = { asc: "desc", desc: "asc" } as const;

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
  const { active, activate } = useProjectKeys(groups.flatMap(({ projects }) => projects));
  /** 点一下排序，再点反向，第三次恢复默认次序。 */
  const heading = (name: string, field: SortField | undefined) => {
    if (!field) return name;
    const first = FALLING.includes(field) ? "desc" : "asc";
    const own = sort?.field === field ? sort.direction : null;
    const next = own === null ? first : own === first ? OPPOSITE[first] : null;
    return (
      <button
        type="button"
        className="bare"
        onClick={() => setSort(next && { field, direction: next })}
      >
        {name}
        {own === "asc" && <ArrowUp />}
        {own === "desc" && <ArrowDown />}
      </button>
    );
  };
  const order = (field: SortField | undefined) =>
    field && sort?.field === field
      ? sort.direction === "asc"
        ? "ascending"
        : "descending"
      : undefined;
  const columns = (Object.keys(PROPERTIES) as ProjectProperty[]).filter((name) => shown.has(name));
  return (
    <div className="table projects">
      <table>
        <thead>
          <tr>
            <th scope="col" aria-sort={order("name")}>
              {heading(tr("名称", "Name"), "name")}
            </th>
            {columns.map((name) => (
              <th key={name} scope="col" data-column={name} aria-sort={order(SORTED[name])}>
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
              <tr
                key={project.id}
                data-project={project.key}
                className={project.id === active ? "active" : undefined}
                onPointerMove={() => activate(project.id)}
                onContextMenu={(event) => {
                  if (event.shiftKey) return;
                  event.preventDefault();
                  void openProjectMenu(project, pointOf(event));
                }}
              >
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
