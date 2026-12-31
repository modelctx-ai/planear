import {
  type QueryArgs,
  type QueryName,
  queries,
  type ReadResult,
  type SignalService,
} from "../contract/index.ts";
import { countUnread } from "../core/exchange/inbox.ts";
import { readablePosition } from "../core/read.ts";
import { parse } from "../core/service.ts";
import { requireMember, sessionKey } from "../core/tx.ts";
import { type Db, readOnly } from "../db/open.ts";
import { listEvents } from "./feed.ts";
import { viewChanges, viewSnapshot } from "./views.ts";

export { createEventsExtension } from "./mcp.ts";
export { projectViews } from "./views.ts";

/** 给业务服务加上事件查询，其余原样转交。接口层使用返回的服务。 */
export function withEvents(db: Db, service: SignalService): SignalService {
  const query = async (
    ...[actor, name, input]: Parameters<SignalService["query"]>
  ): Promise<ReadResult<unknown>> => {
    const complete = async <T extends { position: number }>(pending: Promise<T>) => {
      const result = await pending;
      const reader = {
        memberId: actor.memberId,
        sessionKey: sessionKey(await requireMember(db, actor.memberId), actor),
      };
      return {
        ...result,
        position: await readablePosition(db, reader, result.position),
        unread: await countUnread(db, actor.memberId, new Date().toISOString()),
      };
    };
    switch (name) {
      case "event.list":
        return complete(
          readOnly(db, (tx) => listEvents(tx, actor.memberId, args("event.list", input))),
        );
      case "view.snapshot":
        return complete(viewSnapshot(db, actor, args("view.snapshot", input)));
      case "view.changes":
        return complete(viewChanges(db, actor, args("view.changes", input)));
      default:
        return service.query(actor, name, input);
    }
  };
  return {
    execute: (actor, name, input, options) => service.execute(actor, name, input, options),
    query: query as SignalService["query"],
  };
}

const args = <N extends QueryName>(name: N, input: unknown) =>
  parse<QueryArgs<N>>(queries[name].input, input);
