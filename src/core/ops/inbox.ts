import { SignalError } from "../../contract/index.ts";
import { tr } from "../../contract/locale.ts";
import type { Handlers } from "./shared/handlers.ts";

/** 只改本人的收件箱，不写事件。 */
export const inboxOps: Handlers<
  "inbox.mark_read" | "inbox.mark_unread" | "inbox.remove" | "inbox.restore" | "inbox.snooze"
> = {
  async "inbox.mark_read"(tx, args) {
    const marked = await tx.db
      .updateTable("inbox_item")
      .set({ read_at: tx.at, snoozed_until: null })
      .where("member_id", "=", tx.member.id)
      .where("read_at", "is", null)
      // 未指明时不动稍后提醒的，它们还没有显示出来。
      .where((eb) =>
        args.items
          ? eb("id", "in", [...args.items, ""])
          : eb.or([eb("snoozed_until", "is", null), eb("snoozed_until", "<=", tx.at)]),
      )
      .$if(args.upTo !== undefined, (q) => q.where("seq", "<=", args.upTo ?? 0))
      .returning("id")
      .execute();
    return { data: async () => ({ marked: marked.length }) };
  },

  async "inbox.mark_unread"(tx, args) {
    const marked = await tx.db
      .updateTable("inbox_item")
      .set({ read_at: null })
      .where("member_id", "=", tx.member.id)
      .where("id", "in", args.items)
      .where("read_at", "is not", null)
      .where("removed_at", "is", null)
      .returning("id")
      .execute();
    return { data: async () => ({ marked: marked.length }) };
  },

  async "inbox.remove"(tx, args) {
    const removed = await tx.db
      .updateTable("inbox_item")
      .set((eb) => ({ removed_at: tx.at, read_at: eb.fn.coalesce("read_at", eb.val(tx.at)) }))
      .where("member_id", "=", tx.member.id)
      .where("removed_at", "is", null)
      .where((eb) => (args.items ? eb("id", "in", args.items) : eb("read_at", "is not", null)))
      .returning("id")
      .execute();
    return {
      data: async () => ({ removed: removed.length, items: removed.map(({ id }) => id) }),
    };
  },

  async "inbox.restore"(tx, args) {
    const restored = await tx.db
      .updateTable("inbox_item")
      .set({ removed_at: null })
      .where("member_id", "=", tx.member.id)
      .where("id", "in", args.items)
      .where("removed_at", "is not", null)
      .returning("id")
      .execute();
    return { data: async () => ({ restored: restored.length }) };
  },

  async "inbox.snooze"(tx, args) {
    const until = args.until && new Date(args.until).toISOString();
    if (until && until <= tx.at)
      throw new SignalError(
        "invalid_input",
        tr("提醒时间须在将来", "The reminder time must be in the future"),
      );
    const snoozed = await tx.db
      .updateTable("inbox_item")
      // 再次出现时应当醒目，因此标回未读。
      .set({ snoozed_until: until, read_at: null })
      .where("member_id", "=", tx.member.id)
      .where("id", "in", args.items)
      .where("removed_at", "is", null)
      .returning("id")
      .execute();
    return { data: async () => ({ snoozed: snoozed.length }) };
  },
};
