import { type Kysely, sql } from "kysely";

const statements = [
  // 给 Agent 的说明，见 docs/design/guidance.md。
  `alter table workspace add column guidance text not null default ''`,
  `alter table project add column guidance text not null default ''`,
];

export async function up(db: Kysely<unknown>): Promise<void> {
  for (const statement of statements) await sql.raw(statement).execute(db);
}
