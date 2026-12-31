import { SignalError } from "../../contract/index.ts";
import { tr } from "../../contract/locale.ts";
import { loadReminders } from "../read/reminder.ts";
import { findIssue } from "../refs.ts";
import type { Handlers } from "./shared/handlers.ts";

/** 只有本人看得到，设定和取消都不写事件。 */
export const reminderOps: Handlers<"reminder.set"> = {
  async "reminder.set"(tx, args) {
    const at = args.at && new Date(args.at).toISOString();
    if (at && at <= tx.at)
      throw new SignalError(
        "invalid_input",
        tr("提醒时间须在将来", "The reminder time must be in the future"),
      );
    for (const ref of args.issues) {
      const key = { member_id: tx.member.id, issue_id: (await findIssue(tx.db, ref)).id };
      await tx.db
        .deleteFrom("reminder")
        .where("member_id", "=", key.member_id)
        .where("issue_id", "=", key.issue_id)
        .execute();
      if (at)
        await tx.db
          .insertInto("reminder")
          .values({ ...key, remind_at: at })
          .execute();
    }
    return { data: async () => ({ reminders: await loadReminders(tx.db, tx.member.id) }) };
  },
};
