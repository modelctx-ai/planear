import type { IssueRow } from "../../refs.ts";
import type { Tx } from "../../tx.ts";
import { touch } from "./issue.ts";

async function downstreamFacts(tx: Tx, upstreamId: string) {
  const rows = await tx.db
    .selectFrom("dependency")
    .innerJoin("issue_fact", "issue_fact.issue_id", "dependency.issue_id")
    .innerJoin("issue", "issue.id", "dependency.issue_id")
    .select(["issue.id", "issue.project_id", "issue.version", "issue_fact.dependencies_satisfied"])
    .distinct()
    .where("dependency.upstream_id", "=", upstreamId)
    .orderBy("issue.id")
    .execute();
  const facts = [];
  for (const row of rows) {
    const unmet = await tx.db
      .selectFrom("dependency_fact")
      .select(["upstream_id", "field", "reason"])
      .where("issue_id", "=", row.id)
      .where("reason", "is not", null)
      .orderBy("position")
      .execute();
    facts.push({
      issue: { id: row.id, version: row.version },
      projectId: row.project_id,
      fact: {
        satisfied: row.dependencies_satisfied === 1,
        unmet: unmet.flatMap((u) =>
          u.reason ? [{ upstreamId: u.upstream_id, field: u.field || null, reason: u.reason }] : [],
        ),
      },
    });
  }
  return facts;
}

/** 包住会改变上游事实的步骤；下游的依赖说明有变时，在操作事件之后追加依赖事件。 */
export async function withDownstream(tx: Tx, issue: IssueRow, change: () => Promise<void>) {
  const before = await downstreamFacts(tx, issue.id);
  await change();
  if (!before.length) return;
  const causeId = tx.lastEventId;
  tx.defer(async () => {
    const after = await downstreamFacts(tx, issue.id);
    for (const [index, current] of after.entries()) {
      const previous = before[index];
      if (!previous || JSON.stringify(previous.fact) === JSON.stringify(current.fact)) continue;
      await tx.emit(
        "issue.dependencies_changed",
        current,
        { before: previous.fact, after: current.fact },
        causeId,
      );
      await touch(tx, current.issue as IssueRow);
    }
  });
}
