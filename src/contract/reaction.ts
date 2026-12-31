import { z } from "zod";
import { type Definition, define, text } from "./define.ts";
import { tr } from "./locale.ts";
import { Reaction } from "./types.ts";

const EMOJI = /^\p{RGI_Emoji}$/v;

export const reactionOperations = {
  "reaction.set": define(
    tr(
      "对任务描述、评论、讨论、回复或项目动态加上或去掉表情。不算新的输入，也不通知对方",
      "Add or remove a reaction on an issue description, comment, discussion, reply or project update. It does not count as new input and notifies no one",
    ),
    z.object({
      target: text.describe(
        tr(
          "任务编号，或评论、讨论、回复、项目动态的 ID",
          "Issue identifier, or the ID of a comment, discussion, reply or project update",
        ),
      ),
      emoji: z.string().refine((value) => EMOJI.test(value), {
        error: () => tr("须为一个表情字符", "Must be a single emoji"),
      }),
      on: z.boolean().default(true),
    }),
    z.object({ reactions: z.array(Reaction) }),
  ),
} as const satisfies Record<string, Definition>;
