import type { PlanearError } from "../../src/contract/index.ts";
import { createService } from "../../src/core/index.ts";
import { openDatabase } from "../../src/db/open.ts";

const [file = "", key = ""] = process.argv.slice(2);
const db = await openDatabase(file);
const actor = { memberId: "codex", session: { key } };
console.log(
  await createService({ db })
    .execute(actor, "issue.claim", { issue: "WEB-1" })
    .then(
      () => "claimed",
      (error: PlanearError) => error.code,
    ),
);
await db.destroy();
