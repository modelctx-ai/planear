import {
  checklistOf,
  invalidInput,
  linksIn,
  type OperationArgs,
  SignalError,
  withLink,
  withMark,
} from "../../contract/index.ts";
import { tr } from "../../contract/locale.ts";
import { findIssue } from "../refs.ts";
import type { Tx } from "../tx.ts";
import { commentOps, findComment } from "./comment.ts";
import { discussionOps } from "./discussion.ts";
import { documentOps } from "./document.ts";
import { issueOps } from "./issue.ts";
import { projectOps } from "./project.ts";
import { projectUpdateOps } from "./project-update.ts";
import { findReactionTarget } from "./reaction.ts";
import type { Handlers, Outcome } from "./shared/handlers.ts";

type Field = OperationArgs<"text.check">["field"];

interface Place {
  text: string;
  /** 用该对象自己的编辑操作写回，权限、旧文和联动因此都不变。 */
  save: (text: string) => Promise<Pick<Outcome<never>, "issueId">>;
}

const pick = <K extends Field>(field: Field, allowed: readonly K[]): K => {
  const found = allowed.find((name) => name === field);
  if (found) return found;
  const names = allowed.join(tr("、", ", "));
  throw invalidInput([{ path: "field", message: tr(`这里只有 ${names}`, `Only ${names} here`) }]);
};

async function findPlace(tx: Tx, ref: string, field: Field): Promise<Place> {
  const document = await tx.db
    .selectFrom("document")
    .select(["id", "body", "version"])
    .where("id", "=", ref)
    .executeTakeFirst();
  if (document) {
    const { id, body, version } = document;
    return {
      text: body,
      save: (text) => documentOps["document.update"](tx, { document: id, version, body: text }),
    };
  }
  const project = await tx.db
    .selectFrom("project")
    .select(["id", "version", "description", "goal", "progress"])
    .where((eb) => eb.or([eb("id", "=", ref), eb("key", "=", ref)]))
    .executeTakeFirst();
  if (project) {
    const { id, version } = project;
    const name = pick(field, ["description", "goal", "progress"]);
    return {
      text: project[name] ?? "",
      save: (text) => projectOps["project.update"](tx, { project: id, version, [name]: text }),
    };
  }

  const { kind, id } = await findReactionTarget(tx, ref);
  if (kind === "issue") {
    const { version, ...issue } = await findIssue(tx.db, id);
    const name = pick(field, ["description", "acceptance"]);
    return {
      text: issue[name],
      save: (text) => issueOps["issue.update"](tx, { issue: id, version, [name]: text }),
    };
  }
  if (kind === "discussion") {
    const { body, version } = await tx.db
      .selectFrom("discussion")
      .select(["body", "version"])
      .where("id", "=", id)
      .executeTakeFirstOrThrow();
    return {
      text: body,
      save: (text) =>
        discussionOps["discussion.update"](tx, { discussion: id, version, body: text }),
    };
  }
  if (kind === "project_update") {
    const { body } = await tx.db
      .selectFrom("project_update")
      .select("body")
      .where("id", "=", id)
      .executeTakeFirstOrThrow();
    return {
      text: body,
      save: (text) => projectUpdateOps["project_update.update"](tx, { update: id, body: text }),
    };
  }
  const { row } = await findComment(tx, id);
  return {
    text: row.body,
    save: (text) => commentOps["comment.update"](tx, { comment: id, body: text }),
  };
}

export const textOps: Handlers<"text.check" | "text.edit_link"> = {
  /** 在事务内按原文找到这一项再改，因此与他人同时做的修改互不覆盖。 */
  async "text.check"(tx, args) {
    const { text, save } = await findPlace(tx, args.target, args.field);
    const items = checklistOf(text);
    const item = items.find(({ text, nth }) => text === args.item && nth === args.nth);
    if (!item) {
      throw new SignalError(
        "not_found",
        tr("清单里没有这一项，可能已被修改", "This item is no longer in the checklist"),
        { ref: args.item },
      );
    }
    const others = items.filter((i) => i !== item && i.checked).length;
    const data = async () => ({ done: others + Number(args.checked), total: items.length });
    if (item.checked === args.checked) return { data };
    const { issueId } = await save(withMark(text, item, args.checked));
    return { ...(issueId && { issueId }), data };
  },

  /** 与勾选相同：按原文找到，在事务内只改这一处。 */
  async "text.edit_link"(tx, args) {
    const { text, save } = await findPlace(tx, args.target, args.field);
    const link = linksIn(text).find((l) => l.source === args.link && l.nth === args.nth);
    if (!link) {
      throw new SignalError(
        "not_found",
        tr("正文里没有这个链接，可能已被修改", "This link is no longer in the text"),
        { ref: args.link },
      );
    }
    const next = withLink(text, link, args);
    const now = linksIn(next).find(({ start }) => start === link.start);
    const data = async () => ({ link: args.url === null ? null : (now?.source ?? null) });
    if (next === text) return { data };
    const { issueId } = await save(next);
    return { ...(issueId && { issueId }), data };
  },
};
