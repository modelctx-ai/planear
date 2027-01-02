import { z } from "zod";
import { type Definition, define, text } from "./define.ts";
import { tr } from "./locale.ts";
import { Issue, Phase } from "./types.ts";

export const feedbackOperations = {
  "feedback.submit": define(
    tr(
      "反馈 Signal 本身的问题或建议：工具难用、说明有误、缺少功能。不用附调用和报错，会自动带上。相同的合并计数；similar 是相近的旧反馈，确是同一件事就用 issue.mark_duplicate 并过去",
      "Give feedback on Signal itself: a tool that is hard to use, wrong instructions, a missing feature. Your calls and errors are attached automatically. Identical feedback is merged and counted. similar lists close ones: if one is the same, merge into it with issue.mark_duplicate",
    ),
    z.object({
      problem: text
        .max(200)
        .describe(
          tr(
            "遇到什么，一句话，写明涉及的操作或页面",
            "What happened, in one sentence, naming the operation or page",
          ),
        ),
      suggestion: text.max(4000).describe(tr("希望怎样，Markdown", "What you want, Markdown")),
    }),
    z.object({
      issue: Issue,
      similar: z.array(
        z.object({
          issue: z.string().describe(tr("任务编号", "Issue identifier")),
          title: z.string(),
          phase: Phase,
        }),
      ),
    }),
  ),
} as const satisfies Record<string, Definition>;
