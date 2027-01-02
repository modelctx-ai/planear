import { SignalError } from "../../contract/index.ts";
import { tr } from "../../contract/locale.ts";
import { findDocument, loadDocument } from "../read/document.ts";
import { findProject } from "../refs.ts";
import { newId, type Row, type Tx } from "../tx.ts";
import { requirePresentProject } from "./shared/archive.ts";
import type { Handlers } from "./shared/handlers.ts";
import { publish } from "./shared/publish.ts";
import { keepRevision } from "./shared/text.ts";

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
  if (!archived && document.project_id)
    requirePresentProject(await findProject(tx.db, document.project_id));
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
  "document.create" | "document.update" | "document.archive" | "document.restore"
> = {
  async "document.create"(tx, args) {
    const project = args.project ? await findProject(tx.db, args.project) : null;
    if (project) requirePresentProject(project);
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
    const project = args.project ? await findProject(tx.db, args.project) : null;
    if (project) requirePresentProject(project);
    const projectId = args.project === undefined ? document.project_id : (project?.id ?? null);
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
};
