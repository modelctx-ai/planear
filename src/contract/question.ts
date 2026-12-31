import { z } from "zod";
import { type Definition, define, IssueKey, MemberKey, text } from "./define.ts";
import { tr } from "./locale.ts";
import { Issue, Question } from "./types.ts";

const QuestionKey = text.describe(tr("提问 ID", "Question ID"));
const QuestionResult = z.object({ question: Question, issue: Issue });

export const questionOperations = {
  "question.ask": define(
    tr("提出需要人拍板的问题", "Ask a question that needs a human decision"),
    z
      .object({
        issue: IssueKey,
        body: text,
        options: z
          .array(text)
          .max(4)
          .default([])
          .describe(tr("为空，或 2–4 个选项", "Empty, or 2–4 options")),
        recommended: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe(
            tr("推荐选项的下标，从 0 开始", "Index of the recommended option, starting at 0"),
          ),
        blocking: z.boolean().default(false),
        addressee: MemberKey.optional().describe(
          tr(
            "答复对象，须为人；默认为项目负责人，没有负责人时送达所有人",
            "Who should answer. Must be a human. Defaults to the project lead, or everyone when there is no lead",
          ),
        ),
      })
      .refine((q) => q.options.length !== 1, {
        error: () => tr("选项须为 2–4 个", "Give 2–4 options"),
        path: ["options"],
      })
      .refine((q) => q.recommended === undefined || q.recommended < q.options.length, {
        error: () => tr("推荐项不在选项内", "The recommended option is not among the options"),
        path: ["recommended"],
      }),
    QuestionResult,
  ),

  "question.answer": define(
    tr("由人答复或改答", "Answer a question or change the answer. Humans only"),
    z
      .object({
        question: QuestionKey,
        option: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe(tr("选项下标，从 0 开始", "Option index, starting at 0")),
        text: text.optional(),
      })
      .refine((a) => a.option !== undefined || a.text !== undefined, {
        error: () => tr("须选择一项或填写文字", "Choose an option or write text"),
      }),
    QuestionResult,
  ),

  "question.withdraw": define(
    tr("撤回未答复的提问", "Withdraw an unanswered question"),
    z.object({ question: QuestionKey }),
    QuestionResult,
  ),
} as const satisfies Record<string, Definition>;

export const questionQueries = {
  "question.get": define(
    tr("提问与历次答复", "Get a question and all its answers"),
    z.object({ question: QuestionKey }),
    Question,
  ),
} as const satisfies Record<string, Definition>;
