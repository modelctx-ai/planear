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

/** 等这么久还没查到，就先返回已知的，不让一个慢平台拖住其他链接。 */
const PATIENCE = 2000;
async function within<T>(ms: number, work: Promise<T>): Promise<T | undefined> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), ms);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

/** 给业务服务加上链接查询，其余原样转交。要访问外网，因此不在数据库事务内进行。 */
export function withLinks(
  db: Db,
  service: SignalService,
  { patience = PATIENCE, ...options }: TitleOptions & { patience?: number } = {},
): SignalService {
  const titleOf = createTitles(db, options);

  async function preview(url: string): Promise<LinkPreview | null> {
    const target = readLink(url);
    if (!target) return null;
    const { platform, kind, ref } = target;
    const title = await within(patience, titleOf(target, new URL(url)));
    return { url, platform, kind, ref, title: title ?? target.title, pending: title === undefined };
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
