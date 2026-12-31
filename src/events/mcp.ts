import {
  type CheckContext,
  EventsError,
  type EventsErrorKind,
  EventsExtension,
} from "@modelcontextprotocol/server/ext/events";
import { z } from "zod";
import {
  type Actor,
  type ErrorCode,
  type EventType,
  EventTypes,
  eventSchema,
  type HistoryEntry,
  LISTED_EVENTS,
  type QueryInput,
  SignalError,
  type SignalService,
  type ViewChange,
} from "../contract/index.ts";
import { tr } from "../contract/locale.ts";

/** 连接的身份。Agent 未提供会话标识时 session 为空。 */
export interface Caller {
  memberId: string;
  session: Actor["session"] | null;
  /** 供业务层在长期连接中复核，见 Actor。 */
  credentialId?: string | undefined;
}

export interface EventsExtensionOptions {
  /** withEvents 返回的服务。 */
  service: SignalService;
  /** stdio 进程只有一个身份时传入。HTTP 从每次请求的 authInfo.extra.caller 读取。 */
  caller?: Caller;
  /** 推送的检查间隔。 */
  checkIntervalMs?: number;
}

/** 事件编号和时间由协议自身携带。 */
const payloadOf = <T extends EventType>(type: T) => eventSchema(type).omit({ id: true, at: true });
const FeedPayload = z.discriminatedUnion(
  "type",
  LISTED_EVENTS.map(payloadOf) as [ReturnType<typeof payloadOf>],
);
const POLL_MS = 5000;

/** MCP Events 扩展。poll 与 push 由 SDK 调用同一个读取函数。 */
export function createEventsExtension(options: EventsExtensionOptions): EventsExtension {
  const { service } = options;
  const extension = new EventsExtension({
    defaultNextPollMs: POLL_MS,
    checkIntervalMs: options.checkIntervalMs ?? 2000,
    getPrincipal: (ctx) => {
      const caller = options.caller ?? (ctx.http?.authInfo?.extra?.caller as Caller | undefined);
      return caller ? JSON.stringify(caller) : null;
    },
  });

  const views = {
    entered: tr(
      "Issue 进入视图，例如依赖满足后变为可领取",
      "An issue entered the view, e.g. it became claimable once its dependencies were met",
    ),
    left: tr(
      "Issue 离开视图，例如被领取或归档",
      "An issue left the view, e.g. it was claimed or archived",
    ),
    changed: tr(
      "视图中的 Issue 有更新，但仍在视图中",
      "An issue in the view was updated and is still in it",
    ),
  } as const;
  for (const [type, description] of Object.entries(views)) {
    extension.registerEvent(`view.${type}`, {
      description: tr(
        `${description}。先用 view.snapshot 读取当前成员`,
        `${description}. Read the current members with view.snapshot first`,
      ),
      inputSchema: z.object({ view: z.string().describe(tr("视图 ID", "View ID")) }),
      payloadSchema: payloadOf(`view.${type as keyof typeof views}`),
      check: (ctx, args, cursor) =>
        guard(async () => {
          const { data } = await service.query(callerOf(ctx), "view.changes", {
            view: args.view,
            types: [type as keyof typeof views],
            ...(cursor === null ? {} : { cursor }),
            ...limit(ctx),
          });
          return {
            events: data.events.map(occurrence),
            cursor: data.cursor,
            hasMore: data.hasMore,
            truncated: data.resync,
          };
        }),
    });
  }

  const feeds = {
    "issue.activity": {
      description: tr(
        "Issue 的领取、进展、提问、交付、验收、依赖和评论",
        "Claims, progress, questions, deliveries, reviews, dependencies and comments of issues",
      ),
      inputSchema: z.object({
        issue: z.string().optional().describe(tr("Issue 编号或 ID", "Issue identifier or ID")),
        project: z.string().optional().describe(tr("项目短码或 ID", "Project key or ID")),
        types: EventTypes.optional(),
      }),
      preset: {},
    },
    "inbox.received": {
      description: tr(
        "送达我的提及、回复、提问和所关注话题的更新",
        "Mentions, replies and questions sent to me, and updates to topics I follow",
      ),
      inputSchema: z.object({}),
      preset: { inbox: true },
    },
    "discussion.updated": {
      description: tr(
        "项目讨论的创建、编辑和回复",
        "Project discussions created, edited or replied to",
      ),
      inputSchema: z.object({
        project: z.string().optional().describe(tr("项目短码或 ID", "Project key or ID")),
      }),
      preset: { types: ["discussion.updated" as const] },
    },
  };
  for (const [name, { description, inputSchema, preset }] of Object.entries(feeds)) {
    extension.registerEvent(name, {
      description: tr(
        `${description}。不含本会话自己的操作`,
        `${description}. Excludes this session's own actions`,
      ),
      inputSchema,
      payloadSchema: FeedPayload,
      check: (ctx, args, cursor) =>
        guard(() => readFeed(service, ctx, { ...args, ...preset }, cursor)),
    });
  }
  return extension;
}

async function readFeed(
  service: SignalService,
  ctx: CheckContext,
  input: QueryInput<"event.list">,
  cursor: string | null,
) {
  const actor = callerOf(ctx);
  const read = async (range: object) =>
    (await service.query(actor, "event.list", { ...input, ...range })).data;
  if (cursor !== null && !/^\d+$/.test(cursor)) {
    throw new EventsError("invalidParams", tr("游标无效", "Invalid cursor"));
  }
  const { position } = await read({});
  if (cursor === null) return { events: [], cursor: String(position) };
  // 数据库恢复到旧备份后，旧游标可能晚于当前位置。
  if (Number(cursor) > position) {
    return { events: [], cursor: String(position), truncated: true };
  }
  const page = await read({ after: Number(cursor), ...limit(ctx) });
  const others = page.events.filter(
    ({ by }) => by?.member.id !== actor.memberId || by.key !== actor.session.key,
  );
  return { events: others.map(occurrence), cursor: String(page.position), hasMore: page.hasMore };
}

function occurrence(entry: HistoryEntry | ViewChange) {
  const { id, at, ...data } = entry;
  return { eventId: id, timestamp: at, data };
}

function callerOf(ctx: CheckContext): Actor {
  if (ctx.principal === null)
    throw new EventsError("forbidden", tr("需要身份", "Authentication required"));
  const caller: Caller = JSON.parse(ctx.principal);
  // 读取不区分会话。空标识不会与任何已登记的会话相同。
  return { ...caller, session: caller.session ?? { key: "" } };
}

function limit(ctx: CheckContext) {
  return ctx.maxEvents === undefined ? {} : { limit: Math.min(ctx.maxEvents, 200) };
}

async function guard<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (!(error instanceof SignalError)) throw error;
    const kinds: Partial<Record<ErrorCode, EventsErrorKind>> = {
      not_found: "notFound",
      not_allowed: "forbidden",
    };
    const kind = kinds[error.code as ErrorCode] ?? "invalidParams";
    throw new EventsError(kind, error.message, { ...error.facts, signalCode: error.code });
  }
}
