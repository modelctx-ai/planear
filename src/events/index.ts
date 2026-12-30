import {
  type PlanearService,
  type QueryArgs,
  type QueryName,
  queries,
  type ReadResult,
} from "../contract/index.ts";
import { parse } from "../core/service.ts";
import { type Db, readOnly } from "../db/open.ts";
import { listEvents } from "./feed.ts";
import { viewChanges, viewSnapshot } from "./views.ts";

export { createEventsExtension } from "./mcp.ts";
export { projectViews } from "./views.ts";

/** 给业务服务加上事件查询，其余原样转交。接口层使用返回的服务。 */
export function withEvents(db: Db, service: PlanearService): PlanearService {
  const query = async (
    ...[actor, name, input]: Parameters<PlanearService["query"]>
  ): Promise<ReadResult<unknown>> => {
    switch (name) {
      case "event.list":
        return readOnly(db, (tx) => listEvents(tx, actor.memberId, args("event.list", input)));
      case "view.snapshot":
        return viewSnapshot(db, actor, args("view.snapshot", input));
      case "view.changes":
        return viewChanges(db, actor, args("view.changes", input));
      default:
        return service.query(actor, name, input);
    }
  };
  return {
    execute: (actor, name, input, options) => service.execute(actor, name, input, options),
    query: query as PlanearService["query"],
  };
}

const args = <N extends QueryName>(name: N, input: unknown) =>
  parse<QueryArgs<N>>(queries[name].input, input);
