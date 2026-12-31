import type { Filter, View, ViewProblem, Workspace } from "../../contract/index.ts";
import { SignalError, ViewDisplay } from "../../contract/index.ts";
import { tr } from "../../contract/locale.ts";
import type { Db } from "../../db/open.ts";
import type { Database } from "../../db/schema.ts";
import { conditions, resolveFilter } from "../filter/index.ts";
import { membersById } from "../read.ts";

export interface SavedView {
  id: string;
  name: string;
  visibility: View["visibility"];
  ownerId: string | null;
  projects: string[];
  /** 不含项目范围的条件，用于展示和编辑。 */
  ownFilter: Filter;
  /** 项目范围与条件合并后的完整筛选，可直接传给 compileFilter。 */
  filter: Filter;
  display: ViewDisplay;
  queryVersion: number;
  version: number;
  createdAt: string;
  updatedAt: string;
}

/** 内置视图不能改名，按语言显示。 */
const BUILT_IN_NAMES: Record<string, () => string> = {
  claimable: () => tr("可领取", "Claimable"),
  unattended: () => tr("未接手", "Unattended"),
  "awaiting-answer": () => tr("等你答复", "Awaiting your answer"),
  "pending-review": () => tr("待验收", "Awaiting review"),
  stalled: () => tr("停滞", "Stalled"),
  "blocked-high": () => tr("高优阻塞", "High-priority blocked"),
};

function toSavedView(row: Database["saved_view"]): SavedView {
  const projects: string[] = JSON.parse(row.projects);
  const ownFilter: Filter = JSON.parse(row.filter);
  return {
    id: row.id,
    name: BUILT_IN_NAMES[row.id]?.() ?? row.name,
    visibility: row.visibility,
    ownerId: row.owner_id,
    projects,
    ownFilter,
    filter: projects.length
      ? { all: [{ field: "project", op: "in", values: projects }, ownFilter] }
      : ownFilter,
    // 旧视图缺少后来增加的选项，由契约补上默认值。
    display: ViewDisplay.parse(JSON.parse(row.display)),
    queryVersion: row.query_version,
    version: row.version,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** 不校验可见性，供后台使用。已删除时为空。 */
export async function findView(db: Db, id: string): Promise<SavedView | undefined> {
  const row = await db
    .selectFrom("saved_view")
    .selectAll()
    .where("id", "=", id)
    .where("deleted_at", "is", null)
    .executeTakeFirst();
  return row && toSavedView(row);
}

/** 已删除的视图和他人的个人视图都是 not_found。 */
export async function readView(db: Db, id: string, memberId: string): Promise<SavedView> {
  const view = await findView(db, id);
  if (!view || (view.visibility === "private" && view.ownerId !== memberId)) {
    throw new SignalError("not_found", tr("视图不存在", "View not found"), { ref: id });
  }
  return view;
}

/** 需要维护者处理的问题：引用失效，或用到已停用的标签。 */
async function viewProblems(db: Db, view: SavedView): Promise<ViewProblem[]> {
  try {
    await resolveFilter(db, view.ownFilter);
  } catch (error) {
    if (!(error instanceof SignalError)) throw error;
    return [{ kind: "invalid", message: error.message, path: String(error.facts.path) }];
  }
  const problems: ViewProblem[] = [];
  for (const [path, condition] of conditions(view.ownFilter)) {
    if (condition.field !== "label" || !("values" in condition)) continue;
    const disabled = await db
      .selectFrom("label")
      .select("name")
      .where("id", "in", condition.values)
      .where("disabled", "=", 1)
      .execute();
    for (const { name } of disabled) {
      problems.push({
        kind: "disabled_label",
        message: tr(`标签已停用：${name}`, `Label is disabled: ${name}`),
        path,
      });
    }
  }
  return problems;
}

export async function allViews(db: Db): Promise<SavedView[]> {
  const rows = await db
    .selectFrom("saved_view")
    .selectAll()
    .where("deleted_at", "is", null)
    .orderBy("created_at")
    .orderBy("id")
    .execute();
  return rows.map(toSavedView);
}

/** 按给定顺序补齐创建者、收藏和待处理问题。 */
export async function loadViews(db: Db, views: SavedView[], memberId: string): Promise<View[]> {
  const owners = await membersById(
    db,
    views.map((view) => view.ownerId),
  );
  const favorites = await db
    .selectFrom("view_favorite")
    .select("view_id")
    .where("member_id", "=", memberId)
    .execute();
  const favorite = new Set(favorites.map((f) => f.view_id));
  const loaded: View[] = [];
  for (const { ownerId, ownFilter, ...view } of views) {
    loaded.push({
      ...view,
      filter: ownFilter,
      owner: owners.get(ownerId ?? "") ?? null,
      favorite: favorite.has(view.id),
      problems: await viewProblems(db, { ...view, ownerId, ownFilter }),
    });
  }
  return loaded;
}

export async function readWorkspace(db: Db): Promise<Workspace> {
  const row = await db.selectFrom("workspace").selectAll().executeTakeFirstOrThrow();
  return { name: row.name, timeZone: row.time_zone };
}
