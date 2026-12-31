import { z } from "zod";
import { type Definition, define, text } from "./define.ts";
import { tr } from "./locale.ts";
import { Label } from "./types.ts";

export const LabelGroup = z.object({ id: z.string(), name: z.string(), exclusive: z.boolean() });
export type LabelGroup = z.infer<typeof LabelGroup>;

const LabelResult = z.object({ label: Label });
const GroupResult = z.object({ group: LabelGroup });

export const labelOperations = {
  "label_group.create": define(
    tr("新建标签组", "Create a label group"),
    z.object({ name: text, exclusive: z.boolean().default(false) }),
    z.object({ group: z.object({ id: z.string(), name: z.string(), exclusive: z.boolean() }) }),
  ),

  "label_group.update": define(
    tr("修改标签组名称或选择方式", "Change a label group's name or whether it is single-choice"),
    z.object({ group: text, name: text.optional(), exclusive: z.boolean().optional() }),
    GroupResult,
  ),

  "label.create": define(
    tr("新建标签", "Create a label"),
    z.object({
      name: text,
      group: text.optional().describe(tr("标签组 ID", "Label group ID")),
      color: z.string().optional(),
      description: z.string().default(""),
    }),
    z.object({ label: Label }),
  ),

  "label.update": define(
    tr(
      "修改或停用标签。停用后保留已有引用，禁止新增",
      "Update or disable a label. A disabled label stays where it is used but cannot be added",
    ),
    z.object({
      label: text.describe(tr("标签 ID", "Label ID")),
      name: text.optional(),
      group: text
        .nullable()
        .optional()
        .describe(
          tr("移到该标签组，为空时不分组", "Move to this label group, or ungroup when null"),
        ),
      color: z.string().nullable().optional(),
      description: z.string().optional(),
      disabled: z.boolean().optional(),
    }),
    LabelResult,
  ),
} as const satisfies Record<string, Definition>;

export const labelQueries = {
  "label.list": define(tr("标签词表", "List labels"), z.object({}), z.array(Label)),

  "label_group.list": define(tr("标签组", "List label groups"), z.object({}), z.array(LabelGroup)),
} as const satisfies Record<string, Definition>;
