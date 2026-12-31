import type { QueryArgs, QueryName, QueryOutput } from "../../contract/index.ts";
import type { Db } from "../../db/open.ts";
import type { Row } from "../tx.ts";

export const viewer = ({ me, now }: QueryContext) => ({ memberId: me.id, now });

export interface QueryContext {
  db: Db;
  me: Row<"member">;
  sessionKey: string;
  now: Date;
}

export type Readers<N extends QueryName> = {
  [K in N]: (context: QueryContext, args: QueryArgs<K>) => Promise<QueryOutput<K>>;
};
