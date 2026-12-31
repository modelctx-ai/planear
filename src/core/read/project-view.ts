import {
  type Project,
  ProjectDisplay,
  type ProjectFilter,
  ProjectFilter as ProjectFilterSchema,
  type ProjectView,
  SignalError,
} from "../../contract/index.ts";
import { tr } from "../../contract/locale.ts";
import type { Db } from "../../db/open.ts";
import { findMember, findTeam } from "../refs.ts";
import type { Row } from "../tx.ts";
import type { Readers } from "./context.ts";
import { membersById } from "./member.ts";

const NONE = "none";

/** 引用换成稳定 ID，保留 "me" 和 "none"。 */
export async function resolveProjectFilter(
  db: Db,
  filter: ProjectFilter,
  me: Row<"member">,
): Promise<ProjectFilter> {
  const each = async (values: string[], resolve: (value: string) => Promise<string>) => {
    const ids = new Set<string>();
    for (const value of values) ids.add(value === NONE ? NONE : await resolve(value));
    return [...ids];
  };
  return {
    ...filter,
    lead: await each(filter.lead, async (ref) =>
      ref === "me" ? "me" : (await findMember(db, ref, me)).id,
    ),
    team: await each(filter.team, async (ref) => (await findTeam(db, ref)).id),
    label: await each(filter.label, async (id) => {
      const row = await db.selectFrom("label").select("id").where("id", "=", id).executeTakeFirst();
      if (!row)
        throw new SignalError("not_found", tr("标签不存在", "Label not found"), { ref: id });
      return row.id;
    }),
  };
}

/** 条件须已解析。 */
export function matchesProject(project: Project, filter: ProjectFilter, meId: string): boolean {
  const has = (wanted: string[], actual: string[]) =>
    !wanted.length || (actual.length ? actual : [NONE]).some((value) => wanted.includes(value));
  const lead = filter.lead.map((ref) => (ref === "me" ? meId : ref));
  return (
    has(filter.state, [project.state]) &&
    has(filter.health, project.health ? [project.health] : []) &&
    has(filter.priority, [project.priority]) &&
    has(lead, project.lead ? [project.lead.id] : []) &&
    has(filter.team, project.team ? [project.team.id] : []) &&
    has(
      filter.label,
      project.labels.map((label) => label.id),
    )
  );
}

/** 他人的个人视图为 not_found。 */
export async function readProjectView(
  db: Db,
  id: string,
  memberId: string,
): Promise<Row<"project_view">> {
  const row = await db
    .selectFrom("project_view")
    .selectAll()
    .where("id", "=", id)
    .executeTakeFirst();
  if (!row || (row.visibility === "private" && row.owner_id !== memberId)) {
    throw new SignalError("not_found", tr("项目视图不存在", "Project view not found"), { ref: id });
  }
  return row;
}

export const filterOf = (row: Row<"project_view">): ProjectFilter =>
  ProjectFilterSchema.parse(JSON.parse(row.filter));

/** memberId 能看到的项目视图。 */
export async function loadProjectViews(db: Db, memberId: string): Promise<ProjectView[]> {
  const rows = await db
    .selectFrom("project_view")
    .selectAll()
    .where((eb) => eb.or([eb("visibility", "=", "shared"), eb("owner_id", "=", memberId)]))
    .orderBy("created_at")
    .orderBy("id")
    .execute();
  const owners = await membersById(
    db,
    rows.map((row) => row.owner_id),
  );
  const favorites = await db
    .selectFrom("project_view_favorite")
    .select("view_id")
    .where("member_id", "=", memberId)
    .execute();
  return rows.flatMap((row) => {
    const owner = owners.get(row.owner_id);
    if (!owner) return [];
    return {
      id: row.id,
      name: row.name,
      visibility: row.visibility,
      owner,
      filter: filterOf(row),
      display: ProjectDisplay.parse(JSON.parse(row.display)),
      favorite: favorites.some((f) => f.view_id === row.id),
      version: row.version,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  });
}

export const projectViewReaders: Readers<"project_view.list"> = {
  "project_view.list": ({ db, me }) => loadProjectViews(db, me.id),
};
