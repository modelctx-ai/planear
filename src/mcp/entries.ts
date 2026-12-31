import type { ServerContext, Tool, ToolAnnotations } from "@modelcontextprotocol/server";
import { z } from "zod";
import {
  type Actor,
  type Caller,
  type Definition,
  DOMAINS,
  domainOf,
  HUMAN_ONLY,
  Issue,
  invalidInput,
  Notices,
  type OperationName,
  operations,
  type QueryName,
  queries,
  SignalError,
  type SignalService,
} from "../contract/index.ts";
import { tr } from "../contract/locale.ts";
import { readLocalFile } from "./files.ts";
import { describeIssues } from "./issues.ts";
import { isWaitable } from "./waits.ts";

type Args = Record<string, unknown>;

/** 一个操作或查询。直接列为工具与经通用入口调用时走同一个 call。 */
export interface Entry {
  name: OperationName | QueryName;
  summary: string;
  /** 操作自身的入参，介绍写法时用。 */
  own: z.ZodObject;
  /** 经网址接入时要介绍的写法，省略时同 own。 */
  remote?: z.ZodObject;
  /** own 加上每个操作都有的 session、idempotencyKey 等。 */
  input: z.ZodObject;
  output: z.ZodType;
  annotations: ToolAnnotations;
  call(
    service: SignalService,
    actor: Actor,
    args: Args,
    options: { localFiles: boolean },
  ): Promise<Record<string, unknown>>;
}

/** 列表默认字段，见 docs/mcp-events.md 第 1 节。 */
const LIST_FIELDS = [
  "identifier",
  "title",
  "projectKey",
  "status",
  "priority",
  "labels",
  "assignee",
  "blockedBy",
  "awaitingAnswerFrom",
  "updatedAt",
  "version",
] as const satisfies (keyof Issue)[];

const FieldNames = z
  .array(z.enum(Object.keys(Issue.shape) as [keyof Issue, ...(keyof Issue)[]]))
  .min(1)
  .optional()
  .describe(
    tr(
      `每条返回哪些字段，默认 ${LIST_FIELDS.join("、")}`,
      `Fields to return for each item. Default: ${LIST_FIELDS.join(", ")}`,
    ),
  );

const writeOptions = {
  idempotencyKey: z
    .string()
    .min(1)
    .optional()
    .describe(
      tr(
        "重试时用同一个键，得到原来的结果",
        "Use the same key when retrying to get the original result",
      ),
    ),
  readUpTo: z
    .number()
    .int()
    .optional()
    .describe(
      tr(
        "确认已读到的位置，取自响应的 position。只对本会话领取的任务起作用",
        "The position read so far, taken from position in a response. Only affects issues claimed by this session",
      ),
    ),
};

const SessionKey = z.string().trim().min(1);
export const sessionArgument = {
  session: SessionKey.optional().describe(
    tr(
      "本次对话的标识。自拟一个不易重复的值，整个对话中每次调用都填同一个",
      "Identifies this conversation. Make up a value unlikely to repeat, and pass the same one in every call",
    ),
  ),
};

export const toolName = (name: string) => name.replaceAll(".", "_");

/** 加上接口层参数，并拒绝未知参数。操作自身已有同名参数时以操作为准。 */
function extendInput(input: z.ZodObject, extra: z.ZodRawShape): z.ZodObject {
  const added = Object.entries(extra).filter(([key]) => !(key in input.shape));
  return input.safeExtend(Object.fromEntries(added)).strict();
}

export function parse(schema: z.ZodObject, args: Args): Args {
  const parsed = schema.safeParse(args);
  if (!parsed.success) {
    const hints = parsed.error.issues.some((i) => i.code === "unrecognized_keys" && !i.path.length)
      ? [
          tr(
            `可用参数：${Object.keys(schema.shape).join("、")}`,
            `Available parameters: ${Object.keys(schema.shape).join(", ")}`,
          ),
        ]
      : [];
    throw invalidInput(describeIssues(parsed.error.issues), hints);
  }
  return parsed.data as Args;
}

/** 取出接口层参数，其余原样交给业务层，默认值由业务层填入。 */
function without(args: Args, keys: string[]): Args {
  return Object.fromEntries(Object.entries(args).filter(([key]) => !keys.includes(key)));
}

const waitOption = {
  wait: z
    .boolean()
    .optional()
    .describe(
      tr(
        "尚无结果时等到人处理完再返回。客户端不支持 Tasks 时立即返回当前状态",
        "If there is no result yet, wait until someone has acted. Returns the current state at once when the client does not support Tasks",
      ),
    ),
};

const unread = z
  .number()
  .int()
  .describe(
    tr("收件箱未读数，用 inbox_list 查看", "Unread inbox count. Read them with inbox_list"),
  );

const commonOptions = { ...writeOptions, ...sessionArgument };
const fileShape = operations["file.create"].input.shape;
/** 上传在 stdio 接入时可以只给路径，由本进程读取，内容不必经过模型。 */
const uploadInput = z.strictObject({
  path: z
    .string()
    .optional()
    .describe(
      tr(
        "本机文件的绝对路径，给出后其余都可省略。限启动目录和临时目录",
        "Absolute path of a local file. The other fields can then be omitted. Only in the start directory or the temp directory",
      ),
    ),
  name: fileShape.name.optional(),
  type: fileShape.type.optional(),
  data: fileShape.data.optional(),
});

async function withLocalFile({ path, ...args }: Args, localFiles: boolean): Promise<Args> {
  if (path === undefined) return args;
  if (!localFiles) {
    const message = tr(
      "经网址接入时读不到本机路径。小文件把内容以 base64 填进 data，大文件 POST 到同一网址的 /files?name=文件名，带上同样的令牌和 Signal-Session 请求头",
      "Local paths cannot be read when connected by URL. Put small files in data as base64. POST large ones to /files?name=<file name> on the same host with the same token and a Signal-Session header",
    );
    throw new SignalError("invalid_input", message);
  }
  return { ...(await readLocalFile(String(path))), ...args };
}

function operationEntry(name: OperationName): Entry {
  const definition: Definition = operations[name];
  const uploads = name === "file.create";
  const own = uploads ? uploadInput : (definition.input as z.ZodObject);
  const input = extendInput(own, commonOptions);
  const extra = Object.keys(commonOptions).filter((key) => !(key in own.shape));
  return {
    name,
    summary: definition.summary,
    own,
    ...(uploads && { remote: definition.input as z.ZodObject }),
    input,
    output: z.object({
      data: definition.output,
      commitId: z.string().nullable(),
      position: z.number().int(),
      notices: Notices.nullable(),
      unread,
    }),
    annotations: {
      readOnlyHint: false,
      destructiveHint: name.endsWith(".delete"),
      openWorldHint: false,
    },
    async call(service, actor, given, { localFiles }) {
      const args = uploads ? await withLocalFile(given, localFiles) : given;
      const { idempotencyKey, readUpTo } = parse(input, args) as {
        idempotencyKey?: string;
        readUpTo?: number;
      };
      const options = {
        ...(idempotencyKey !== undefined && { idempotencyKey }),
        ...(readUpTo !== undefined && { readUpTo }),
      };
      return { ...(await service.execute(actor, name, without(args, extra) as never, options)) };
    },
  };
}

/** 返回 Issue 分页列表的查询，可选字段。 */
const listsIssues = (output: z.ZodType) =>
  output instanceof z.ZodObject &&
  output.shape.items instanceof z.ZodArray &&
  output.shape.items.element === Issue;

function queryEntry(name: QueryName): Entry {
  const definition: Definition = queries[name];
  const selectable = listsIssues(definition.output);
  const given = definition.input as z.ZodObject;
  const own = extendInput(given, {
    ...(selectable && { fields: FieldNames }),
    ...(isWaitable(name) && waitOption),
  });
  const input = extendInput(own, sessionArgument);
  const extra = ["fields", "wait", "session"].filter((key) => !(key in given.shape));
  const output = selectable
    ? (definition.output as z.ZodObject).extend({
        items: z.array(Issue.partial().required({ identifier: true })),
      })
    : definition.output;
  return {
    name,
    summary: definition.summary,
    own,
    input,
    output: z.object({ data: output, position: z.number().int(), unread }),
    annotations: { readOnlyHint: true, openWorldHint: false },
    async call(service, actor, args) {
      const parsed = parse(input, args);
      const result = await service.query(actor, name, without(args, extra) as never);
      if (!selectable) return { ...result };
      const fields = new Set<string>([
        "identifier",
        ...((parsed.fields as string[] | undefined) ?? LIST_FIELDS),
      ]);
      const page = result.data as { items: Issue[] };
      const items = page.items.map((issue) =>
        Object.fromEntries(Object.entries(issue).filter(([key]) => fields.has(key))),
      );
      return { ...result, data: { ...page, items } };
    },
  };
}

/** 全部操作和查询，按域排列，键为工具名。 */
export const entries = new Map<string, Entry>();
const names = Object.keys(domainOf) as (OperationName | QueryName)[];
for (const domain of Object.keys(DOMAINS)) {
  for (const name of names.filter((n) => domainOf[n] === domain)) {
    const key = toolName(name);
    if (entries.has(key)) throw new Error(`工具重名：${key}`);
    const entry =
      name in operations ? operationEntry(name as OperationName) : queryEntry(name as QueryName);
    entries.set(key, entry);
  }
}

/** 只有人能用的操作不向 Agent 介绍。 */
export const visibleTo = (caller: Caller, { name }: Entry) =>
  caller.kind !== "agent" || !HUMAN_ONLY.has(name);

/** 会话已由客户端提供时，不再展示 session 参数。 */
export function withoutSession(caller: Caller, tool: Tool): Tool {
  if (!caller.session) return tool;
  const { session: _, ...properties } = tool.inputSchema.properties ?? {};
  return { ...tool, inputSchema: { ...tool.inputSchema, properties } };
}

/** Codex 在每次工具调用的 _meta 中附带本次对话的标识。 */
function codexSession(meta: Record<string, unknown> | undefined): string | undefined {
  const turn = meta?.["x-codex-turn-metadata"] as { session_id?: unknown } | undefined;
  return SessionKey.safeParse(turn?.session_id).data;
}

export function resolveActor(
  caller: Caller,
  meta: ServerContext["mcpReq"]["_meta"],
  args: Args,
): Actor {
  if (caller.session) return { ...caller, session: caller.session };
  const key = codexSession(meta) ?? SessionKey.safeParse(args.session).data;
  if (key === undefined) {
    throw new SignalError(
      "invalid_input",
      tr(
        "缺少会话标识。请在参数 session 中填写本次对话的标识，并在之后每次调用中使用同一个值",
        "The session is missing. Put an identifier for this conversation in the session parameter, and use the same value in every later call",
      ),
      { issues: [{ path: "session", message: tr("必填", "Required") }] },
    );
  }
  // web 专指人在网页上的操作。
  if (key === "web")
    throw new SignalError("invalid_input", tr("会话标识不能为 web", "The session cannot be web"));
  return { ...caller, session: { key } };
}
