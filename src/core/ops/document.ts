import { SignalError } from "../../contract/index.ts";
import { tr } from "../../contract/locale.ts";
import { findDocument, findDraft, loadDocument, loadDrafts } from "../documents/readers.ts";
import { publish } from "../exchange/publish.ts";
import { findDiscussion } from "../exchange/readers.ts";
import { findIssue, findProject } from "../refs.ts";
import { newId, type Row, type Tx } from "../tx.ts";
import { type Handlers, keepRevision } from "./shared.ts";

const documentOutcome = (tx: Tx, id: string) => ({
  data: async () => ({ document: await loadDocument(tx.db, id) }),
});

const emit = (
  tx: Tx,
  document: Row<"document">,
  action: "created" | "edited" | "archived" | "restored",
) =>
  tx.emit(
    "document.updated",
    { projectId: document.project_id },
    { documentId: document.id, title: document.title, action },
  );

async function setArchived(tx: Tx, id: string, archived: boolean) {
  const document = await findDocument(tx.db, id);
  if ((document.archived_at !== null) !== archived) {
    await tx.db
      .updateTable("document")
      .set({ archived_at: archived ? tx.at : null, version: document.version + 1 })
      .where("id", "=", id)
      .execute();
    await emit(tx, document, archived ? "archived" : "restored");
  }
  return documentOutcome(tx, id);
}

export const documentOps: Handlers<
  | "document.create"
  | "document.update"
  | "document.archive"
  | "document.restore"
  | "draft.save"
  | "draft.delete"
> = {
  async "document.create"(tx, args) {
    const project = args.project ? await findProject(tx.db, args.project) : null;
    const id = newId("doc");
    const document = await tx.db
      .insertInto("document")
      .values({
        id,
        project_id: project?.id ?? null,
        title: args.title,
        body: args.body,
        session_id: tx.session.id,
        edited_by: tx.session.id,
        version: 1,
        created_at: tx.at,
        updated_at: tx.at,
        archived_at: null,
      })
      .returningAll()
      .executeTakeFirstOrThrow();
    const seq = await emit(tx, document, "created");
    await publish(tx, { source: { kind: "document", id, document }, after: [args.body], seq });
    return documentOutcome(tx, id);
  },

  async "document.update"(tx, args) {
    const document = await findDocument(tx.db, args.document);
    if (document.archived_at)
      throw new SignalError(
        "not_allowed",
        tr("文档已归档，请先恢复", "The document is archived. Restore it first"),
      );
    if (document.version !== args.version) {
      throw new SignalError(
        "version_conflict",
        tr("文档已被修改", "The document has been changed"),
        {
          version: document.version,
          current: await loadDocument(tx.db, document.id),
        },
      );
    }
    const title = args.title ?? document.title;
    const body = args.body ?? document.body;
    const projectId =
      args.project === undefined
        ? document.project_id
        : args.project && (await findProject(tx.db, args.project)).id;
    const rewritten = title !== document.title || body !== document.body;
    if (!rewritten && projectId === document.project_id) return documentOutcome(tx, document.id);
    if (rewritten) await keepRevision(tx, document.id, document.title, document.body);
    const updated = await tx.db
      .updateTable("document")
      .set({
        title,
        body,
        project_id: projectId,
        edited_by: tx.session.id,
        version: document.version + 1,
        updated_at: tx.at,
      })
      .where("id", "=", document.id)
      .returningAll()
      .executeTakeFirstOrThrow();
    const seq = await emit(tx, updated, "edited");
    await publish(tx, {
      source: { kind: "document", id: document.id, document: updated },
      before: [document.body],
      after: [body],
      seq,
    });
    return documentOutcome(tx, document.id);
  },

  "document.archive": (tx, args) => setArchived(tx, args.document, true),
  "document.restore": (tx, args) => setArchived(tx, args.document, false),

  async "draft.save"(tx, args) {
    const project = args.project ? await findProject(tx.db, args.project) : null;
    const target = args.issue
      ? await findIssue(tx.db, args.issue)
      : args.discussion
        ? await findDiscussion(tx.db, args.discussion)
        : null;
    // 对同一对象只留一份，再次保存即更新它。
    const existing = args.draft
      ? await findDraft(tx.db, tx.member.id, args.draft)
      : target &&
        (await tx.db
          .selectFrom("draft")
          .selectAll()
          .where("member_id", "=", tx.member.id)
          .where("target_id", "=", target.id)
          .executeTakeFirst());
    if (existing && (existing.kind !== args.kind || existing.target_id !== (target?.id ?? null))) {
      throw new SignalError(
        "invalid_input",
        tr("不能改变草稿的类型或对象", "The kind or target of a draft cannot be changed"),
      );
    }
    const id = existing?.id ?? newId("drf");
    const content = {
      project_id: project?.id ?? null,
      title: args.title,
      body: args.body,
      fields: JSON.stringify(args.fields),
      updated_at: tx.at,
    };
    if (existing) await tx.db.updateTable("draft").set(content).where("id", "=", id).execute();
    else {
      await tx.db
        .insertInto("draft")
        .values({
          id,
          member_id: tx.member.id,
          kind: args.kind,
          target_id: target?.id ?? null,
          ...content,
        })
        .execute();
    }
    return {
      data: async () => {
        const [draft] = await loadDrafts(tx.db, tx.member.id, { id });
        if (!draft) throw new Error(tr(`草稿不存在：${id}`, `Draft not found: ${id}`));
        return { draft };
      },
    };
  },

  async "draft.delete"(tx, args) {
    const { id } = await findDraft(tx.db, tx.member.id, args.draft);
    await tx.db.deleteFrom("draft").where("id", "=", id).execute();
    return { data: async () => ({ id }) };
  },
};
