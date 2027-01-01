import { type Delivery, SignalError } from "../../contract/index.ts";
import { tr } from "../../contract/locale.ts";
import type { Db } from "../../db/open.ts";
import { required, unique } from "../lookup.ts";
import type { Readers } from "./context.ts";
import { sessionsById } from "./member.ts";

/** 各任务最近一次答复的位置，晚于交付的说明答复有变。 */
export async function lastAnswers(db: Db, issueIds: string[]): Promise<Map<string, number>> {
  const rows = await db
    .selectFrom("event")
    .select((eb) => ["issue_id", eb.fn.max("seq").as("seq")])
    .where("issue_id", "in", [...issueIds, ""])
    .where("type", "=", "question.answered")
    .groupBy("issue_id")
    .execute();
  return new Map(rows.map((row) => [row.issue_id ?? "", Number(row.seq)]));
}

export async function loadDeliveries(
  db: Db,
  by: { issueId: string } | { deliveryId: string },
): Promise<Delivery[]> {
  const rows = await db
    .selectFrom("delivery")
    .selectAll()
    .where((eb) =>
      "issueId" in by ? eb("issue_id", "=", by.issueId) : eb("id", "=", by.deliveryId),
    )
    .orderBy("number")
    .execute();
  if (!rows.length) return [];
  const ids = rows.map((d) => d.id);
  const fields = Map.groupBy(
    await db.selectFrom("result_field").selectAll().where("delivery_id", "in", ids).execute(),
    (f) => f.delivery_id,
  );
  const reviews = await db
    .selectFrom("review")
    .selectAll()
    .where("delivery_id", "in", ids)
    .execute();
  const sessions = await sessionsById(db, [
    ...rows.map((d) => d.session_id),
    ...reviews.map((r) => r.session_id),
  ]);
  const answered = await lastAnswers(db, unique(rows.map((d) => d.issue_id)));
  return rows.map((d) => {
    const review = reviews.find((r) => r.delivery_id === d.id);
    return {
      id: d.id,
      issueId: d.issue_id,
      number: d.number,
      by: required(sessions, d.session_id),
      note: d.note,
      evidence: JSON.parse(d.evidence),
      result: Object.fromEntries(
        (fields.get(d.id) ?? []).map((f) => [f.name, JSON.parse(f.value)]),
      ),
      state: d.state,
      review: review
        ? {
            verdict: review.verdict,
            by: review.session_id ? required(sessions, review.session_id) : null,
            exempt: review.exempt === 1,
            note: review.note,
            at: review.created_at,
          }
        : null,
      answersChangedSince: (answered.get(d.issue_id) ?? 0) > d.seq,
      createdAt: d.created_at,
    };
  });
}

export const deliveryReaders: Readers<"delivery.get"> = {
  "delivery.get": async ({ db }, args) => {
    const [delivery] = await loadDeliveries(db, { deliveryId: args.delivery });
    if (!delivery)
      throw new SignalError("not_found", tr("交付不存在", "Delivery not found"), {
        ref: args.delivery,
      });
    return delivery;
  },
};
