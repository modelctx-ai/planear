import type { QueryArgs, QueryOutput, ReadResult } from "../contract/index.ts";
import { SignalError } from "../contract/index.ts";
import { tr } from "../contract/locale.ts";
import { toHistory } from "../core/index.ts";
import { findIssue, findMember, findProject } from "../core/refs.ts";
import { latestSeq, requireMember } from "../core/tx.ts";
import type { Db } from "../db/open.ts";

/** 操作事件的增量读取。视图事件因查看者而异，只能经 view.changes 读取。 */
export async function listEvents(
  db: Db,
  memberId: string,
  input: QueryArgs<"event.list">,
): Promise<Omit<ReadResult<QueryOutput<"event.list">>, "unread">> {
  const issue = input.issue === undefined ? undefined : await findIssue(db, input.issue);
  const project = input.project === undefined ? undefined : await findProject(db, input.project);
  const member =
    input.member === undefined
      ? undefined
      : await findMember(db, input.member, await requireMember(db, memberId));
  const position = await latestSeq(db);
  const { after, before } = input;
  if (after !== undefined && before !== undefined) {
    throw new SignalError(
      "invalid_input",
      tr("after 与 before 只能给出一个", "Give either after or before, not both"),
    );
  }
  if (after === undefined && before === undefined) {
    return { data: { events: [], position, hasMore: false }, position };
  }
  if (after !== undefined && after > position) {
    throw new SignalError(
      "invalid_input",
      tr("位置晚于最新事件", "The position is later than the latest event"),
      { position },
    );
  }

  let query = db
    .selectFrom("event")
    .selectAll()
    .$if(after !== undefined, (q) => q.where("seq", ">", after ?? 0))
    .$if(before !== undefined, (q) => q.where("seq", "<", before ?? 0))
    .where("type", "not like", "view.%");
  if (issue) query = query.where("issue_id", "=", issue.id);
  if (project) query = query.where("project_id", "=", project.id);
  if (member) {
    query = query.where("session_id", "in", (eb) =>
      eb.selectFrom("session").select("id").where("member_id", "=", member.id),
    );
  }
  if (input.types) query = query.where("type", "in", input.types);
  if (input.inbox) {
    query = query.where("id", "in", (eb) =>
      eb.selectFrom("inbox_item").select("event_id").where("member_id", "=", memberId),
    );
  }
  const rows = await query
    .orderBy("seq", before === undefined ? "asc" : "desc")
    .limit(input.limit + 1)
    .execute();

  const events = await toHistory(db, rows.slice(0, input.limit));
  const hasMore = rows.length > input.limit;
  const end = before === undefined ? position : 1;
  const next = hasMore ? (events.at(-1)?.seq ?? end) : end;
  return { data: { events, position: next, hasMore }, position };
}
