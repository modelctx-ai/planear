import { type Question, type QuestionAnswer, SignalError } from "../../contract/index.ts";
import { tr } from "../../contract/locale.ts";
import type { Db } from "../../db/open.ts";
import { required } from "../lookup.ts";
import type { Readers } from "./context.ts";
import { membersById, sessionsById } from "./member.ts";

/** 一次答复的文字：所选选项，加上另写的说明。 */
export const answerText = (
  { options }: Pick<Question, "options">,
  { option, text }: Pick<QuestionAnswer, "option" | "text">,
) => [option === null ? null : options[option], text].filter(Boolean).join(tr("：", ": "));

export async function loadQuestions(
  db: Db,
  by: { issueId: string } | { questionId: string },
): Promise<Question[]> {
  const rows = await db
    .selectFrom("question")
    .selectAll()
    .where((eb) =>
      "issueId" in by ? eb("issue_id", "=", by.issueId) : eb("id", "=", by.questionId),
    )
    .orderBy("seq")
    .execute();
  if (!rows.length) return [];
  const answers = await db
    .selectFrom("question_answer")
    .selectAll()
    .where(
      "question_id",
      "in",
      rows.map((q) => q.id),
    )
    .orderBy("version")
    .execute();
  const members = await membersById(db, [
    ...rows.map((q) => q.addressee_id),
    ...answers.map((a) => a.member_id),
  ]);
  const sessions = await sessionsById(
    db,
    rows.map((q) => q.session_id),
  );
  const byQuestion = Map.groupBy(answers, (a) => a.question_id);
  return rows.map((q) => ({
    id: q.id,
    issueId: q.issue_id,
    body: q.body,
    options: JSON.parse(q.options),
    recommended: q.recommended,
    blocking: q.blocking === 1,
    addressee: q.addressee_id ? required(members, q.addressee_id) : null,
    askedBy: required(sessions, q.session_id),
    state: q.state,
    answers: (byQuestion.get(q.id) ?? []).map((a) => ({
      version: a.version,
      option: a.option,
      text: a.text,
      by: required(members, a.member_id),
      at: a.created_at,
    })),
    createdAt: q.created_at,
  }));
}

export const questionReaders: Readers<"question.get"> = {
  "question.get": async ({ db }, args) => {
    const [question] = await loadQuestions(db, { questionId: args.question });
    if (!question)
      throw new SignalError("not_found", tr("提问不存在", "Question not found"), {
        ref: args.question,
      });
    return question;
  },
};
