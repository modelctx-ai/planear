import type { Tool } from "@modelcontextprotocol/server";
import { z } from "zod";
import {
  type Caller,
  DOMAINS,
  domainOf,
  type OperationName,
  type QueryName,
  SignalError,
} from "../contract/index.ts";
import { tr } from "../contract/locale.ts";
import {
  type Entry,
  entries,
  parse,
  sessionArgument,
  toolName,
  visibleTo,
  withoutSession,
} from "./entries.ts";
import { indexed, search } from "./search.ts";
import { filterGrammar, inputSchema, signatureOf } from "./signature.ts";

/**
 * 列给客户端的工具是固定的一组：下面这些常用操作，加上四个通用入口。
 * 其余操作由 signal_find 查到，再经 signal_read、signal_write、signal_delete 调用。
 * 新增操作自动可查可用，不要加进这里；取舍见 docs/mcp-tools.md。
 */
export const DIRECT = [
  "claim.mine",
  "issue.claim_next",
  "issue.claim",
  "issue.get",
  "progress.report",
  "question.ask",
  "question.get",
  "delivery.submit",
  "claim.release",
  "search",
  "overview",
  "issue.list",
  "issue.create",
  "issue.update",
  "project.get",
  "review.accept",
  "review.reject",
  "comment.create",
  "inbox.list",
  "inbox.mark_read",
] as const satisfies (OperationName | QueryName)[];

/** 执行主线和通用入口。Claude Code 会直接载入，不必先搜索。 */
const UPFRONT = new Set<string>(DIRECT.slice(0, 9));
const LOADED = { "anthropic/alwaysLoad": true };

const isDirect = (name: string) => (DIRECT as readonly string[]).includes(name);

type InputSchema = Tool["inputSchema"];

function directTool(name: (typeof DIRECT)[number]): Tool {
  const { summary, input, output, annotations } = entries.get(toolName(name)) as Entry;
  // 完整写法只在 issue_list 中给一次，否则每个带筛选的工具都要多出一大段。
  const filter = {
    type: "object",
    description:
      name === "issue.list"
        ? filterGrammar()
        : tr("写法与 issue_list 的 filter 相同", "Written like filter in issue_list"),
  } as const;
  return {
    name: toolName(name),
    description: `${DOMAINS[domainOf[name]]}${tr("：", ": ")}${summary}`,
    inputSchema: inputSchema(input, filter) as InputSchema,
    outputSchema: z.toJSONSchema(output, { io: "output", reused: "ref" }) as InputSchema,
    annotations,
    _meta: { "signal/domain": domainOf[name], ...(UPFRONT.has(name) && LOADED) },
  };
}

/** 三个入口分开，客户端才能分别设置是否需要用户确认。 */
const GATES = ["signal_read", "signal_write", "signal_delete"] as const;
type Gate = (typeof GATES)[number];
const gateOf = ({ annotations }: Entry): Gate => {
  if (annotations.readOnlyHint) return "signal_read";
  return annotations.destructiveHint ? "signal_delete" : "signal_write";
};

export const FIND = "signal_find";
const findInput = z.strictObject({
  query: z
    .string()
    .optional()
    .describe(
      tr(
        "用途，如「定时重复」；或操作名、对象名，如 label.list view，多个用空格隔开。留空列出全部操作",
        'What you need, such as "repeat on a schedule", or names of operations or objects separated by spaces, such as label.list view. Leave empty to list every operation',
      ),
    ),
  ...sessionArgument,
});

const gateInput = z.object({
  operation: z.string(),
  input: z
    .record(z.string(), z.unknown())
    .optional()
    .describe(
      tr("该操作的入参，写法见 signal_find", "The operation's input, as shown by signal_find"),
    ),
  ...sessionArgument,
});

/** 各域里有哪些对象，让 Agent 知道该来这里找。只随对象增加，不随操作增加。 */
function objects(caller: Caller): string {
  const byDomain = Map.groupBy(
    [...entries.values()].filter((entry) => visibleTo(caller, entry)),
    ({ name }) => domainOf[name],
  );
  return [...byDomain]
    .map(([domain, own]) => {
      const names = new Set(own.map(({ name }) => name.split(".", 1)[0]));
      return `${DOMAINS[domain]}${tr("：", ": ")}${[...names].join(tr("、", ", "))}`;
    })
    .join(tr("；", "; "));
}

const GATE_TEXT: Record<Gate, string> = {
  signal_read: tr(
    "调用没有直接列为工具的查询，如 label.list",
    "Run a query that is not listed as its own tool, such as label.list",
  ),
  signal_write: tr(
    "调用没有直接列为工具的写操作，如 issue.archive。input 中可另加 idempotencyKey、readUpTo",
    "Run a write operation that is not listed as its own tool, such as issue.archive. input also accepts idempotencyKey and readUpTo",
  ),
  signal_delete: tr(
    "调用名称以 .delete 结尾的操作，如 comment.delete",
    "Run an operation whose name ends in .delete, such as comment.delete",
  ),
};

const gateway = (caller: Caller): Tool[] => [
  {
    name: FIND,
    description: tr(
      `查找 Signal 的其他操作和入参写法，再用 signal_read、signal_write 或 signal_delete 调用。没有现成工具时先来这里找，不要断定做不到。${objects(caller)}`,
      `Find other Signal operations and how to write their input, then run them with signal_read, signal_write or signal_delete. When no listed tool fits, look here before concluding that something cannot be done. ${objects(caller)}`,
    ),
    inputSchema: inputSchema(findInput) as InputSchema,
    annotations: { readOnlyHint: true, openWorldHint: false },
    _meta: LOADED,
  },
  ...GATES.map((name) => ({
    name,
    description: GATE_TEXT[name],
    inputSchema: inputSchema(gateInput) as InputSchema,
    annotations: {
      readOnlyHint: name === "signal_read",
      destructiveHint: name === "signal_delete",
      openWorldHint: false,
    },
    _meta: LOADED,
  })),
];

const direct = DIRECT.map(directTool);

export const listTools = (caller: Caller): Tool[] =>
  [...direct, ...gateway(caller)].map((tool) => withoutSession(caller, tool));

/** 操作名写成 label.list 或 label_list 都认。 */
const entryOf = (name: string) => entries.get(toolName(name.trim()));

const line = ({ name, summary }: Entry) => `${name}${tr("：", ": ")}${summary}`;

const signatures = new Map<z.ZodObject, string>();
/** 首次用到时生成。localFiles 为假时，不介绍只在本机可用的参数。 */
function signature({ own, remote }: Entry, localFiles: boolean): string {
  const input = localFiles ? own : (remote ?? own);
  const known = signatures.get(input) ?? signatureOf(input);
  signatures.set(input, known);
  return known;
}

/** 若干操作的完整写法。筛选条件只附一次。 */
export function usage(found: Entry[], localFiles: boolean): string {
  const signed = [...new Set(found)].map((entry) => [entry, signature(entry, localFiles)] as const);
  const blocks = signed.map(([entry, input]) => {
    const tool = isDirect(entry.name)
      ? tr(`直接调用 ${toolName(entry.name)}`, `call ${toolName(entry.name)} directly`)
      : tr(`用 ${gateOf(entry)} 调用`, `run with ${gateOf(entry)}`);
    return `${line(entry)}\n[${tool}] input: ${input}`;
  });
  if (signed.some(([, input]) => /\bFilter\b/.test(input))) blocks.push(filterGrammar());
  return blocks.join("\n\n");
}

function everything(visible: Entry[]): string {
  const byDomain = Map.groupBy(visible, ({ name }) => domainOf[name]);
  return [...byDomain]
    .map(([domain, own]) => `# ${DOMAINS[domain]}\n${own.map(line).join("\n")}`)
    .join("\n\n");
}

const index = [...entries.values()].map((entry) =>
  indexed(entry, [entry.name, entry.summary, signature(entry, true)]),
);
const FULL = 3;
const BRIEF = 8;
const COMPACT = 3000;

/** 全部由操作名、对象名组成时按名称查。对象给出它的全部操作，写法太长时只列名称。 */
function byName(visible: Entry[], query: string, localFiles: boolean): string | undefined {
  const exact: Entry[] = [];
  const rest: Entry[][] = [];
  for (const word of query.trim().split(/[\s,，、]+/)) {
    const entry = entryOf(word);
    if (entry && visible.includes(entry)) {
      exact.push(entry);
      continue;
    }
    const own = visible.filter(({ name }) => name.startsWith(`${word}.`));
    if (!own.length) return undefined;
    rest.push(own);
  }
  const all = [...exact, ...rest.flat()];
  const full = usage(all, localFiles);
  if (!rest.length || full.length <= COMPACT) return full;
  return [exact.length && usage(exact, localFiles), ...rest.map((own) => own.map(line).join("\n"))]
    .filter(Boolean)
    .join("\n\n");
}

/** signal_find 的正文。给出操作名时返回其写法，否则按用途搜索。 */
export function find(caller: Caller, args: Record<string, unknown>, localFiles = false): string {
  const { query = "" } = parse(findInput, args) as { query?: string };
  const visible = [...entries.values()].filter((entry) => visibleTo(caller, entry));
  if (!query.trim()) return everything(visible);

  const named = byName(visible, query, localFiles);
  if (named) return named;

  const found = search(index, query).filter((entry) => visible.includes(entry));
  if (!found.length) {
    const none = tr("没有匹配的操作，以下是全部：", "Nothing matches. Here is every operation:");
    return `${none}\n\n${everything(visible)}`;
  }
  const others = found.slice(FULL, FULL + BRIEF);
  const more = tr(
    "其他可能相关的，用操作名再查写法：",
    "Also related. Look up the name for its input:",
  );
  return [
    usage(found.slice(0, FULL), localFiles),
    others.length && [more, ...others.map(line)].join("\n"),
  ]
    .filter(Boolean)
    .join("\n\n");
}

/** 有些模型会把对象写成 JSON 字符串。 */
function unwrap(input: unknown): unknown {
  if (typeof input !== "string") return input;
  try {
    return JSON.parse(input);
  } catch {
    return input;
  }
}

/** 一次工具调用实际要执行的操作和入参。未列出的旧工具名（如 label_list）仍可直接调用。 */
export function resolveCall(
  caller: Caller,
  name: string,
  args: Record<string, unknown>,
): { entry: Entry; args: Record<string, unknown>; listed: boolean } | undefined {
  if (!(GATES as readonly string[]).includes(name)) {
    const entry = entries.get(name);
    return entry && { entry, args, listed: isDirect(entry.name) };
  }
  const {
    operation,
    input = {},
    ...rest
  } = parse(gateInput, {
    ...args,
    input: unwrap(args.input),
  }) as { operation: string; input?: Record<string, unknown> };
  const entry = entryOf(operation);
  if (!entry) {
    const near = search(index, operation.replaceAll(/[._]/g, " "))
      .filter((one) => visibleTo(caller, one))
      .slice(0, 5)
      .map((one) => one.name);
    const hint = near.length
      ? tr(`。相近的有 ${near.join("、")}`, `. Similar names: ${near.join(", ")}`)
      : "";
    const message = tr(
      `没有操作 ${operation}${hint}。用 signal_find 查找`,
      `No operation named ${operation}${hint}. Look it up with signal_find`,
    );
    throw new SignalError("invalid_input", message);
  }
  const gate = gateOf(entry);
  if (gate !== name) {
    const message = tr(`${entry.name} 要用 ${gate} 调用`, `Run ${entry.name} with ${gate}`);
    throw new SignalError("invalid_input", message);
  }
  return { entry, args: { ...rest, ...input }, listed: false };
}
