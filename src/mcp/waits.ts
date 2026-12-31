import {
  type CallToolResult,
  ProtocolError,
  ProtocolErrorCode,
  type ServerContext,
} from "@modelcontextprotocol/server";
import {
  type DetailedTask,
  type TaskAccess,
  type TaskStore,
  TasksExtension,
} from "@modelcontextprotocol/server/ext/tasks";
import { type Caller, queries, SignalError, type SignalService } from "../contract/index.ts";
import { tr } from "../contract/locale.ts";
import { brief } from "./brief.ts";

const POLL_MS = 10_000;

/** 任务编号末尾带上它，表示由通用入口发起，结果也按那里的样子返回。 */
const BATCH = "calls";
export const waitId = (name: WaitableQuery, id: string, batch: boolean) =>
  [name, id, ...(batch ? [BATCH] : [])].join(":");

/** 可以等待的对象。任务编号为「查询名:ID」，状态每次从数据库读取，因此不需要另存。 */
export const WAITABLE = {
  "question.get": {
    argument: "question",
    pending: "open",
    message: tr("等待人答复", "Waiting for a human to answer"),
  },
  "delivery.get": {
    argument: "delivery",
    pending: "pending",
    message: tr("等待验收", "Waiting for review"),
  },
} as const;
type WaitableQuery = keyof typeof WAITABLE;

export const isWaitable = (name: string): name is WaitableQuery => Object.hasOwn(WAITABLE, name);

export const toolResult = (body: Record<string, unknown>): CallToolResult => ({
  content: [{ type: "text", text: JSON.stringify(body) }],
  structuredContent: body,
});

/**
 * 等待答复或验收。tasks/get 到来时读取当前事实，未决为 working，已决即 completed，
 * 结果与普通调用相同。取消只表示客户端不再等，不撤回提问或交付。
 */
class WaitStore implements TaskStore {
  readonly #service: SignalService;

  constructor(service: SignalService) {
    this.#service = service;
  }

  async create({ context, principal }: Parameters<TaskStore["create"]>[0]) {
    const task = await this.get(String(context?.taskId), principal ? { principal } : {});
    if (!task)
      throw new ProtocolError(
        ProtocolErrorCode.InternalError,
        tr("无法建立等待", "Could not start waiting"),
      );
    const { taskId, createdAt, lastUpdatedAt, ttlMs, pollIntervalMs, statusMessage } = task;
    return {
      taskId,
      status: "working" as const,
      createdAt,
      lastUpdatedAt,
      ttlMs,
      ...(pollIntervalMs !== undefined && { pollIntervalMs }),
      ...(statusMessage !== undefined && { statusMessage }),
    };
  }

  async get(taskId: string, access?: TaskAccess): Promise<DetailedTask | undefined> {
    const [name = "", id = "", form] = taskId.split(":");
    if (!isWaitable(name) || !id || !access?.principal) return undefined;
    const caller: Caller = JSON.parse(access.principal);
    const actor = { ...caller, session: caller.session ?? { key: "" } };
    const { argument, pending, message } = WAITABLE[name];
    try {
      const result = await this.#service.query(actor, name, { [argument]: id } as never);
      const { data, position, unread } = result;
      const compacted = brief({ name, output: queries[name].output, write: false }, data);
      const batch = { results: [compacted], position, unread };
      const base = {
        taskId,
        createdAt: result.data.createdAt,
        lastUpdatedAt: new Date().toISOString(),
        ttlMs: null,
        pollIntervalMs: POLL_MS,
      };
      return result.data.state === pending
        ? { ...base, status: "working", statusMessage: message }
        : {
            ...base,
            status: "completed",
            result: toolResult(form === BATCH ? batch : { ...result }),
          };
    } catch (error) {
      if (error instanceof SignalError) return undefined;
      throw error;
    }
  }

  async update(taskId: string, _responses: unknown, access?: TaskAccess) {
    return (await this.get(taskId, access)) !== undefined;
  }

  async cancel(taskId: string, access?: TaskAccess) {
    return (await this.get(taskId, access)) !== undefined;
  }
}

/** stdio 进程只有一个身份，传入 caller。HTTP 从每次请求读取。 */
export const createWaits = (service: SignalService, caller?: Caller) =>
  new TasksExtension(new WaitStore(service), {
    defaultTtlMs: null,
    defaultPollIntervalMs: POLL_MS,
    principal: (ctx: ServerContext) => {
      const current = caller ?? (ctx.http?.authInfo?.extra?.caller as Caller | undefined);
      return current && JSON.stringify(current);
    },
  });
