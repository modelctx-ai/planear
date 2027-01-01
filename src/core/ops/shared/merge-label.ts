import { type LabelRef, SignalError } from "../../../contract/index.ts";
import { tr } from "../../../contract/locale.ts";
import { loadIssueRefs } from "../../read/issue-ref.ts";
import { findIssue } from "../../refs.ts";
import type { Tx } from "../../tx.ts";
import { patchIssue, target } from "./issue.ts";

const swap = (ids: string[], gone: string[], into: string) =>
  [...new Set(ids.map((id) => (gone.includes(id) ? into : id)))].toSorted();

/** 单选组内，挂着被合并标签的任务或项目不能另有同组的标签。 */
async function requireNoClash(tx: Tx, gone: string[], into: LabelRef) {
  const { group } = into;
  if (!group?.exclusive) return;
  const rivals = tx.db
    .selectFrom("label")
    .select("id")
    .where("group_id", "=", group.id)
    .where("id", "not in", [...gone, into.id]);
  const issues = await tx.db
    .selectFrom("issue_label")
    .select("issue_id as id")
    .distinct()
    .where("label_id", "in", gone)
    .where("issue_id", "in", (eb) =>
      eb.selectFrom("issue_label").select("issue_id").where("label_id", "in", rivals),
    )
    .execute();
  const projects = await tx.db
    .selectFrom("project_label")
    .innerJoin("project", "project.id", "project_label.project_id")
    .select("project.key")
    .distinct()
    .where("label_id", "in", gone)
    .where("project_id", "in", (eb) =>
      eb.selectFrom("project_label").select("project_id").where("label_id", "in", rivals),
    )
    .execute();
  if (!issues.length && !projects.length) return;
  const refs = await loadIssueRefs(
    tx.db,
    issues.map(({ id }) => id),
  );
  throw new SignalError(
    "invalid_input",
    tr(
      `「${group.name}」只能选一个标签，有任务或项目会同时挂两个`,
      `Only one label from “${group.name}” can be applied, and some issues or projects would have two`,
    ),
    { refs: [...projects.map(({ key }) => key), ...refs.map(({ identifier }) => identifier)] },
  );
}

/** 把用到 gone 的地方都换成 into，删除 gone。返回改动的任务数。 */
export async function mergeLabels(tx: Tx, gone: LabelRef[], into: LabelRef): Promise<number> {
  const ids = gone.map(({ id }) => id);
  await requireNoClash(tx, ids, into);

  const labelled = await tx.db
    .selectFrom("issue_label")
    .select("issue_id")
    .distinct()
    .where("label_id", "in", ids)
    .execute();
  for (const { issue_id } of labelled) {
    const issue = await findIssue(tx.db, issue_id);
    const own = tx.db.selectFrom("issue_label").select("label_id").where("issue_id", "=", issue.id);
    const before = (await own.execute()).map(({ label_id }) => label_id).toSorted();
    const after = swap(before, ids, into.id);
    await tx.db.deleteFrom("issue_label").where("issue_id", "=", issue.id).execute();
    await tx.db
      .insertInto("issue_label")
      .values(after.map((label_id) => ({ issue_id: issue.id, label_id })))
      .execute();
    const changes = await patchIssue(tx, issue, {}, { labels: [before, after] });
    await tx.emit("issue.updated", target(issue), { changes });
  }

  const projects = await tx.db
    .selectFrom("project_label")
    .innerJoin("project", "project.id", "project_label.project_id")
    .select(["project.id", "project.version"])
    .distinct()
    .where("label_id", "in", ids)
    .execute();
  for (const { id, version } of projects) {
    const own = tx.db.selectFrom("project_label").select("label_id").where("project_id", "=", id);
    const before = (await own.execute()).map(({ label_id }) => label_id).toSorted();
    const after = swap(before, ids, into.id);
    await tx.db.deleteFrom("project_label").where("project_id", "=", id).execute();
    await tx.db
      .insertInto("project_label")
      .values(after.map((label_id) => ({ project_id: id, label_id })))
      .execute();
    await tx.db
      .updateTable("project")
      .set({ version: version + 1, updated_at: tx.at })
      .where("id", "=", id)
      .execute();
    await tx.emit("project.updated", { projectId: id }, { changes: { labels: [before, after] } });
  }

  for (const table of ["issue_template", "recurrence"] as const) {
    for (const { id, labels } of await tx.db.selectFrom(table).select(["id", "labels"]).execute()) {
      const before: string[] = JSON.parse(labels);
      if (!before.some((label) => ids.includes(label))) continue;
      const after = JSON.stringify(swap(before, ids, into.id));
      await tx.db.updateTable(table).set({ labels: after }).where("id", "=", id).execute();
    }
  }
  // 条件和草稿里只有 ID，各处写法不同，整体替换。
  const replaced = (json: string) =>
    ids.reduce((text, id) => text.replaceAll(`"${id}"`, `"${into.id}"`), json);
  const views = await tx.db
    .selectFrom("saved_view")
    .select(["id", "filter", "version", "query_version"])
    .execute();
  for (const view of views) {
    const filter = replaced(view.filter);
    if (filter === view.filter) continue;
    await tx.db
      .updateTable("saved_view")
      .set({ filter, version: view.version + 1, query_version: view.query_version + 1 })
      .where("id", "=", view.id)
      .execute();
  }
  const projectViews = await tx.db
    .selectFrom("project_view")
    .select(["id", "filter", "version"])
    .execute();
  for (const view of projectViews) {
    const filter = replaced(view.filter);
    if (filter === view.filter) continue;
    await tx.db
      .updateTable("project_view")
      .set({ filter, version: view.version + 1 })
      .where("id", "=", view.id)
      .execute();
  }
  for (const draft of await tx.db.selectFrom("draft").select(["id", "fields"]).execute()) {
    const fields = replaced(draft.fields);
    if (fields === draft.fields) continue;
    await tx.db.updateTable("draft").set({ fields }).where("id", "=", draft.id).execute();
  }
  await tx.db.deleteFrom("label").where("id", "in", ids).execute();
  return labelled.length;
}
