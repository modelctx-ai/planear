import type { ServerContext, Tool } from "@modelcontextprotocol/server";
import { z } from "zod";
import {
  type Actor,
  type Definition,
  DOMAINS,
  domainOf,
  HUMAN_ONLY,
  Issue,
  type MemberKind,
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

/** 已通过认证的调用者。session 为空表示客户端没有提供会话标识。 */
export interface Caller {
  memberId: string;
  session: Actor["session"] | null;
  /** 决定列出哪些工具。为空时全部列出。 */
  kind?: MemberKind | undefined;
  /** 供业务层在长期连接中复核，见 Actor。 */
  credentialId?: string | undefined;
}

type Args = Record<string, unknown>;

interface ToolEntry {
  name: OperationName | QueryName;
  descriptor: Tool;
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
const sessionArgument = {
  session: SessionKey.optional().describe(
    tr(
      "本次对话的标识。自拟一个不易重复的值，整个对话中每次调用都填同一个",
      "Identifies this conversation. Make up a value unlikely to repeat, and pass the same one in every call",
    ),
  ),
};

export const toolName = (name: string) => name.replaceAll(".", "_");

/** 加上接口层参数，并拒绝未知参数。操作自身已有同名参数时以操作为准。 */
function extendInput(definition: Definition, extra: z.ZodRawShape): z.ZodObject {
  const input = definition.input as z.ZodObject;
  const added = Object.entries(extra).filter(([key]) => !(key in input.shape));
  return input.safeExtend(Object.fromEntries(added)).strict();
}

/** 入参会进入模型上下文：重复的小类型就地展开，已有 format 的不再附正则，校验仍由 zod 完成。 */
const jsonSchema = (schema: z.ZodType, io: "input" | "output") =>
  z.toJSONSchema(schema, {
    io,
    reused: io === "input" ? "inline" : "ref",
    override: ({ jsonSchema }) => {
      if (jsonSchema.format) delete jsonSchema.pattern;
    },
  }) as Tool["inputSchema"];

function parse(schema: z.ZodObject, args: Args): Args {
  const parsed = schema.safeParse(args);
  if (!parsed.success) {
    const issues = describeIssues(parsed.error.issues);
    const parts = issues.map((i) =>
      i.path ? `${i.path}${tr("：", ": ")}${i.message}` : i.message,
    );
    if (parsed.error.issues.some((i) => i.code === "unrecognized_keys" && !i.path.length)) {
      parts.push(
        tr(
          `可用参数：${Object.keys(schema.shape).join("、")}`,
          `Available parameters: ${Object.keys(schema.shape).join(", ")}`,
        ),
      );
    }
    const message = parts.join(tr("；", "; "));
    throw new SignalError("invalid_input", message, { issues });
  }
  return parsed.data as Args;
}

/** 取出接口层参数，其余原样交给业务层，默认值由业务层填入。 */
function without(args: Args, keys: string[]): Args {
  return Object.fromEntries(Object.entries(args).filter(([key]) => !keys.includes(key)));
}

/** 执行主线。Claude Code 会直接载入，不必先搜索。 */
const UPFRONT = new Set<OperationName | QueryName>([
  "claim.mine",
  "issue.claim_next",
  "issue.claim",
  "issue.get",
  "progress.report",
  "question.ask",
  "question.get",
  "delivery.submit",
  "claim.release",
]);

const describe = (name: OperationName | QueryName, summary: string) => ({
  name: toolName(name),
  description: `${DOMAINS[domainOf[name]]}${tr("：", ": ")}${summary}`,
  _meta: {
    "signal/domain": domainOf[name],
    ...(UPFRONT.has(name) && { "anthropic/alwaysLoad": true }),
  },
});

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
        "本机文件的绝对路径，给出后其余都可省略。只在 stdio 接入时可用，限启动目录和临时目录",
        "Absolute path of a local file. The other fields can then be omitted. Only over stdio, and only in the start directory or the temp directory",
      ),
    ),
  name: fileShape.name.optional(),
  type: fileShape.type.optional(),
  data: fileShape.data.optional(),
  ...commonOptions,
});

async function withLocalFile({ path, ...args }: Args, localFiles: boolean): Promise<Args> {
  if (path === undefined) return args;
  if (!localFiles) {
    const message = tr(
      "HTTP 接入时不能按路径上传，请把文件内容 POST 到 /files?name=文件名",
      "Uploading by path is not available over HTTP. POST the file content to /files?name=<file name>",
    );
    throw new SignalError("invalid_input", message);
  }
  return { ...(await readLocalFile(String(path))), ...args };
}

function operationTool(name: OperationName): ToolEntry {
  const definition: Definition = operations[name];
  const uploads = name === "file.create";
  const input = uploads ? uploadInput : extendInput(definition, commonOptions);
  const own = (definition.input as z.ZodObject).shape;
  const extra = [...Object.keys(writeOptions), "session"].filter((key) => !(key in own));
  return {
    name,
    descriptor: {
      ...describe(name, definition.summary),
      inputSchema: jsonSchema(input, "input"),
      outputSchema: jsonSchema(
        z.object({
          data: definition.output,
          commitId: z.string().nullable(),
          position: z.number().int(),
          notices: Notices.nullable(),
          unread,
        }),
        "output",
      ),
      annotations: {
        readOnlyHint: false,
        destructiveHint: name.endsWith(".delete"),
        openWorldHint: false,
      },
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

function queryTool(name: QueryName): ToolEntry {
  const definition: Definition = queries[name];
  const selectable = listsIssues(definition.output);
  const input = extendInput(definition, {
    ...(selectable && { fields: FieldNames }),
    ...(isWaitable(name) && waitOption),
    ...sessionArgument,
  });
  const own = (definition.input as z.ZodObject).shape;
  const extra = ["fields", "wait", "session"].filter((key) => !(key in own));
  const output = selectable
    ? (definition.output as z.ZodObject).extend({
        items: z.array(Issue.partial().required({ identifier: true })),
      })
    : definition.output;
  return {
    name,
    descriptor: {
      ...describe(name, definition.summary),
      inputSchema: jsonSchema(input, "input"),
      outputSchema: jsonSchema(
        z.object({ data: output, position: z.number().int(), unread }),
        "output",
      ),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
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

export const tools = new Map<string, ToolEntry>();
const names = Object.keys(domainOf) as (OperationName | QueryName)[];
for (const domain of Object.keys(DOMAINS)) {
  for (const name of names.filter((n) => domainOf[n] === domain)) add(name);
}

function add(name: OperationName | QueryName) {
  const tool =
    name in operations ? operationTool(name as OperationName) : queryTool(name as QueryName);
  if (tools.has(tool.descriptor.name)) throw new Error(`工具重名：${tool.descriptor.name}`);
  tools.set(tool.descriptor.name, tool);
}

/** 会话已由客户端提供时，不再展示 session 参数。只有人能用的工具不列给 Agent。 */
export function listTools(caller: Caller): Tool[] {
  const visible = [...tools.values()].filter(
    ({ name }) => caller.kind !== "agent" || !HUMAN_ONLY.has(name),
  );
  return visible.map(({ descriptor }) => {
    if (!caller.session) return descriptor;
    const { session: _, ...properties } = descriptor.inputSchema.properties ?? {};
    return { ...descriptor, inputSchema: { ...descriptor.inputSchema, properties } };
  });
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
