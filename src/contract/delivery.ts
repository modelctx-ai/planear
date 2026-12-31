import { z } from "zod";
import { ClaimKey, type Definition, define, FieldName, MemberKey, text } from "./define.ts";
import { tr } from "./locale.ts";
import { ClaimResult } from "./results.ts";
import { Delivery, Issue, LinkInput, ResultValue } from "./types.ts";

const Result = z.record(FieldName, ResultValue);
const DeliveryKey = text.describe(
  tr("交付 ID，见 Issue 详情的 deliveries", "Delivery ID, see deliveries in the issue details"),
);
const DeliveryResult = z.object({ delivery: Delivery, issue: Issue });

export const deliveryOperations = {
  "delivery.submit": define(
    tr("提交验收，结束领取", "Submit for review and end the claim"),
    z.object({
      claim: ClaimKey,
      readUpTo: z
        .number()
        .int()
        .describe(
          tr(
            "最后读到的位置，取自响应的 position",
            "The last position read, taken from position in a response",
          ),
        ),
      note: text,
      evidence: z
        .array(LinkInput)
        .default([])
        .describe(
          tr(
            "证据链接。没有网址的分支、提交写进 note",
            "Links to evidence. Put branches and commits without a URL in note",
          ),
        ),
      result: Result.default({}).describe(
        tr(
          "结果字段。Issue 详情的 dependents.awaits 列出下游要求的字段和值，须据实填写",
          "Result fields. dependents.awaits in the issue details lists the fields and values that downstream issues need. Fill them in truthfully",
        ),
      ),
      reviewer: MemberKey.optional().describe(tr("指定验收人", "Reviewer")),
    }),
    DeliveryResult.extend({ unfinishedChildren: z.array(z.string()) }),
  ),

  "delivery.withdraw": define(
    tr(
      "撤回尚未验收的交付并重新领取",
      "Withdraw a delivery that is not yet reviewed and claim the issue again",
    ),
    z.object({ delivery: DeliveryKey }),
    ClaimResult,
  ),

  "review.accept": define(
    tr("通过交付，结果生效", "Accept a delivery and make its result effective"),
    z.object({
      delivery: DeliveryKey,
      note: text.optional(),
      result: Result.default({}).describe(
        tr(
          "补充结果字段，不能改写交付者已填的值",
          "Additional result fields. Values set by the deliverer cannot be overwritten",
        ),
      ),
    }),
    DeliveryResult,
  ),

  "review.reject": define(
    tr("退回交付", "Reject a delivery"),
    z.object({ delivery: DeliveryKey, reason: text }),
    DeliveryResult,
  ),
} as const satisfies Record<string, Definition>;

export const deliveryQueries = {
  "delivery.get": define(
    tr("交付与验收结论", "Get a delivery and its review"),
    z.object({ delivery: DeliveryKey }),
    Delivery,
  ),
} as const satisfies Record<string, Definition>;
