import {
  type Actor,
  type LinkPreview,
  type QueryArgs,
  type QueryName,
  queries,
  type ReadResult,
  type SignalService,
} from "../contract/index.ts";
import { readLink } from "../contract/link-target.ts";
import { latestSeq, parse, readerState, requireMember, sessionKey } from "../core/index.ts";
import type { Db } from "../db/open.ts";
import { createTitles, type TitleOptions } from "./titles.ts";

export type { LinkSettings } from "./platforms.ts";

/** 给业务服务加上链接查询，其余原样转交。要访问外网，因此不在数据库事务内进行。 */
export function withLinks(
  db: Db,
  service: SignalService,
  options: TitleOptions = {},
): SignalService {
  const titleOf = createTitles(db, options);

  async function preview(url: string): Promise<LinkPreview | null> {
    const target = readLink(url);
    if (!target) return null;
    const { platform, kind, ref } = target;
    const title = (await titleOf(target, new URL(url))) ?? target.title;
    return { url, platform, kind, ref, title };
  }

  const query = async (
    actor: Actor,
    name: QueryName,
    input: unknown,
  ): Promise<ReadResult<unknown>> => {
    if (name !== "link.preview") return service.query(actor, name, input as never);
    const { urls } = parse<QueryArgs<"link.preview">>(queries["link.preview"].input, input);
    const member = await requireMember(db, actor.memberId);
    const found = await Promise.all([...new Set(urls)].map(preview));
    const reader = {
      memberId: member.id,
      sessionKey: sessionKey(member, actor),
      at: new Date().toISOString(),
    };
    return {
      data: found.filter((item) => item !== null),
      ...(await readerState(db, reader, await latestSeq(db))),
    };
  };
  return {
    execute: (actor, name, input, options) => service.execute(actor, name, input, options),
    query: query as SignalService["query"],
  };
}
