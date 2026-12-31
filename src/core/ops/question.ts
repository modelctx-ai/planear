import { SignalError } from "../../contract/index.ts";
import { tr } from "../../contract/locale.ts";
import { publish, type ReplyTo } from "../exchange/publish.ts";
import { loadComments, loadIssue, loadQuestions } from "../read.ts";
import { findActiveMember, findIssue, type IssueRow } from "../refs.ts";
import { newId, type Row, type Tx } from "../tx.ts";
import { reopenThread } from "./comment.ts";
import { type Handlers, requirePhase, spendDraft, target, touch, UNFINISHED } from "./shared.ts";

const questionOutcome = (tx: Tx, issue: IssueRow, id: string) => ({
  issueId: issue.id,
  data: async () => {
    const [question] = await loadQuestions(tx.db, { questionId: id });
    if (!question) throw new Error(`提问不存在：${id}`);
    return { question, issue: await loadIssue(tx.db, issue.id, tx.now) };
  },
});

async function findQuestion(tx: Tx, id: string): Promise<Row<"question">> {
  const question = await tx.db
    .selectFrom("question")
    .selectAll()
    .where("id", "=", id)
    .executeTakeFirst();
  if (!question)
    throw new SignalError("not_found", tr("提问不存在", "Question not found"), { ref: id });
  return question;
}

export const questionOps: Handlers<
  "question.ask" | "question.answer" | "question.withdraw" | "comment.create"
> = {
  async "question.ask"(tx, args) {
    const issue = await findIssue(tx.db, args.issue);
    requirePhase(
      issue,
      UNFINISHED,
      tr("任务已结束，不能再提问", "The issue is closed, so no more questions can be asked"),
    );
    let addresseeId: string | null = null;
    if (args.addressee) {
      const addressee = await findActiveMember(tx.db, args.addressee, tx.member);
      if (addressee.kind !== "human") {
        throw new SignalError(
          "invalid_input",
          tr("答复对象须为人", "The addressee must be a human"),
          { refs: [addressee.handle] },
        );
      }
      addresseeId = addressee.id;
    } else {
      const lead = await tx.db
        .selectFrom("project")
        .innerJoin("member", "member.id", "project.lead_id")
        .select("member.id")
        .where("project.id", "=", issue.project_id)
        .where("member.kind", "=", "human")
        .executeTakeFirst();
      addresseeId = lead?.id ?? null;
    }
    const id = newId("qst");
    const seq = await tx.emit("question.opened", target(issue), {
      questionId: id,
      blocking: args.blocking,
      addresseeId,
    });
    await tx.db
      .insertInto("question")
      .values({
        id,
        issue_id: issue.id,
        session_id: tx.session.id,
        body: args.body,
        options: JSON.stringify(args.options),
        recommended: args.recommended ?? null,
        blocking: args.blocking ? 1 : 0,
        addressee_id: addresseeId,
        state: "open",
        seq,
        created_at: tx.at,
      })
      .execute();
    await touch(tx, issue);
    await publish(tx, {
      source: { kind: "question", id, issue },
      after: [args.body],
      seq,
      question: { addresseeId },
    });
    return questionOutcome(tx, issue, id);
  },

  async "question.answer"(tx, args) {
    tx.requireHuman(tr("只有人能答复提问", "Only a human can answer a question"));
    const question = await findQuestion(tx, args.question);
    if (question.state === "withdrawn") {
      throw new SignalError(
        "question_closed",
        tr("提问已撤回", "The question has been withdrawn"),
        { state: question.state },
      );
    }
    const options: string[] = JSON.parse(question.options);
    if (args.option !== undefined && args.option >= options.length) {
      throw new SignalError(
        "invalid_input",
        tr("所选选项不存在", "The chosen option does not exist"),
        { candidates: options },
      );
    }
    const issue = await findIssue(tx.db, question.issue_id);
    const last = await tx.db
      .selectFrom("question_answer")
      .select((eb) => eb.fn.max("version").as("version"))
      .where("question_id", "=", question.id)
      .executeTakeFirst();
    const answer = {
      version: Number(last?.version ?? 0) + 1,
      option: args.option ?? null,
      text: args.text ?? null,
    };
    await tx.db
      .insertInto("question_answer")
      .values({
        ...answer,
        question_id: question.id,
        member_id: tx.member.id,
        created_at: tx.at,
      })
      .execute();
    await tx.db
      .updateTable("question")
      .set({ state: "answered" })
      .where("id", "=", question.id)
      .execute();
    await tx.emit("question.answered", target(issue), {
      questionId: question.id,
      blocking: question.blocking === 1,
      ...answer,
    });
    await touch(tx, issue);
    return questionOutcome(tx, issue, question.id);
  },

  async "question.withdraw"(tx, args) {
    const question = await findQuestion(tx, args.question);
    if (question.state !== "open") {
      const message =
        question.state === "answered"
          ? tr("提问已答复，不能撤回", "The question has been answered and cannot be withdrawn")
          : tr("提问已撤回", "The question has been withdrawn");
      throw new SignalError("question_closed", message, { state: question.state });
    }
    const asker = await tx.db
      .selectFrom("session")
      .select("member_id")
      .where("id", "=", question.session_id)
      .executeTakeFirstOrThrow();
    if (asker.member_id !== tx.member.id)
      tx.requireHuman(
        tr("只有提问成员或人能撤回", "Only the member who asked or a human can withdraw this"),
      );
    const issue = await findIssue(tx.db, question.issue_id);
    await tx.db
      .updateTable("question")
      .set({ state: "withdrawn" })
      .where("id", "=", question.id)
      .execute();
    await tx.emit("question.withdrawn", target(issue), {
      questionId: question.id,
      blocking: question.blocking === 1,
    });
    await touch(tx, issue);
    return questionOutcome(tx, issue, question.id);
  },

  async "comment.create"(tx, args) {
    const issue = await findIssue(tx.db, args.issue);
    await spendDraft(tx, args.draft);
    let replyTo: ReplyTo | null = null;
    if (args.parent) {
      const parent = await tx.db
        .selectFrom("comment")
        .innerJoin("session", "session.id", "comment.session_id")
        .select(["comment.id", "comment.issue_id", "comment.deleted_at", "session.member_id"])
        .where("comment.id", "=", args.parent)
        .executeTakeFirst();
      if (parent?.issue_id !== issue.id) {
        throw new SignalError(
          "not_found",
          tr("被回复的评论不存在", "The comment being replied to does not exist"),
          { ref: args.parent },
        );
      }
      if (!parent.deleted_at) replyTo = { commentId: parent.id, memberId: parent.member_id };
    }
    const id = newId("cmm");
    const parentId = args.parent ?? null;
    const seq = await tx.emit("comment.created", target(issue), { commentId: id, parentId });
    await tx.db
      .insertInto("comment")
      .values({
        id,
        issue_id: issue.id,
        parent_id: parentId,
        session_id: tx.session.id,
        body: args.body,
        seq,
        created_at: tx.at,
      })
      .execute();
    if (parentId) await reopenThread(tx, "comment", parentId);
    await touch(tx, issue);
    await publish(tx, {
      source: { kind: "comment", id, issue },
      after: [args.body],
      seq,
      replyTo,
      notifyFollowers: true,
    });
    return {
      issueId: issue.id,
      data: async () => {
        const [comment] = await loadComments(tx.db, { commentIds: [id] });
        if (!comment) throw new Error(`评论不存在：${id}`);
        return { comment, issue: await loadIssue(tx.db, issue.id, tx.now) };
      },
    };
  },
};
