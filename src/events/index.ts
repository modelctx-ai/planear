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
import { type ViewSource, viewChanges, viewSnapshot } from "./views.ts";

export { type Caller, createEventsExtension } from "./mcp.ts";
export { viewProjector } from "./views.ts";

/** 给业务服务加上事件查询，其余原样转交。接口层使用返回的服务。 */
export function withEvents(db: Db, service: PlanearService, source: ViewSource): PlanearService {
  const query = async (
    ...[actor, name, input]: Parameters<PlanearService["query"]>
  ): Promise<ReadResult<unknown>> => {
    switch (name) {
      case "event.list":
        return readOnly(db, (tx) => listEvents(tx, args("event.list", input)));
      case "view.snapshot":
        return viewSnapshot(db, source, actor, args("view.snapshot", input));
      case "view.changes":
        return viewChanges(db, source, actor, args("view.changes", input));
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
